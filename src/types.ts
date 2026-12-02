export interface Candle {
  time: number; // Unix timestamp (seconds, UTC)
  open: number;
  high: number;
  low: number;
  close: number;
}

export type Side = 'BUY' | 'SELL';
export type OrderType = 'market' | 'limit' | 'stop';

export interface Position {
  id: number;
  side: Side;
  openPrice: number;
  lots: number;
  openTime: number;
  tp?: number; // テイクプロフィット価格
  sl?: number; // ストップロス価格
  bbTpTf?: TimeframeSec; // 指定した時間足の±2σ（BUY=＋2σ、SELL=−2σ）にタッチしたらTP。tpと併用可（先に届いた方）
  beMove?: number;  // 含み益がSL幅のこの%（1〜100）に達したらSLを建値へ移す（SL設定時のみ）
  slOrig?: number;  // 建値へ移した後に残す、元のSL（移動前。R:R等の算出用）
  rrImage?: string; // 発注時のR:R表示のキャプチャ（JPEG data URL）。決済後もClosedTradeへ引き継ぐ
}

// 指値・逆指値の未約定注文（価格がローソク足の範囲に入ったら Position に変換される）
export interface PendingOrder {
  id: number;
  side: Side;
  type: 'limit' | 'stop';
  price: number;
  lots: number;
  tp?: number;
  sl?: number;
  bbTpTf?: TimeframeSec;
  beMove?: number;
  rrImage?: string;
}

// 決済済みトレードの履歴（チャート上のエントリー・決済マーカー表示用）
export interface ClosedTrade {
  id: number;
  side: Side;
  openPrice: number;
  closePrice: number;
  openTime: number;
  closeTime: number;
  lots: number;
  pnl: number;
  // エントリー時点で設定していたTP/SL（リスクリワード比の算出用）。これより前に決済された
  // 取引（vtd/旧セッション）には無いため任意。手動決済等でTP/SL未設定だった場合もundefined
  tp?: number;
  sl?: number;
  bbTpTf?: TimeframeSec; // 2σタッチTPを設定していた時間足
  beMoved?: boolean;     // SLを建値へ移した取引（slは移動前の元のSL）
  bbTpBarTime?: number;  // 2σタッチTPで決済した時、その水準を出した足（直前に確定した足）の開始時刻
  // トレード日誌用の自由メモ（取引履歴パネルで編集、vtdに保存される）。未入力ならundefined
  memo?: string;
  // 発注時のR:R表示のキャプチャ（JPEG data URL、TP/SLを入れて発注した取引のみ）。vtdにも保存される
  rrImage?: string;
  // 決済からメイン足20本進んだ時点のチャート領域のキャプチャ（その後どうなったか）。再生で到達した時だけ付く。vtdにも保存される
  followImage?: string;
}

// 表示時間軸（秒）。月足は暦月ごとに日数が違うため厳密な秒数ではなく、
// 平均月長（365.2425日/12）を「おおよその足の長さ」として使う（区切り線の日/月境界計算やDB集計は
// カレンダー基準の date_trunc を別途使うため、この値のズレが実データに影響することはない）
export const WEEK_SEC = 604800;
export const MONTH_SEC = 2629746;

export const TIMEFRAMES = [
  { sec: 300,       label: '5m' },
  { sec: 900,       label: '15m' },
  { sec: 3600,      label: '1H' },
  { sec: 14400,     label: '4H' },
  { sec: 86400,     label: '1D' },
  { sec: WEEK_SEC,  label: '1W' },
  { sec: MONTH_SEC, label: 'MN' },
] as const;

export type TimeframeSec = typeof TIMEFRAMES[number]['sec'];

// hiddenTimeframesが個別に持てる時間足（5m/15mは単独指定不可で1Hに連動）
export const HIDABLE_TIMEFRAMES: TimeframeSec[] = [3600, 14400, 86400, WEEK_SEC, MONTH_SEC];

// hiddenTimeframesの判定キー（5m/15mは1H扱い）
export function timeframeHideKey(timeframeSec: TimeframeSec): TimeframeSec {
  return timeframeSec < 3600 ? 3600 : timeframeSec;
}

// 水平線・垂直線・四角形等（hiddenTimeframesを持つ全8種共通）を指定の時間足パネルで
// 表示すべきか。CandleChart（描画・当たり判定）とuseTraderStore（一括操作）の両方から使う
export function isHiddenTimeframesVisibleAt(obj: { hiddenTimeframes?: TimeframeSec[] }, timeframeSec: TimeframeSec): boolean {
  const hidden = obj.hiddenTimeframes;
  if (!hidden || hidden.length === 0) return true;
  return !hidden.includes(timeframeHideKey(timeframeSec));
}

// 「上位の時間足で非表示」の設定対象の描画種類
export const HIGHER_TF_HIDE_KINDS = ['rect', 'trend', 'channel', 'arrow', 'brush'] as const;
export type HigherTfHideKind = typeof HIGHER_TF_HIDE_KINDS[number];

// 描いた時間足（drawnOnTimeframe）より2つ以上上の時間足のパネルか（TIMEFRAMESの並びで数える）。
// 描いた時間足が不明（旧データ）の図形は対象外（常にfalse）
export function isTwoOrMoreAbove(obj: { drawnOnTimeframe?: TimeframeSec }, timeframeSec: TimeframeSec): boolean {
  if (obj.drawnOnTimeframe === undefined) return false;
  const from = TIMEFRAMES.findIndex(t => t.sec === obj.drawnOnTimeframe);
  const now = TIMEFRAMES.findIndex(t => t.sec === timeframeSec);
  return from >= 0 && now >= from + 2;
}

// チャート画面のレイアウト: 1画面 / 3画面（左1枠+右2枠） / 4画面（2x2）
export type ChartLayout = '1' | '3' | '4';

// ── 水平線 ───────────────────────────────────────────────────────────────

export type LineDash = 'solid' | 'dashed' | 'dotted';
export type LineWidth = 1 | 2 | 3 | 4;

// ── マグネット（描画時の価格スナップ） ─────────────────────────────────────
// off: 吸着しない / weak: 足のOHLCに近づいた時だけ吸着 / strong: 常に最寄りのOHLCへ吸着
export type MagnetMode = 'off' | 'weak' | 'strong';

export interface DrawnLine {
  id: number;
  price: number;
  color: string;
  dash: LineDash;
  width: LineWidth;
  // このラインを表示しない時間足（1H/4H/1D/1W/MNのみ指定可、個別にON/OFFできる）。
  // 5m/15mは単独指定できず、1Hがここに含まれる＝OFFの時だけ連動して非表示になる
  // （それ以外は常にデフォルトON）。undefined/空配列 = 全時間足で表示（デフォルト）
  hiddenTimeframes?: TimeframeSec[];
}

// ── 垂直線 ───────────────────────────────────────────────────────────────

export interface DrawnVLine {
  id: number;
  time: number; // Unix秒（UTC）
  color: string;
  dash: LineDash;
  width: LineWidth;
  // 水平線のhiddenTimeframesと同じ仕様（DrawnLine参照）
  hiddenTimeframes?: TimeframeSec[];
}

// 赤→黄→ティール→青→紫→黄緑→グレー→白の順（指定された表示順）。
// 隣り合う色が見分けにくくならないよう色相を離してある（黄緑#9ccc65は赤・黄の両方から離れ、
// 黄（45°）〜ティール（174°）の空きを埋める位置）
export const LINE_COLORS = ['#ef5350', '#ffca28', '#26a69a', '#42a5f5', '#ab47bc', '#9ccc65', '#787b86', '#e0e0e0'];

// ── 四角形 ───────────────────────────────────────────────────────────────

export interface DrawnRect {
  id: number;
  time1: number; price1: number; // 始点（Unix秒・価格）
  time2: number; price2: number; // 終点
  color: string;
  dash: LineDash;
  width: LineWidth;
  fill?: number; // 塗りつぶしの濃さ（不透明度0〜1。無い・0は塗らない）
  // 水平線のhiddenTimeframesと同じ仕様（DrawnLine参照）
  hiddenTimeframes?: TimeframeSec[];
  drawnOnTimeframe?: TimeframeSec; // 描いた時の時間足（上位時間足で非表示の設定用。旧データには無い）
}

// ── トレンドライン ───────────────────────────────────────────────────────

// 四角形と同じ2点（始点・終点）だが、対角の矩形ではなく2点を結ぶ斜めの線分として描画する
export interface DrawnTrendLine {
  id: number;
  time1: number; price1: number; // 始点
  time2: number; price2: number; // 終点
  color: string;
  dash: LineDash;
  width: LineWidth;
  // 水平線のhiddenTimeframesと同じ仕様（DrawnLine参照）
  hiddenTimeframes?: TimeframeSec[];
  drawnOnTimeframe?: TimeframeSec; // 描いた時の時間足（上位時間足で非表示の設定用。旧データには無い）
}

// ── 平行チャネル ─────────────────────────────────────────────────────────

// トレンドラインと同じ基準線（始点・終点）に、価格方向のオフセットを1つ加えた2本目の
// 平行線を持つ。2本目は常に基準線と同じ傾き（time1/time2はそのまま、price1+offset/
// price2+offsetの2点を結ぶ）なので、ズーム・スクロールで見た目の傾きが変わっても常に
// 平行を保てる（画面ピクセル基準の「垂直距離」ではなく価格そのものの差分として持つ）
export interface DrawnChannel {
  id: number;
  time1: number; price1: number; // 基準線の始点
  time2: number; price2: number; // 基準線の終点
  offset: number; // 2本目の線までの価格差（正負どちらもあり得る）
  color: string;
  dash: LineDash;
  width: LineWidth;
  // 水平線のhiddenTimeframesと同じ仕様（DrawnLine参照）
  hiddenTimeframes?: TimeframeSec[];
  drawnOnTimeframe?: TimeframeSec; // 描いた時の時間足（上位時間足で非表示の設定用。旧データには無い）
}

// ── 矢印 ─────────────────────────────────────────────────────────────────

// トレンドラインと同じ2点（始点・終点）だが、終点（矢先）に矢印ヘッドを描く。
// 特定のロウソク足を指し示す用途を想定し、終点をそのロウソク足に合わせて使う
export interface DrawnArrow {
  id: number;
  time1: number; price1: number; // 始点（矢尻）
  time2: number; price2: number; // 終点（矢先。ここが指し示す足）
  color: string;
  dash: LineDash;
  width: LineWidth;
  // 水平線のhiddenTimeframesと同じ仕様（DrawnLine参照）
  hiddenTimeframes?: TimeframeSec[];
  drawnOnTimeframe?: TimeframeSec; // 描いた時の時間足（上位時間足で非表示の設定用。旧データには無い）
  // 矢先（time2/price2）から矢尻までの画面上のずれ（px）。描いた時のパネルで決まり、どの時間足でも
  // 同じ長さ・向きで描く（time1/price1は描画時に矢先とこのずれから求め直す）。旧データには無く、その場合は従来どおり時刻・価格で結ぶ
  dx?: number; dy?: number;
}

// ── ブラシ（フリーハンド） ───────────────────────────────────────────────

// TradingViewの「ブラシ」相当。ドラッグの軌跡をそのまま点列として持つ
// （2点だけの図形と違い、なめらかさに応じて点数が増減する）。線種の概念は無く
// （フリーハンドの線に破線/点線は馴染まない）、色と太さ・手ブレ補正の強さを持つ

// 手ブレ補正（描画直前にかけるボックスフィルタの通過回数）のデフォルト値。
// 元は固定12回だったが、パレットで自由に調整できるようにした際の初期値として残す
export const DEFAULT_BRUSH_SMOOTHING = 12;

export interface DrawnBrush {
  id: number;
  points: { time: number; price: number }[];
  color: string;
  width: LineWidth;
  // 手ブレ補正の強さ（ボックスフィルタの通過回数。0=補正なし、大きいほど滑らかだが
  // 元の軌跡から離れる）。undefined = 既存データとの互換用でDEFAULT_BRUSH_SMOOTHINGを使う
  smoothing?: number;
  // 図形認識（三角形/円）で生成された場合その種類。直線＋平滑化なしで描画する
  // （円も、手ブレ補正の平滑化パイプラインに通すと閉じた輪の継ぎ目だけ丸められず
  // 角が残るため、点数の多い直線つなぎで代用する）。選択中はこの種類に応じた専用の
  // 編集ハンドル（三角形=各頂点、円=バウンディングボックスの角）を出して再編集できる
  shape?: 'triangle' | 'circle';
  // 水平線のhiddenTimeframesと同じ仕様（DrawnLine参照）
  hiddenTimeframes?: TimeframeSec[];
  drawnOnTimeframe?: TimeframeSec; // 描いた時の時間足（上位時間足で非表示の設定用。旧データには無い）
}

// ── テキストボックス ─────────────────────────────────────────────────────

// 文字サイズは4段階固定（px値そのものを持つ。S/M/L/XL相当）
export type TextFontSize = 14 | 18 | 24 | 32;
export const TEXT_FONT_SIZES: TextFontSize[] = [14, 18, 24, 32];

// テキストボックスの枠線。線種（水平線・垂直線・四角形と共通のLineDash）に加えて
// 「枠無し」を選べる（水平線・垂直線・四角形にはこの選択肢は無い）
export type TextBorderStyle = LineDash | 'none';

export interface DrawnText {
  id: number;
  time: number; // Unix秒（UTC）。テキストの左上のアンカー位置
  price: number;
  text: string;
  color: string;
  fontSize: TextFontSize;
  border: TextBorderStyle;
  // 水平線のhiddenTimeframesと同じ仕様（DrawnLine参照）
  hiddenTimeframes?: TimeframeSec[];
}

// 水平線・垂直線・四角形・トレンドライン・ブラシ・テキストを問わず「選択中の1つ」を表す
// channel選択時のみ使うpart: どちらの線を掴んで選択したか（'base'=基準線、'offset'=2本目の
// オフセット線）。編集マークの出し方が違う（基準線は端点ハンドル、オフセット線は中点ハンドル）
export type LineSelection = { kind: 'h' | 'v' | 'rect' | 'trend' | 'channel' | 'arrow' | 'brush' | 'text'; id: number; part?: 'base' | 'offset' };
