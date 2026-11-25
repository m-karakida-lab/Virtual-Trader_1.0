import type { Candle, Side } from '../types';
import { BB_PERIOD, computeBB } from './indicators';

// ボリンジャーバンド±2σの水準（足ごと）。2σタッチTPの判定に使う
export interface BbLevels {
  times: number[];
  upper2: number[]; // 先頭BB_PERIOD-1本は算出できないのでNaN
  lower2: number[];
}

export function buildBbLevels(candles: Candle[]): BbLevels {
  const n = candles.length;
  const upper2 = new Array<number>(n).fill(NaN);
  const lower2 = new Array<number>(n).fill(NaN);
  const bb = computeBB(candles);
  const offset = BB_PERIOD - 1;
  for (let k = 0; k < bb.upper2.length; k++) {
    upper2[k + offset] = bb.upper2[k].value;
    lower2[k + offset] = bb.lower2[k].value;
  }
  return { times: candles.map(c => c.time), upper2, lower2 };
}

// 時刻tの時点で「直前に確定した足」の±2σ（BUY=＋2σ、SELL=−2σ）と、その足の開始時刻。
// tを含む足は未確定なので使わない
export function bbLevelAt(levels: BbLevels, side: Side, t: number): { price: number; barTime: number } | undefined {
  const { times } = levels;
  let lo = 0, hi = times.length - 1, j = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) { j = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  const closed = j - 1;
  if (closed < 0) return undefined;
  const v = side === 'BUY' ? levels.upper2[closed] : levels.lower2[closed];
  return Number.isNaN(v) ? undefined : { price: v, barTime: times[closed] };
}
