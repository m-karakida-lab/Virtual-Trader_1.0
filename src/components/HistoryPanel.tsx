import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { createChart, type IChartApi, type ISeriesApi, type Time } from 'lightweight-charts';
import { useTraderStore } from '../store/useTraderStore';
import type { ClosedTrade } from '../types';
import { LINE_COLORS, TIMEFRAMES } from '../types';
import { fmtVTime } from './Controls';
import { currencySymbol } from '../lib/currency';
import { pricePrecision } from '../lib/pips';
import { fmtDuration, tradePips } from '../lib/tradeFormat';
import { computeTradeStats, plannedRR, slWidthPips, SL_WIDTH_SPLIT_PIPS } from '../lib/tradeStats';
import { downloadAiAnalysis } from '../lib/aiExport';
import { downloadTradePdf } from '../lib/tradePdf';
import { SESSIONS } from '../lib/sessions';
import { initDuckDB } from '../lib/duckdb';
import { computeTradeExcursions, summarizeExcursions, type TradeExcursion } from '../lib/tradeExcursion';

const SESSION_COLOR: Record<string, string> = {
  ...Object.fromEntries(SESSIONS.map(s => [s.key, s.color])),
  other: '#666',
};

const fmt = (n: number) => Math.round(n).toLocaleString('ja-JP');

// ラベルと値の間は、ラベル側を固定幅にして値をすぐ隣に詰めて置く
// （space-betweenで箱の端まで離すと、横幅が広い時に間延びして見づらい）
function StatRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', gap: '10px', fontSize: '13px', padding: '3px 0' }}>
      <span style={{ color: '#888', width: '190px', flexShrink: 0, whiteSpace: 'nowrap' }}>{label}</span>
      <span style={{ color: '#ddd', fontVariantNumeric: 'tabular-nums', fontWeight: 600, whiteSpace: 'nowrap' }}>{value}</span>
    </div>
  );
}

// セッション別分析の1行。件数＋損益（正負で色分けした横棒）を横並びで見せる
// 4セッション（東京/ロンドン/NY/セッション外）が件数の取り分を奪い合う1本の横棒
// （個別に4本の棒を並べると「何と比べて長い/短いのか」が分かりにくい。SplitBar（2値）と
// 同じ考え方を4値に拡張）。損益は符号があり幅の奪い合いに使えない（マイナスをどう扱うか
// 自明でない）ため、バーは件数の比率のみで表現し、損益は下の凡例にテキストで別途示す
function SessionSplitBar({
  buckets, sym,
}: {
  buckets: { key: string; label: string; color: string; count: number; pnl: number }[];
  sym: string;
}) {
  const totalCount = buckets.reduce((s, b) => s + b.count, 0);
  // 利益バーはDirectionalPnlBarと同じ考え方: 赤字セッションは幅0（黒字セッションだけで
  // 取り分を分け合う）。赤字の金額自体は下の凡例テキスト（赤）で示す
  const totalPositivePnl = buckets.reduce((s, b) => s + Math.max(0, b.pnl), 0);
  const boxStyle: React.CSSProperties = { border: '1px solid #1e1e1e', borderRadius: '4px', padding: '10px 12px' };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {/* パフォーマンス分析のStatGroupと同じく、項目ごとに枠を付けて区切りをはっきりさせる。
          枠の幅自体をバーに合わせて絞り、枠の右端がバーの右端から離れすぎないようにする
          （バーだけ50%に縮めても箱は全幅のままだと右側が余って間延びして見えたため） */}
      <div style={{ ...boxStyle, width: '50%' }}>
        <div style={{ color: '#555', fontSize: '11px', marginBottom: '4px' }}>件数</div>
        <div style={{ height: '10px', borderRadius: '5px', overflow: 'hidden', display: 'flex', backgroundColor: '#1a1a1a' }}>
          {totalCount > 0 && buckets.map(b => (
            b.count > 0 ? <div key={b.key} style={{ width: `${(b.count / totalCount) * 100}%`, backgroundColor: b.color }} /> : null
          ))}
        </div>
      </div>

      <div style={{ ...boxStyle, width: '50%' }}>
        <div style={{ color: '#555', fontSize: '11px', marginBottom: '4px' }}>利益</div>
        <div style={{ height: '10px', borderRadius: '5px', overflow: 'hidden', display: 'flex', backgroundColor: '#1a1a1a' }}>
          {totalPositivePnl > 0 && buckets.map(b => (
            b.pnl > 0 ? <div key={b.key} style={{ width: `${(b.pnl / totalPositivePnl) * 100}%`, backgroundColor: b.color }} /> : null
          ))}
        </div>
      </div>

      <div style={{ ...boxStyle, width: '50%', display: 'flex', flexDirection: 'column', gap: '6px' }}>
        {buckets.map(b => (
          <div key={b.key} style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px' }}>
            <span style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: b.color, flexShrink: 0 }} />
            <span style={{ width: '76px', flexShrink: 0, color: '#aaa' }}>{b.label}</span>
            <span style={{ width: '44px', flexShrink: 0, fontSize: '12px', color: '#666' }}>{b.count}件</span>
            <span style={{
              fontWeight: 700, fontVariantNumeric: 'tabular-nums',
              color: b.pnl >= 0 ? '#26a69a' : '#ef5350',
            }}>{b.pnl >= 0 ? '+' : ''}{sym}{fmt(b.pnl)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// パネル内の大見出し（■パフォーマンス分析 等）。StatGroupの見出し（カテゴリの中区分、
// アクセント色）よりさらに一段上の階層だと分かるよう、明るい白系の色・少し大きめの文字にする
const sectionTitle: React.CSSProperties = {
  color: '#ccc', fontSize: '15px', fontWeight: 700,
};

function StatGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ border: '1px solid #1e1e1e', borderRadius: '4px', padding: '12px 14px', width: 'fit-content' }}>
      <div style={{
        color: '#42a5f5', fontSize: '14px', fontWeight: 700, marginBottom: '8px',
        paddingBottom: '6px', borderBottom: '1px solid #2a2a2a',
      }}>{title}</div>
      <div>{children}</div>
    </div>
  );
}

// 2つの内訳（勝敗・ロング/ショート等）を横棒1本で示す簡易チャート。
// 件数・金額どちらでも使えるよう「表示用ラベル文字列」を呼び出し側で作って渡す
function SplitBar({
  aLabel, aValue, aColor, bLabel, bValue, bColor, cLabel, cValue, cColor,
}: {
  aLabel: string; aValue: number; aColor: string;
  bLabel: string; bValue: number; bColor: string;
  // 中央の第3区分（あれば a・c・b の順に並べる。勝ち・引分・負けなど）
  cLabel?: string; cValue?: number; cColor?: string;
}) {
  const cv = cLabel !== undefined ? (cValue ?? 0) : 0;
  const total = aValue + bValue + cv;
  const pct = (v: number) => (total > 0 ? (v / total) * 100 : 0);
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', marginBottom: '4px' }}>
        <span style={{ color: aColor, fontWeight: 700 }}>{aLabel}</span>
        {cLabel !== undefined && <span style={{ color: cColor, fontWeight: 700 }}>{cLabel}</span>}
        <span style={{ color: bColor, fontWeight: 700 }}>{bLabel}</span>
      </div>
      <div style={{ height: '10px', borderRadius: '5px', overflow: 'hidden', display: 'flex', backgroundColor: '#1a1a1a' }}>
        {total > 0 ? (
          <>
            <div style={{ width: `${pct(aValue)}%`, backgroundColor: aColor }} />
            {cLabel !== undefined && <div style={{ width: `${pct(cv)}%`, backgroundColor: cColor }} />}
            <div style={{ width: `${pct(bValue)}%`, backgroundColor: bColor }} />
          </>
        ) : null}
      </div>
    </div>
  );
}

// 符号付き金額（ロング利益・ショート利益）を、正負で色分けした横棒で比較する簡易チャート。
// ゼロを起点に左右へ伸ばすのではなく、単純に絶対値の比率で棒の長さを揃える（値の大小比較が目的で
// 収支の対称性までは要らないため。マイナスは赤、プラスは緑で判別できれば十分）
// ロング/ショートの利益を「どちらが利益の何割を占めるか」が分かる1本の横棒で示す。
// SplitBarと同じ考え方だが、両側とも同じ色に固定できないため（片方が損失のことがある）、
// 各セグメントの色をその側の符号（黒字/赤字）で決める。幅は絶対値の比率
function DirectionalPnlBar({ longPnl, shortPnl, sym }: { longPnl: number; shortPnl: number; sym: string }) {
  // バーは「利益への貢献度」を示すため、赤字側は幅0にする（黒字側だけで100%を占める）。
  // マイナスの取引額の大小をバーの幅に反映すると、赤字が大きいほどバーが目立って
  // 「黒字を出しているように」誤読されかねないため。赤字の金額自体はテキスト（赤）で示す
  const longPositive = Math.max(0, longPnl);
  const shortPositive = Math.max(0, shortPnl);
  const totalPositive = longPositive + shortPositive;
  const longPct = totalPositive > 0 ? (longPositive / totalPositive) * 100 : 0;
  const LONG_COLOR = '#42a5f5';
  const SHORT_COLOR = '#ab47bc';
  const LOSS_COLOR = '#ef5350';
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', marginBottom: '4px' }}>
        <span style={{ color: longPnl < 0 ? LOSS_COLOR : LONG_COLOR, fontWeight: 700 }}>ロング {longPnl >= 0 ? '+' : ''}{sym}{fmt(longPnl)}</span>
        <span style={{ color: shortPnl < 0 ? LOSS_COLOR : SHORT_COLOR, fontWeight: 700 }}>ショート {shortPnl >= 0 ? '+' : ''}{sym}{fmt(shortPnl)}</span>
      </div>
      <div style={{ height: '10px', borderRadius: '5px', overflow: 'hidden', display: 'flex', backgroundColor: '#1a1a1a' }}>
        {totalPositive > 0 && (
          <>
            {longPositive > 0 && <div style={{ width: `${longPct}%`, backgroundColor: LONG_COLOR }} />}
            {shortPositive > 0 && <div style={{ width: `${100 - longPct}%`, backgroundColor: SHORT_COLOR }} />}
          </>
        )}
      </div>
    </div>
  );
}

interface PerformanceStats {
  total: number; wins: number; losses: number; draws: number;
  longCount: number; shortCount: number;
  longPnl: number; shortPnl: number;
}

const pctOf = (n: number, total: number) => (total > 0 ? `${((n / total) * 100).toFixed(1)}%` : '—');

function computeStats(trades: ClosedTrade[]): PerformanceStats {
  let wins = 0, losses = 0, longCount = 0, shortCount = 0, longPnl = 0, shortPnl = 0;
  for (const t of trades) {
    if (t.pnl > 0) wins++; else if (t.pnl < 0) losses++;
    if (t.side === 'BUY') { longCount++; longPnl += t.pnl; } else { shortCount++; shortPnl += t.pnl; }
  }
  return { total: trades.length, wins, losses, draws: trades.length - wins - losses, longCount, shortCount, longPnl, shortPnl };
}

function fmtDateTime(sec: number): string {
  const d = new Date(sec * 1000);
  const M = d.getUTCMonth() + 1;
  const D = d.getUTCDate();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${M}/${D} ${hh}:${mm}`;
}

export function HistoryPanel() {
  const closedTrades   = useTraderStore(s => s.closedTrades);
  const initialBalance = useTraderStore(s => s.initialBalance);
  const balance         = useTraderStore(s => s.balance);
  const quoteCurrency   = useTraderStore(s => s.quoteCurrency);
  const symbol           = useTraderStore(s => s.symbol);
  const toggleHistoryPanel = useTraderStore(s => s.toggleHistoryPanel);
  const jumpToTime = useTraderStore(s => s.jumpToTime);
  const scrollToTradeId = useTraderStore(s => s.scrollToTradeId);
  const setScrollToTradeId = useTraderStore(s => s.setScrollToTradeId);
  const sym = currencySymbol(quoteCurrency);

  const containerRef = useRef<HTMLDivElement>(null);
  const chartWrapRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const rowRefs = useRef<Map<number, HTMLTableRowElement>>(new Map());
  const [highlightedTradeId, setHighlightedTradeId] = useState<number | null>(null);
  const memoTradeId = useTraderStore(s => s.memoTradeId);
  const setMemoTradeId = useTraderStore(s => s.setMemoTradeId);
  // lightweight-charts標準の最終値価格ライン（priceLineVisible）はチャート全幅に横線を引く
  // 仕様で短くできないため無効化し、自前のDOMオーバーレイで「現在値〜価格軸のラベル」の
  // 区間だけの短い線を描く（過去側には線を伸ばさない）
  const lastValueLineRef = useRef<HTMLDivElement | null>(null);
  const lastValueLabelRef = useRef<HTMLDivElement | null>(null);
  const lastPointRef = useRef<{ time: number; value: number } | null>(null);
  const syncLastValueLineRef = useRef<() => void>(() => {});

  const sorted = [...closedTrades].sort((a, b) => a.closeTime - b.closeTime);
  const [pdfBusy, setPdfBusy] = useState(false);

  const stats = useMemo(() => computeStats(closedTrades), [closedTrades]);
  const rs = useMemo(() => computeTradeStats(closedTrades, initialBalance), [closedTrades, initialBalance]);

  // MAE/MFE・決済後の値幅は1分足を遡ってDuckDBに問い合わせる必要があるため非同期。
  // パネルを開くたび（マウントごと）に取得し直す。読み込み中はnullのまま（該当セクションを出さない）
  const [excursions, setExcursions] = useState<Map<number, TradeExcursion> | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (closedTrades.length === 0) { setExcursions(new Map()); return; }
    setExcursions(null);
    (async () => {
      const db = await initDuckDB();
      const result = await computeTradeExcursions(db, closedTrades);
      if (!cancelled) setExcursions(result);
    })();
    return () => { cancelled = true; };
  }, [closedTrades]);
  const excursionSummary = useMemo(
    () => excursions ? summarizeExcursions(closedTrades, excursions) : null,
    [closedTrades, excursions],
  );

  // リスク・パフォーマンス指標セクション専用のフォーマッタ（symは通貨記号、rsはcomputeTradeStatsの結果）
  const fmtMoney = (n: number) => `${n >= 0 ? '+' : ''}${sym}${fmt(n)}`;
  const fmtMoneyAbs = (n: number) => `${sym}${fmt(Math.abs(n))}`;
  const fmtPct = (n: number, digits = 1) => `${n.toFixed(digits)}%`;
  const nn = <T,>(v: T | null, f: (v: T) => string) => v === null ? '—' : f(v);

  // チャート初期化（マウント時1回のみ）
  useEffect(() => {
    if (!containerRef.current || !chartWrapRef.current) return;
    const chart = createChart(containerRef.current, {
      layout: { background: { color: '#0d0d0d' }, textColor: '#888', fontSize: 12 },
      grid: { vertLines: { color: '#1a1a1a' }, horzLines: { color: '#1a1a1a' } },
      rightPriceScale: { borderColor: '#1e1e1e' },
      timeScale: { borderColor: '#1e1e1e', timeVisible: true, secondsVisible: false },
      // 標準クロスヘアの価格軸ラベル（水平線に付く価格バッジ）も、priceLineVisible/
      // lastValueVisibleとは別に独立して出るため、自前の現在値ラベルと重なって二重表示に
      // なっていた。このミニチャートではクロスヘアでの価格読み取りは不要なのでラベルだけ消す
      crosshair: { horzLine: { labelVisible: false } },
      // 価格軸の目盛りラベルも自前の現在値ラベルと同じカンマ区切り表記に揃える
      localization: { priceFormatter: (price: number) => fmt(price) },
      width: containerRef.current.clientWidth,
      height: containerRef.current.clientHeight,
    });
    // 標準の最終値価格ライン（priceLineVisible）はチャート全幅に横線を引いてしまい短く
    // できないため無効化し、下のsyncLastValueLineで自前の短い線に差し替える
    // priceLineVisible（線+ラベル）とlastValueVisible（価格軸側のラベルのみ）は別オプション。
    // 前者だけ消しても後者の標準ラベルが価格軸に居座り、自前ラベルと二重表示になっていた
    const series = chart.addLineSeries({ color: '#42a5f5', lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
    chartRef.current = chart;
    seriesRef.current = series;

    const line = document.createElement('div');
    // border-top（点線）だと表示されない環境があったため、確実に見えるbackgroundColor塗り
    // つぶしの1px高さ帯に変更。z-indexも明示してチャート本体のcanvasより確実に手前にする
    // グラフ本体と同じ色の実線だと目立ちすぎるため、繰り返しグラデーションで点線に見せる
    // （border-top方式は表示されない環境があったため使わない。backgroundColor塗りつぶしの
    // 発展形として、背景を交互の色/透明の帯にするだけで済み同じ理由で確実に描画される）
    line.style.position = 'absolute';
    line.style.height = '1px';
    line.style.backgroundImage = 'repeating-linear-gradient(to right, #42a5f5 0, #42a5f5 4px, transparent 4px, transparent 8px)';
    line.style.pointerEvents = 'none';
    line.style.zIndex = '5';
    line.style.display = 'none';
    // 価格軸の目盛りラベルと同じY位置にたまたま重なると、自前ラベルの隙間から標準ラベルの
    // 文字が透けて見えてしまっていた（右端揃えのwidth自動＝文字ぶんの幅しか無く、目盛り
    // ラベルの方が横幅が広いとはみ出す）。幅を価格軸カラムの実測幅（chart.priceScale('right')
    // .width()）に固定し、その列を完全に覆い隠すようにする
    const label = document.createElement('div');
    label.style.position = 'absolute';
    label.style.transform = 'translateY(-50%)';
    label.style.right = '0';
    label.style.boxSizing = 'border-box';
    // lightweight-charts標準の目盛りラベルは左揃え（数字の左端が軸カラム内で揃う）なので、
    // 自前ラベルも右揃えではなく左揃えにしてインデントを合わせる
    label.style.textAlign = 'left';
    label.style.backgroundColor = '#42a5f5';
    label.style.color = '#0d0d0d';
    label.style.fontSize = '11px';
    label.style.fontWeight = '700';
    label.style.padding = '1px 4px 1px 12px';
    label.style.borderRadius = '2px';
    label.style.pointerEvents = 'none';
    label.style.zIndex = '6';
    label.style.display = 'none';
    chartWrapRef.current.appendChild(line);
    chartWrapRef.current.appendChild(label);
    lastValueLineRef.current = line;
    lastValueLabelRef.current = label;

    const syncLastValueLine = () => {
      const el = lastValueLineRef.current, lab = lastValueLabelRef.current, p = lastPointRef.current;
      if (!el || !lab || !p || !chartWrapRef.current) return;
      const x = chart.timeScale().timeToCoordinate(p.time as Time);
      const y = series.priceToCoordinate(p.value);
      if (x === null || y === null) { el.style.display = 'none'; lab.style.display = 'none'; return; }
      // right:0（残りをrightで埋める）だと、親のレイアウトが未確定なタイミングで幅が
      // 意図せず潰れて見えなくなることがあったため、幅を実測して明示的に指定する
      const wrapWidth = chartWrapRef.current.clientWidth;
      el.style.display = 'block';
      el.style.left = `${x}px`;
      el.style.width = `${Math.max(0, wrapWidth - x)}px`;
      el.style.top = `${y}px`;
      lab.style.display = 'block';
      lab.style.top = `${y}px`;
      // 価格軸の目盛りラベル列を完全に覆う幅にする（最低でもパディング込みの文字幅は確保）
      const axisWidth = chart.priceScale('right').width();
      lab.style.width = `${Math.max(axisWidth, 40)}px`;
      lab.textContent = fmt(p.value);
    };
    syncLastValueLineRef.current = syncLastValueLine;
    chart.timeScale().subscribeVisibleTimeRangeChange(syncLastValueLine);

    const handleResize = () => {
      if (!containerRef.current) return;
      chart.applyOptions({ width: containerRef.current.clientWidth, height: containerRef.current.clientHeight });
      syncLastValueLine();
    };
    const ro = new ResizeObserver(handleResize);
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      chart.timeScale().unsubscribeVisibleTimeRangeChange(syncLastValueLine);
      chart.remove();
      line.remove();
      label.remove();
    };
  }, []);

  // エクイティカーブの再描画
  useEffect(() => {
    if (!seriesRef.current) return;
    let bal = initialBalance;
    const data: { time: Time; value: number }[] = [];
    if (sorted.length > 0) {
      data.push({ time: (sorted[0].closeTime - 1) as Time, value: bal });
      for (const t of sorted) {
        bal += t.pnl;
        data.push({ time: t.closeTime as Time, value: bal });
      }
    }
    seriesRef.current.setData(data);
    chartRef.current?.timeScale().fitContent();
    lastPointRef.current = data.length > 0 ? { time: data[data.length - 1].time as number, value: data[data.length - 1].value } : null;
    syncLastValueLineRef.current();
    // setData/fitContent直後はレイアウトが未確定でtimeToCoordinate/priceToCoordinateが
    // 古い座標を返すことがある（他のチャートと同じ既知の挙動）。1フレームだけでも足りない
    // ことがあるため2フレーム後まで念のため再同期する
    requestAnimationFrame(() => {
      syncLastValueLineRef.current();
      requestAnimationFrame(() => syncLastValueLineRef.current());
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closedTrades, initialBalance]);

  // チャート上のトレードマーカー（#N）クリックで、取引一覧の該当行までスクロール＋一瞬ハイライトする
  useEffect(() => {
    if (scrollToTradeId === null) return;
    const el = rowRefs.current.get(scrollToTradeId);
    if (el) {
      el.scrollIntoView({ block: 'center' });
      setHighlightedTradeId(scrollToTradeId);
      const timer = window.setTimeout(() => setHighlightedTradeId(null), 1800);
      setScrollToTradeId(null);
      return () => window.clearTimeout(timer);
    }
    setScrollToTradeId(null);
  }, [scrollToTradeId, setScrollToTradeId]);

  return (
    <div style={{
      position: 'absolute', inset: 0, backgroundColor: 'rgba(5,5,5,0.92)',
      zIndex: 100, display: 'flex', flexDirection: 'column', padding: '20px 24px',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: '16px' }}>
          <span style={{ color: '#e0e0e0', fontSize: '18px', fontWeight: 700 }}>取引履歴</span>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            onClick={() => downloadAiAnalysis({ closedTrades, initialBalance, balance, quoteCurrency, symbol, sym, excursions }, symbol || 'trade')}
            disabled={sorted.length === 0 || excursions === null}
            title="集計指標・取引一覧（MAE/MFE・損切り後の値動き込み）を、外部のAI（ChatGPT/Claude等）にそのまま読み込ませて分析してもらえる形式のMarkdownファイルとして書き出す"
            style={{
              background: 'none', border: '1px solid #444', color: (sorted.length === 0 || excursions === null) ? '#555' : '#aaa',
              borderRadius: '4px', padding: '6px 14px', cursor: (sorted.length === 0 || excursions === null) ? 'default' : 'pointer', fontSize: '14px',
            }}
          >📊 AI分析用エクスポート{excursions === null && sorted.length > 0 ? '（集計中…）' : ''}</button>
          <button
            onClick={async () => {
              setPdfBusy(true);
              try { await downloadTradePdf(sorted, { symbol: symbol || '', sym }, symbol || 'trade'); } finally { setPdfBusy(false); }
            }}
            disabled={sorted.length === 0 || pdfBusy}
            title="取引ごとに1ページ（エントリー時の画像と決済20足後の画像、取引の要約）のPDFを書き出す"
            style={{
              background: 'none', border: '1px solid #444', color: (sorted.length === 0 || pdfBusy) ? '#555' : '#aaa',
              borderRadius: '4px', padding: '6px 14px', cursor: (sorted.length === 0 || pdfBusy) ? 'default' : 'pointer', fontSize: '14px',
            }}
          >{pdfBusy ? '📄 PDF作成中…' : '📄 取引画像PDF'}</button>
          <button onClick={toggleHistoryPanel} style={{
            background: 'none', border: '1px solid #444', color: '#aaa',
            borderRadius: '4px', padding: '6px 14px', cursor: 'pointer', fontSize: '14px',
          }}>閉じる</button>
        </div>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <div style={{ border: '1px solid #1e1e1e', borderRadius: '4px', padding: '14px 16px', flexShrink: 0 }}>
          <div style={{ ...sectionTitle, marginBottom: '10px' }}>■残高の推移</div>
          <div ref={chartWrapRef} style={{ height: '220px', position: 'relative' }}>
            <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
          </div>
        </div>

        {sorted.length > 0 && (
          <div style={{ border: '1px solid #1e1e1e', borderRadius: '4px', padding: '14px 16px', flexShrink: 0 }}>
            <div style={{ ...sectionTitle, marginBottom: '10px' }}>■リスクとパフォーマンス指標</div>
            {/* grid 2列だと箱がパネル半分の幅まで伸び、中身（ラベル+値）はその半分しか
                使わないので右側が丸ごと空いて間延びして見えた。箱自体を中身の幅に合わせて
                flex-wrapで並べる方式に変更（StatGroupのmaxWidth参照） */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
              <StatGroup title="収入">
                <StatRow label="純利益" value={fmtMoney(rs.netProfit)} />
                <StatRow label="平均トレード損益" value={fmtMoney(rs.avgTradePnl)} />
                <StatRow label="利益総計" value={fmtMoneyAbs(rs.grossProfit)} />
                <StatRow label="損失総計" value={fmtMoneyAbs(rs.grossLoss)} />
                <StatRow label="月平均利益" value={fmtMoney(rs.avgMonthlyProfit)} />
                <StatRow label="利益平均額" value={fmtMoneyAbs(rs.avgWin)} />
                <StatRow label="損失平均額" value={fmtMoneyAbs(rs.avgLoss)} />
                <StatRow label="最大ドローダウン" value={fmtMoneyAbs(rs.maxDrawdown)} />
                <StatRow label="プロフィットファクター" value={nn(rs.profitFactor, v => v.toFixed(2))} />
                <StatRow label="リターン" value={nn(rs.returnPct, v => fmtPct(v))} />
              </StatGroup>

              <StatGroup title="トレード数">
                <StatRow label="合計トレード" value={`${rs.totalTrades}`} />
                <StatRow label="勝ちトレード" value={`${rs.winCount}`} />
                <StatRow label="負けトレード" value={`${rs.lossCount}`} />
                <StatRow label="引分トレード（建値撤退）" value={`${rs.drawCount}`} />
                <StatRow label="最大連続利益トレード数" value={`${rs.maxConsecutiveWins}`} />
                <StatRow label="最大連続損失トレード数" value={`${rs.maxConsecutiveLosses}`} />
                <StatRow label="週平均トレード数" value={nn(rs.avgTradesPerWeek, v => v.toFixed(1))} />
                <StatRow label="月平均トレード数" value={nn(rs.avgTradesPerMonth, v => v.toFixed(1))} />
                <StatRow label="勝ちトレードの月平均回数" value={nn(rs.avgWinsPerMonth, v => v.toFixed(1))} />
                <StatRow label="負けトレードの月平均回数" value={nn(rs.avgLossesPerMonth, v => v.toFixed(1))} />
                <StatRow label="1トレードの最大利益" value={fmtMoneyAbs(rs.largestWin)} />
                <StatRow label="1トレードの最大損失" value={fmtMoneyAbs(rs.largestLoss)} />
              </StatGroup>

              <StatGroup title="時間">
                <StatRow label="経過日数" value={rs.elapsedDays.toFixed(1)} />
                <StatRow label="経過月数" value={rs.elapsedMonths.toFixed(1)} />
                <StatRow label="平均保有期間" value={nn(rs.avgHoldSec, v => fmtDuration(v))} />
                <StatRow label="平均保有期間（勝ち）" value={nn(rs.avgHoldWinSec, v => fmtDuration(v))} />
                <StatRow label="平均保有期間（負け）" value={nn(rs.avgHoldLossSec, v => fmtDuration(v))} />
              </StatGroup>

              <StatGroup title="その他">
                <StatRow label="最大ロット" value={rs.maxLots.toLocaleString()} />
                <StatRow label="勝率 / 損失率 / 引分率" value={rs.winRatePct === null ? '—' : `${fmtPct(rs.winRatePct)} / ${fmtPct(rs.lossRatePct ?? 0)} / ${fmtPct(rs.drawRatePct ?? 0)}`} />
                <StatRow label="負けていない割合（勝ち＋引分）" value={nn(rs.noLossRatePct, v => fmtPct(v))} />
                <StatRow label="平均リスクリワード比" value={rs.avgPlannedRR === null ? '—' : `1 : ${rs.avgPlannedRR.toFixed(2)}（${rs.rrSetCount}件）`} />
              </StatGroup>
            </div>
          </div>
        )}

        {sorted.length > 0 && (
          <div style={{
            display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '16px',
            padding: '14px 16px', border: '1px solid #1e1e1e',
            borderRadius: '4px', flexShrink: 0,
          }}>
            <div style={{ ...sectionTitle, gridColumn: '1 / -1' }}>■パフォーマンス分析</div>

            {/* リスクとパフォーマンス指標のStatGroupと同じく、項目ごとに枠を付けて区切りを
                はっきりさせる */}
            <div style={{ border: '1px solid #1e1e1e', borderRadius: '4px', padding: '10px 12px' }}>
              <div style={{ color: '#666', fontSize: '12px', marginBottom: '8px' }}>総取引数 {stats.total}</div>
              <SplitBar
                aLabel={`勝ち ${stats.wins}（${pctOf(stats.wins, stats.total)}）`} aValue={stats.wins} aColor="#26a69a"
                cLabel={`引分 ${stats.draws}（${pctOf(stats.draws, stats.total)}）`} cValue={stats.draws} cColor="#9aa0a6"
                bLabel={`負け ${stats.losses}（${pctOf(stats.losses, stats.total)}）`} bValue={stats.losses} bColor="#ef5350"
              />
              <div style={{ color: '#666', fontSize: '11px', marginTop: '6px' }}>
                負けていない割合 {pctOf(stats.wins + stats.draws, stats.total)}（勝ち＋引分）
              </div>
            </div>

            <div style={{ border: '1px solid #1e1e1e', borderRadius: '4px', padding: '10px 12px' }}>
              <div style={{ color: '#666', fontSize: '12px', marginBottom: '8px' }}>ポジション</div>
              <SplitBar
                aLabel={`ロング ${stats.longCount}`} aValue={stats.longCount} aColor="#42a5f5"
                bLabel={`ショート ${stats.shortCount}`} bValue={stats.shortCount} bColor="#ab47bc"
              />
            </div>

            <div style={{ border: '1px solid #1e1e1e', borderRadius: '4px', padding: '10px 12px' }}>
              <div style={{ color: '#666', fontSize: '12px', marginBottom: '8px' }}>利益（方向別）</div>
              <DirectionalPnlBar longPnl={stats.longPnl} shortPnl={stats.shortPnl} sym={sym} />
            </div>
          </div>
        )}

        {sorted.length > 0 && (
          <div style={{ border: '1px solid #1e1e1e', borderRadius: '4px', padding: '14px 16px', flexShrink: 0 }}>
            <div style={{ ...sectionTitle, marginBottom: '10px' }}>■方向別分析（BUY / SELL）</div>
            <div style={{ color: '#555', fontSize: '11px', marginBottom: '10px' }}>上位足の方向に逆らう側で負けを拾っていないかの確認用。引分＝損益ちょうど0（建値撤退）</div>
            <table style={{ borderCollapse: 'collapse', fontSize: '13px', color: '#aaa' }}>
              <thead>
                <tr style={{ color: '#666', textAlign: 'right' }}>
                  {['方向', '件数', '勝ち', '引分', '負け', '勝率', '負けていない割合', '損益'].map((h, i) => (
                    <th key={h} style={{ padding: '4px 14px', fontWeight: 400, textAlign: i === 0 ? 'left' : 'right' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rs.byDirection.map(d => (
                  <tr key={d.side} style={{ borderTop: '1px solid #161616' }}>
                    <td style={{ padding: '6px 14px', fontWeight: 700, color: d.side === 'BUY' ? '#42a5f5' : '#ab47bc' }}>{d.label}</td>
                    <td style={{ padding: '6px 14px', textAlign: 'right' }}>{d.count}</td>
                    <td style={{ padding: '6px 14px', textAlign: 'right', color: '#26a69a' }}>{d.wins}</td>
                    <td style={{ padding: '6px 14px', textAlign: 'right', color: '#9aa0a6' }}>{d.draws}</td>
                    <td style={{ padding: '6px 14px', textAlign: 'right', color: '#ef5350' }}>{d.losses}</td>
                    <td style={{ padding: '6px 14px', textAlign: 'right' }}>{nn(d.winRatePct, v => fmtPct(v))}</td>
                    <td style={{ padding: '6px 14px', textAlign: 'right' }}>{nn(d.noLossRatePct, v => fmtPct(v))}</td>
                    <td style={{ padding: '6px 14px', textAlign: 'right', fontWeight: 700, color: d.pnl >= 0 ? '#26a69a' : '#ef5350' }}>
                      {d.pnl >= 0 ? '+' : ''}{sym}{fmt(d.pnl)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {sorted.length > 0 && (
          <div style={{ border: '1px solid #1e1e1e', borderRadius: '4px', padding: '14px 16px', flexShrink: 0 }}>
            <div style={{ ...sectionTitle, marginBottom: '10px' }}>■SL幅分析</div>
            <div style={{ color: '#555', fontSize: '11px', marginBottom: '10px' }}>
              エントリー価格と元のSLの距離（pips）。SLを設定した{rs.slWidth.count}件が対象。境界は{SL_WIDTH_SPLIT_PIPS}pips（狭いSLが足のノイズに狩られていないかの確認用）
            </div>
            <div style={{ color: '#aaa', fontSize: '13px', marginBottom: '8px' }}>
              平均SL幅 <span style={{ color: '#e0e0e0', fontWeight: 700 }}>{nn(rs.slWidth.avgPips, v => `${v.toFixed(1)}pips`)}</span>
            </div>
            <table style={{ borderCollapse: 'collapse', fontSize: '13px', color: '#aaa' }}>
              <thead>
                <tr style={{ color: '#666' }}>
                  {['SL幅帯', '件数', '勝ち', '引分', '負け', '勝率', '負けていない割合', '損益'].map((h, i) => (
                    <th key={h} style={{ padding: '4px 14px', fontWeight: 400, textAlign: i === 0 ? 'left' : 'right' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[rs.slWidth.narrow, rs.slWidth.wide].map(d => (
                  <tr key={d.key} style={{ borderTop: '1px solid #161616' }}>
                    <td style={{ padding: '6px 14px', fontWeight: 700 }}>{d.label}</td>
                    <td style={{ padding: '6px 14px', textAlign: 'right' }}>{d.count}</td>
                    <td style={{ padding: '6px 14px', textAlign: 'right', color: '#26a69a' }}>{d.wins}</td>
                    <td style={{ padding: '6px 14px', textAlign: 'right', color: '#9aa0a6' }}>{d.draws}</td>
                    <td style={{ padding: '6px 14px', textAlign: 'right', color: '#ef5350' }}>{d.losses}</td>
                    <td style={{ padding: '6px 14px', textAlign: 'right' }}>{nn(d.winRatePct, v => fmtPct(v))}</td>
                    <td style={{ padding: '6px 14px', textAlign: 'right' }}>{nn(d.noLossRatePct, v => fmtPct(v))}</td>
                    <td style={{ padding: '6px 14px', textAlign: 'right', fontWeight: 700, color: d.pnl >= 0 ? '#26a69a' : '#ef5350' }}>
                      {d.pnl >= 0 ? '+' : ''}{sym}{fmt(d.pnl)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {sorted.length > 0 && (
          <div style={{ border: '1px solid #1e1e1e', borderRadius: '4px', padding: '14px 16px', flexShrink: 0 }}>
            <div style={{ ...sectionTitle, marginBottom: '10px' }}>■セッション別分析</div>
            <div style={{ color: '#555', fontSize: '11px', marginBottom: '10px' }}>エントリー時刻（JST）が属するセッション基準</div>
            <SessionSplitBar
              buckets={rs.bySession.map(s => ({ key: s.key, label: s.label, color: SESSION_COLOR[s.key], count: s.count, pnl: s.pnl }))}
              sym={sym}
            />
          </div>
        )}

        {sorted.length > 0 && (
          <div style={{ border: '1px solid #1e1e1e', borderRadius: '4px', padding: '14px 16px', flexShrink: 0 }}>
            <div style={{ ...sectionTitle, marginBottom: '10px' }}>■曜日別分析</div>
            <div style={{ color: '#555', fontSize: '11px', marginBottom: '10px' }}>エントリー曜日（JST）基準</div>
            <SessionSplitBar
              buckets={rs.byWeekday.map((w, i) => ({ key: w.key, label: w.label, color: LINE_COLORS[i % LINE_COLORS.length], count: w.count, pnl: w.pnl }))}
              sym={sym}
            />
          </div>
        )}

        {sorted.length > 0 && (
          <div style={{ border: '1px solid #1e1e1e', borderRadius: '4px', padding: '14px 16px', flexShrink: 0 }}>
            <div style={{ ...sectionTitle, marginBottom: '10px' }}>■保有期間帯別分析</div>
            <div style={{ color: '#555', fontSize: '11px', marginBottom: '10px' }}>決済-建玉の保有時間で区分（デイトレ〜スイング）</div>
            <SessionSplitBar
              buckets={rs.byHoldBucket.map((b, i) => ({ key: b.key, label: b.label, color: LINE_COLORS[i % LINE_COLORS.length], count: b.count, pnl: b.pnl }))}
              sym={sym}
            />
          </div>
        )}

        {sorted.length > 0 && (
          <div style={{ border: '1px solid #1e1e1e', borderRadius: '4px', padding: '14px 16px', flexShrink: 0 }}>
            <div style={{ ...sectionTitle, marginBottom: '10px' }}>■保有中の振れ幅・損切り後の値動き</div>
            <div style={{ color: '#555', fontSize: '11px', marginBottom: '10px' }}>
              1分足まで遡って事後計算（バックテストなので決済後のデータも既知）。あくまで結果論であり、「次から握り続けるべき」という結論には直結しない点に注意
            </div>
            {excursionSummary === null ? (
              <div style={{ color: '#555', fontSize: '13px' }}>集計中…</div>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
                <StatGroup title="保有中の振れ幅">
                  <StatRow label="平均MAE（最大含み損）" value={nn(excursionSummary.avgMaePips, v => `${v.toFixed(1)}pips`)} />
                  <StatRow label="平均MFE（最大含み益）" value={nn(excursionSummary.avgMfePips, v => `${v.toFixed(1)}pips`)} />
                </StatGroup>
                <StatGroup title="R倍数（SL幅＝1.0R）">
                  <StatRow label="平均MAE/SL（最大逆行）" value={nn(excursionSummary.avgMaeR, v => `${v.toFixed(2)}R（SL設定の${excursionSummary.rCount}件）`)} />
                  <StatRow label="平均MFE/SL（最大順行）" value={nn(excursionSummary.avgMfeR, v => `${v.toFixed(2)}R`)} />
                </StatGroup>
                <StatGroup title="引分（建値撤退）の保有中の伸び">
                  <StatRow label="平均MFE" value={nn(excursionSummary.avgMfePipsForDraws, v => `${v.toFixed(1)}pips（${excursionSummary.drawMfeCount}件）`)} />
                  <StatRow label="TPまでの距離に対する平均MFE" value={nn(excursionSummary.avgMfeTpPctForDraws, v => `${v.toFixed(0)}%（TP設定の${excursionSummary.drawMfeTpCount}件）`)} />
                </StatGroup>
                <StatGroup title="負けトレードの損切り後（24h以内）">
                  <StatRow label="平均の戻り幅" value={nn(excursionSummary.avgPostCloseFavPipsForLosses, v => `${v.toFixed(1)}pips`)} />
                  <StatRow label="建値以上まで戻った割合" value={nn(excursionSummary.recoveredWithin24hPct, v => `${v.toFixed(0)}%`)} />
                </StatGroup>
              </div>
            )}
          </div>
        )}

        <div style={{ border: '1px solid #1e1e1e', borderRadius: '4px', padding: '14px 16px 0' }}>
          <div style={{ ...sectionTitle, marginBottom: '10px' }}>■取引内容一覧</div>
          {/* width:100%を素のtable-layout:autoで使うと、中身が短い列ほど余白だらけになって
              間延びして見えた。table-layout:fixed + 各列を均等割りにすることで、テーブル
              右端は箱いっぱい（下部バーの発注ボタン付近）まで届きつつ、列同士の間隔は
              中身の長さに関係なく揃うようにした */}
          <table style={{
            width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse',
            fontSize: '14px', fontVariantNumeric: 'tabular-nums',
          }}>
            <thead>
              <tr style={{ color: '#666', textAlign: 'left', borderBottom: '1px solid #1e1e1e' }}>
                <th style={{ padding: '8px 4px', width: '3%' }} title="トレード日誌メモ"></th>
                <th style={{ padding: '8px 16px', width: '4%' }}>#</th>
                <th style={{ padding: '8px 16px', width: '9%' }}>方向</th>
                <th style={{ padding: '8px 16px', width: '8%' }}>ロット</th>
                <th style={{ padding: '8px 16px', width: '10%' }}>エントリー</th>
                <th style={{ padding: '8px 16px', width: '10%' }}>決済</th>
                <th style={{ padding: '8px 16px', width: '8%' }}>開始</th>
                <th style={{ padding: '8px 16px', width: '8%' }}>終了</th>
                <th style={{ padding: '8px 16px', width: '6%' }}>保有期間</th>
                <th style={{ padding: '8px 16px', width: '6%' }} title="エントリー価格と元のSLの距離（pips）">SL幅</th>
                <th style={{ padding: '8px 16px', width: '7%' }} title="エントリー時点のTP/SLから算出したリスクリワード比">R:R</th>
                <th style={{ padding: '8px 16px', width: '10%', textAlign: 'right' }}>獲得(損失)pips</th>
                <th style={{ padding: '8px 16px', width: '11%', textAlign: 'right' }}>損益</th>
              </tr>
            </thead>
            <tbody>
              {sorted.length === 0 ? (
                <tr><td colSpan={12} style={{ padding: '24px', textAlign: 'center', color: '#444' }}>まだ取引がありません</td></tr>
              ) : (
                [...sorted].reverse().map((t, i) => (
                  <Fragment key={t.id}>
                  <tr
                    ref={el => { if (el) rowRefs.current.set(t.id, el); else rowRefs.current.delete(t.id); }}
                    onClick={() => { jumpToTime(t.openTime); toggleHistoryPanel(); }}
                    title="クリックでこのトレードの開始位置へチャートを移動"
                    style={{
                      borderBottom: '1px solid #161616', cursor: 'pointer',
                      backgroundColor: highlightedTradeId === t.id ? 'rgba(66,165,245,0.25)' : 'transparent',
                      transition: 'background-color 0.3s ease',
                    }}
                    onMouseEnter={e => { if (highlightedTradeId !== t.id) e.currentTarget.style.backgroundColor = '#161616'; }}
                    onMouseLeave={e => { e.currentTarget.style.backgroundColor = highlightedTradeId === t.id ? 'rgba(66,165,245,0.25)' : 'transparent'; }}
                  >
                    <td style={{ padding: '6px 4px', textAlign: 'center' }}>
                      <button
                        onClick={e => { e.stopPropagation(); setMemoTradeId(memoTradeId === t.id ? null : t.id); }}
                        title={t.memo ? 'トレード日誌メモを開く' : 'トレード日誌メモを書く'}
                        style={{
                          background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontSize: '13px',
                          color: t.memo ? '#42a5f5' : '#444',
                        }}
                      >{t.memo ? '📝' : '📄'}</button>
                    </td>
                    <td style={{ padding: '6px 16px', color: '#555' }}>{sorted.length - i}</td>
                    <td style={{ padding: '6px 16px', color: t.side === 'BUY' ? '#26a69a' : '#ef5350', fontWeight: 700 }}>{t.side}</td>
                    <td style={{ padding: '6px 16px', color: '#888' }}>{t.lots.toLocaleString()}</td>
                    <td style={{ padding: '6px 16px', color: '#aaa' }}>{t.openPrice.toFixed(pricePrecision(t.openPrice))}</td>
                    <td style={{ padding: '6px 16px', color: '#aaa' }}>
                      {t.closePrice.toFixed(pricePrecision(t.closePrice))}
                      {t.beMoved && <div style={{ color: '#ef5350', fontSize: '11px' }} title="含み益がSL幅の指定%に達してSLを建値へ移動した">SL→建値</div>}
                      {t.bbTpBarTime !== undefined && t.bbTpTf !== undefined && (
                        <div style={{ color: '#26a69a', fontSize: '11px' }} title="2σタッチTPの水準を出した足（直前に確定した足）">
                          2σ {TIMEFRAMES.find(x => x.sec === t.bbTpTf)?.label}・{fmtVTime(t.bbTpBarTime)}足
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '6px 16px', color: '#555' }}>{fmtDateTime(t.openTime)}</td>
                    <td style={{ padding: '6px 16px', color: '#555' }}>{fmtDateTime(t.closeTime)}</td>
                    <td style={{ padding: '6px 16px', color: '#666' }}>{fmtDuration(t.closeTime - t.openTime)}</td>
                    <td style={{ padding: '6px 16px', color: '#666' }}>{nn(slWidthPips(t), v => `${v.toFixed(1)}p`)}</td>
                    <td style={{ padding: '6px 16px', color: '#666' }}>{(() => { const rr = plannedRR(t); return rr === null ? '—' : `1:${rr.toFixed(2)}`; })()}</td>
                    <td style={{
                      padding: '6px 16px', textAlign: 'right', fontWeight: 700,
                      color: t.pnl >= 0 ? '#26a69a' : '#ef5350',
                    }}>
                      {t.pnl >= 0 ? '+' : ''}{tradePips(t).toFixed(1)}
                    </td>
                    <td style={{
                      padding: '6px 16px', textAlign: 'right', fontWeight: 700,
                      color: t.pnl >= 0 ? '#26a69a' : '#ef5350',
                    }}>
                      {t.pnl >= 0 ? '+' : ''}{sym}{fmt(t.pnl)}
                    </td>
                  </tr>
                  </Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

