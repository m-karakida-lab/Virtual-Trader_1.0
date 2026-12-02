import { describe, expect, it } from 'vitest';
import { computeTradeStats, plannedRR } from './tradeStats';
import type { ClosedTrade } from '../types';

const t = (over: Partial<ClosedTrade>): ClosedTrade => ({
  id: 1, side: 'BUY', openPrice: 100, closePrice: 101, openTime: 0, closeTime: 1, lots: 1000, pnl: 0, ...over,
});

describe('plannedRR（発注時のリスクリワード比 reward/risk）', () => {
  it('BUY: 損切り1・利確2なら 2', () => expect(plannedRR(t({ sl: 99, tp: 102 }))).toBeCloseTo(2));
  it('SELL でも距離の絶対値で同じ', () => expect(plannedRR(t({ side: 'SELL', sl: 101, tp: 98 }))).toBeCloseTo(2));
  it('TP/SLのどちらかが無ければ null', () => {
    expect(plannedRR(t({ sl: 99 }))).toBeNull();
    expect(plannedRR(t({ tp: 102 }))).toBeNull();
  });
  it('リスク0（SLがエントリーと同値）は null', () => expect(plannedRR(t({ sl: 100, tp: 102 }))).toBeNull());
});

describe('勝ち・負け・引分（建値撤退）の件数と率', () => {
  const trades = [
    t({ id: 1, pnl: 100, closeTime: 1 }), t({ id: 2, pnl: -50, closeTime: 2 }), t({ id: 3, pnl: -50, closeTime: 3 }),
    t({ id: 4, pnl: 0, closeTime: 4 }), t({ id: 5, pnl: 0, closeTime: 5 }), t({ id: 6, pnl: 0, closeTime: 6 }),
  ];
  const rs = computeTradeStats(trades, 10000);
  it('pnlがちょうど0の取引を引分として数え、3つの合計が総数になる', () => {
    expect([rs.winCount, rs.lossCount, rs.drawCount]).toEqual([1, 2, 3]);
    expect(rs.winCount + rs.lossCount + rs.drawCount).toBe(rs.totalTrades);
  });
  it('勝率・損失率・引分率の合計は100%、負けていない割合は勝ち＋引分', () => {
    expect(rs.winRatePct).toBeCloseTo(16.667, 2);
    expect(rs.lossRatePct).toBeCloseTo(33.333, 2);
    expect(rs.drawRatePct).toBeCloseTo(50, 5);
    expect(rs.noLossRatePct).toBeCloseTo(66.667, 2);
  });
  it('取引が無ければ率はnull、引分は0', () => {
    const e = computeTradeStats([], 10000);
    expect(e.drawCount).toBe(0);
    expect(e.drawRatePct).toBeNull();
    expect(e.noLossRatePct).toBeNull();
  });
});
