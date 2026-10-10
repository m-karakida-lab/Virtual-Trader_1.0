// チャートへの書き込み（水平線・垂直線・四角形）を、読み込んだCSV本体と1つのファイルに
// まとめて保存・復元するための最小限のバンドル形式。
//
// 仕組みは単純: CSVの行データをそのまま残し、末尾にこのファイル専用の区切り文字列を1行
// 追加し、その後ろに描画データのJSONを1つ書くだけ。区切り文字列より前はDuckDBにとって
// 普通のCSVそのものなので、read_csv側の実装には一切手を入れていない。
// マーカーが無いファイル（証券会社の生CSV）は今まで通りそのまま読み込める。
import type { DrawnLine, DrawnVLine, DrawnRect, DrawnTrendLine, DrawnChannel, DrawnArrow, DrawnBrush, DrawnText, ClosedTrade } from '../types';

const VTD_MARKER = '\n===VT_DRAWINGS_V1===\n';

export interface VtdDrawings {
  lines: DrawnLine[];
  vlines: DrawnVLine[];
  rects: DrawnRect[];
  trendLines: DrawnTrendLine[];
  channels: DrawnChannel[];
  arrows: DrawnArrow[];
  brushes: DrawnBrush[];
  texts: DrawnText[];
  // 決済済み取引履歴（チャート上のエントリー/決済マーカー）。建玉中のポジション・未約定注文・
  // 残高/初期残高等は「その時点のCSV+描画だけを純粋に保つ」方針により対象外（ユーザーと合意済み）
  closedTrades: ClosedTrade[];
  // 保存時点で表示していた最新足（リプレイのcursorが指す足）のUnix秒。読み込み時の時間軸が
  // 保存時と異なっていても復元できるよう、配列インデックスではなく時刻そのものを保存する。
  // 未指定（旧形式のファイル）の場合は従来通り先頭（cursor:0）から始める
  cursorTime?: number;
}

export function splitVtdBundle(text: string): { csvText: string; drawings: VtdDrawings | null } {
  const idx = text.indexOf(VTD_MARKER);
  if (idx === -1) return { csvText: text, drawings: null };
  const csvText = text.slice(0, idx);
  try {
    const parsed = JSON.parse(text.slice(idx + VTD_MARKER.length));
    const drawings: VtdDrawings = {
      lines: Array.isArray(parsed.lines) ? parsed.lines : [],
      vlines: Array.isArray(parsed.vlines) ? parsed.vlines : [],
      rects: Array.isArray(parsed.rects) ? parsed.rects : [],
      // 旧形式（トレンドライン/矢印/ブラシ/テキスト機能追加前）のファイルには無いため空配列にフォールバックする
      trendLines: Array.isArray(parsed.trendLines) ? parsed.trendLines : [],
      // 平行チャネル機能追加より前のファイルには無いため空配列にフォールバックする
      channels: Array.isArray(parsed.channels) ? parsed.channels : [],
      arrows: Array.isArray(parsed.arrows) ? parsed.arrows : [],
      brushes: Array.isArray(parsed.brushes) ? parsed.brushes : [],
      texts: Array.isArray(parsed.texts) ? parsed.texts : [],
      // 取引履歴保存より前のファイルには無いため空配列にフォールバックする
      closedTrades: Array.isArray(parsed.closedTrades) ? parsed.closedTrades : [],
      // 再生位置保存より前のファイルには無いためundefinedのまま（呼び出し側でcursor:0にフォールバック）
      cursorTime: typeof parsed.cursorTime === 'number' ? parsed.cursorTime : undefined,
    };
    return { csvText, drawings };
  } catch {
    // 末尾が壊れていてもCSV部分だけは活かす
    return { csvText, drawings: null };
  }
}

export function buildVtdBundle(csvText: string, drawings: VtdDrawings): string {
  const body = csvText.endsWith('\n') ? csvText : csvText + '\n';
  return body + VTD_MARKER + JSON.stringify(drawings);
}

// 複数のCSVファイルを1つの.vtdにまとめる（結合保存）。大容量（年ごとの1分足など）でも全文を
// 文字列としてメモリに載せないよう、Blobのスライスをつないで作る。各ファイルは末尾の
// 制御文字・空行（DOS由来の0x1A等）を切り落としてから改行でつなぐ（DuckDB読込側と同じ扱い。
// 中間に残ると再読込時にCSVパーサーが壊れる）。files は読込時と同じ順（ファイル名昇順）で渡す。
// 改行コードは先頭のファイルに揃える（CRLFのCSVをLFでつなぐと、DuckDBが改行コードを
// CRLFと判定した上で境界の行が2行ぶん1行に繋がり、列数不一致で読み込みに失敗する）
async function stripTrailingGarbage(file: Blob): Promise<Blob> {
  const tail = new Uint8Array(await file.slice(Math.max(0, file.size - 64)).arrayBuffer());
  let end = tail.length;
  while (end > 0 && [0x1a, 0x00, 0x0a, 0x0d].includes(tail[end - 1])) end--;
  return file.slice(0, file.size - (tail.length - end));
}

// 先頭の一部だけを見てCRLFかを判定する（全文は読まない）
async function usesCrlf(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  for (let i = 0; i + 1 < head.length; i++) if (head[i] === 0x0d && head[i + 1] === 0x0a) return true;
  return false;
}

export async function buildVtdBlob(files: Blob[], drawings: VtdDrawings): Promise<Blob> {
  const eol = files.length > 0 && await usesCrlf(files[0]) ? '\r\n' : '\n';
  const parts: BlobPart[] = [];
  for (const f of files) {
    let body: Blob = await stripTrailingGarbage(f);
    // 先頭と改行コードが違うファイルは、そのファイルだけ読み直して揃える（混在を防ぐ）
    if ((await usesCrlf(f) ? '\r\n' : '\n') !== eol) {
      body = new Blob([(await body.text()).replace(/\r?\n/g, eol)]);
    }
    parts.push(body, eol);
  }
  parts.push(VTD_MARKER, JSON.stringify(drawings));
  return new Blob(parts, { type: 'text/plain' });
}
