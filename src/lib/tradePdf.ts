import type { ClosedTrade } from '../types';
import { buildPdfFromJpegs, type PdfJpegPage } from './pdfWriter';
import { fmtDuration, tradePips } from './tradeFormat';
import { pricePrecision } from './pips';
import { FOLLOW_BARS } from './useExitCapture';

// A4縦。200dpi相当のpxで描き、PDFでは595×842ptに貼る
const PAGE_W = 1654, PAGE_H = 2339, PT_W = 595, PT_H = 842;
const MARGIN = 40, HEADER_H = 150, LABEL_H = 34, GAP = 24;

// 時刻はチャート表示と同じ（JST換算済みの秒をUTCとして読む）
function fmtFull(sec: number): string {
  const d = new Date(sec * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function drawImageBox(ctx: CanvasRenderingContext2D, label: string, src: string | undefined, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = '#9aa0a6';
  ctx.font = '22px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y + LABEL_H / 2);
  const by = y + LABEL_H, bh = h - LABEL_H;
  ctx.strokeStyle = '#2a2a2a';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, by + 0.5, w - 1, bh - 1);
  const img = src ? await loadImage(src) : null;
  if (!img) {
    ctx.fillStyle = '#555';
    ctx.textAlign = 'center';
    ctx.fillText(src ? '画像を読み込めません' : '画像なし', x + w / 2, by + bh / 2);
    ctx.textAlign = 'left';
    return;
  }
  const s = Math.min(w / img.naturalWidth, bh / img.naturalHeight);
  const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, x + (w - dw) / 2, by + (bh - dh) / 2, dw, dh);
}

async function renderPage(t: ClosedTrade, no: number, ctxInfo: { symbol: string; sym: string }): Promise<PdfJpegPage | null> {
  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W; canvas.height = PAGE_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#0d0d0d';
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);

  const pips = tradePips(t);
  const win = t.pnl >= 0;
  const pp = (v: number) => v.toFixed(pricePrecision(v));
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#e0e0e0';
  ctx.font = 'bold 40px sans-serif';
  ctx.fillText(`#${no}`, MARGIN, MARGIN + 36);
  ctx.fillStyle = t.side === 'BUY' ? '#26a69a' : '#ef5350';
  ctx.fillText(t.side, MARGIN + 110, MARGIN + 36);
  ctx.fillStyle = '#aaa';
  ctx.font = '28px sans-serif';
  ctx.fillText(`${ctxInfo.symbol}  ${t.lots.toLocaleString()}`, MARGIN + 230, MARGIN + 36);
  ctx.fillStyle = win ? '#26a69a' : '#ef5350';
  ctx.font = 'bold 36px sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`${win ? '+' : ''}${pips.toFixed(1)} pips   ${win ? '+' : ''}${ctxInfo.sym}${Math.round(t.pnl).toLocaleString('ja-JP')}`, PAGE_W - MARGIN, MARGIN + 36);
  ctx.textAlign = 'left';

  ctx.fillStyle = '#9aa0a6';
  ctx.font = '24px sans-serif';
  const extra = [
    t.tp !== undefined ? `TP ${pp(t.tp)}` : null,
    t.sl !== undefined ? `SL ${pp(t.sl)}` : null,
    t.beMoved ? 'SL→建値' : null,
    t.bbTpBarTime !== undefined ? '2σ決済' : null,
  ].filter(Boolean).join('   ');
  ctx.fillText(`エントリー ${fmtFull(t.openTime)}  ${pp(t.openPrice)}    →    決済 ${fmtFull(t.closeTime)}  ${pp(t.closePrice)}    保有 ${fmtDuration(t.closeTime - t.openTime)}`, MARGIN, MARGIN + 84);
  if (extra) ctx.fillText(extra, MARGIN, MARGIN + 120);

  const top = HEADER_H + MARGIN / 2;
  const boxW = PAGE_W - MARGIN * 2, boxH = (PAGE_H - top - MARGIN - GAP) / 2;
  await drawImageBox(ctx, 'エントリー時', t.rrImage, MARGIN, top, boxW, boxH);
  await drawImageBox(ctx, `決済${FOLLOW_BARS}足後`, t.followImage, MARGIN, top + boxH + GAP, boxW, boxH);

  const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', 0.95));
  if (!blob) return null;
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: PAGE_W, height: PAGE_H };
}

// 取引1件＝1ページ（エントリー時と決済20足後の画像を上下に並べる）。番号は取引履歴の一覧と同じ（決済順の通し番号）
export async function downloadTradePdf(sortedTrades: ClosedTrade[], ctxInfo: { symbol: string; sym: string }, filenameHint: string): Promise<void> {
  const pages: PdfJpegPage[] = [];
  for (let i = 0; i < sortedTrades.length; i++) {
    const p = await renderPage(sortedTrades[i], i + 1, ctxInfo);
    if (p) pages.push(p);
  }
  if (pages.length === 0) return;
  const pdf = buildPdfFromJpegs(pages, PT_W, PT_H);
  const url = URL.createObjectURL(new Blob([pdf as BlobPart], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  const d = new Date();
  const p2 = (n: number) => String(n).padStart(2, '0');
  a.download = `${filenameHint}_取引画像_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}.pdf`;
  a.click();
  URL.revokeObjectURL(url);
}
