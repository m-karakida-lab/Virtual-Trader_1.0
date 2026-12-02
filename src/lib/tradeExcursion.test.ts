import { describe, expect, it } from 'vitest';
import { summarizeExcursions, type TradeExcursion } from './tradeExcursion';
import type { ClosedTrade } from '../types';

// pip=0.01（JPY系）。openPrice 100 → 1pip = 0.01
const t = (over: Partial<ClosedTrade>): ClosedTrade => ({
  id: 1, side: 'BUY', openPrice: 100, closePrice: 100, openTime: 0, closeTime: 1, lots: 1000, pnl: 0, ...over,
});
const ex = (mfePips: number | null): TradeExcursion => ({
  maePips: 0, mfePips, post12hFavPips: null, post24hFavPips: null, post24hAdvPips: null,
});

describe('引分（建値撤退）だけの平均MFE', () => {
  const trades = [
    t({ id: 1, pnl: 0, tp: 101 }),   // TPまで100pips、MFE 50 → 50%
    t({ id: 2, pnl: 0, tp: 101 }),   // MFE 80 → 80%
    t({ id: 3, pnl: 0 }),            // TP無し: pipsには入るが%には入らない（MFE 20）
    t({ id: 4, pnl: 500, tp: 101 }), // 勝ち: 対象外
    t({ id: 5, pnl: -300, tp: 101 }),// 負け: 対象外
    t({ id: 6, pnl: 0, tp: 101 }),   // MFE未計算(null): 対象外
  ];
  const m = new Map<number, TradeExcursion>([[1, ex(50)], [2, ex(80)], [3, ex(20)], [4, ex(300)], [5, ex(10)], [6, ex(null)]]);
  const s = summarizeExcursions(trades, m);

  it('pipsの平均は引分でMFEのある取引だけ', () => {
    expect(s.drawMfeCount).toBe(3);
    expect(s.avgMfePipsForDraws).toBeCloseTo(50, 5);
  });
  it('TP距離に対する割合はTPを設定していた引分だけ', () => {
    expect(s.drawMfeTpCount).toBe(2);
    expect(s.avgMfeTpPctForDraws).toBeCloseTo(65, 5);
  });
  it('引分が無ければnull', () => {
    const e = summarizeExcursions([t({ pnl: 100 })], new Map([[1, ex(10)]]));
    expect(e.drawMfeCount).toBe(0);
    expect(e.avgMfePipsForDraws).toBeNull();
    expect(e.avgMfeTpPctForDraws).toBeNull();
  });
});
