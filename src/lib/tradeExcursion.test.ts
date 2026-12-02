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

describe('MAE/SL・MFE/SL（SL幅を1.0RとしたR倍数）', () => {
  // openPrice 100 → 1pip=0.01
  const exm = (mae: number | null, mfe: number | null): TradeExcursion => ({
    maePips: mae, mfePips: mfe, post12hFavPips: null, post24hFavPips: null, post24hAdvPips: null,
  });
  const trades = [
    t({ id: 1, sl: 99.8 }),           // SL幅20pips: MAE 10→0.5R、MFE 40→2R
    t({ id: 2, sl: 99.5 }),           // SL幅50pips: MAE 50→1R、MFE 25→0.5R
    t({ id: 3 }),                     // SL無し: 対象外
    t({ id: 4, sl: 99.8 }),           // MFE未計算: 対象外
  ];
  const m = new Map<number, TradeExcursion>([[1, exm(10, 40)], [2, exm(50, 25)], [3, exm(30, 30)], [4, exm(5, null)]]);
  const s = summarizeExcursions(trades, m);
  it('SLを設定し、MAE/MFEのある取引だけ、R倍数の平均を出す', () => {
    expect(s.rCount).toBe(2);
    expect(s.avgMaeR).toBeCloseTo((0.5 + 1) / 2, 5);
    expect(s.avgMfeR).toBeCloseTo((2 + 0.5) / 2, 5);
  });
  it('対象が無ければnull', () => {
    const e = summarizeExcursions([t({ id: 1 })], new Map([[1, exm(1, 1)]]));
    expect(e.rCount).toBe(0);
    expect(e.avgMaeR).toBeNull();
    expect(e.avgMfeR).toBeNull();
  });
});
