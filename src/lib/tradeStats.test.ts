import { describe, expect, it } from 'vitest';
import { computeTradeStats, directionStats, plannedRR, slWidthPips, slWidthSummary } from './tradeStats';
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

describe('方向別（BUY/SELL）の成績', () => {
  const trades = [
    t({ id: 1, side: 'BUY', pnl: 500 }), t({ id: 2, side: 'BUY', pnl: 606 }), t({ id: 3, side: 'BUY', pnl: 0 }),
    t({ id: 4, side: 'BUY', pnl: 0 }), t({ id: 5, side: 'BUY', pnl: 0 }),
    t({ id: 6, side: 'SELL', pnl: -300 }), t({ id: 7, side: 'SELL', pnl: -291 }), t({ id: 8, side: 'SELL', pnl: 0 }), t({ id: 9, side: 'SELL', pnl: 0 }),
  ];
  const [buy, sell] = directionStats(trades);
  it('件数・勝ち/引分/負け・損益を方向ごとに集計する', () => {
    expect([buy.count, buy.wins, buy.draws, buy.losses, buy.pnl]).toEqual([5, 2, 3, 0, 1106]);
    expect([sell.count, sell.wins, sell.draws, sell.losses, sell.pnl]).toEqual([4, 0, 2, 2, -591]);
  });
  it('勝率と負けていない割合', () => {
    expect(buy.winRatePct).toBeCloseTo(40, 5);
    expect(buy.noLossRatePct).toBeCloseTo(100, 5);
    expect(sell.winRatePct).toBeCloseTo(0, 5);
    expect(sell.noLossRatePct).toBeCloseTo(50, 5);
  });
  it('片方向しか無ければ、無い側は0件で率はnull。computeTradeStatsにも載る', () => {
    const only = directionStats([t({ side: 'BUY', pnl: 1 })]);
    expect(only[1].count).toBe(0);
    expect(only[1].winRatePct).toBeNull();
    expect(computeTradeStats(trades, 10000).byDirection.map(d => d.count)).toEqual([5, 4]);
  });
});

describe('SL幅（pips）の平均とSL幅帯別の成績', () => {
  // openPrice 100 → 1pip=0.01。SL 99.8 → 20pips、99.5 → 50pips
  const trades = [
    t({ id: 1, sl: 99.8, pnl: -200 }),  // 20pips 負け
    t({ id: 2, sl: 99.8, pnl: 0 }),     // 20pips 引分
    t({ id: 3, sl: 99.65, pnl: 300 }),  // 35pips ちょうど → 以上側 勝ち
    t({ id: 4, sl: 99.5, pnl: 500 }),   // 50pips 勝ち
    t({ id: 5, side: 'SELL', sl: 100.5, pnl: -500 }), // SELLでも距離の絶対値、50pips 負け
    t({ id: 6, pnl: 100 }),             // SL無し: 対象外
  ];
  it('SL幅はエントリーと元のSLの距離の絶対値。SL無しはnull', () => {
    expect(slWidthPips(trades[0])).toBeCloseTo(20, 5);
    expect(slWidthPips(trades[4])).toBeCloseTo(50, 5);
    expect(slWidthPips(trades[5])).toBeNull();
  });
  const s = slWidthSummary(trades);
  it('平均SL幅はSLを設定した取引だけ', () => {
    expect(s.count).toBe(5);
    expect(s.avgPips).toBeCloseTo((20 + 20 + 35 + 50 + 50) / 5, 5);
  });
  it('35pips未満と以上（ちょうど35は以上）で勝ち/引分/負けを分ける', () => {
    expect([s.narrow.count, s.narrow.wins, s.narrow.draws, s.narrow.losses]).toEqual([2, 0, 1, 1]);
    expect([s.wide.count, s.wide.wins, s.wide.draws, s.wide.losses]).toEqual([3, 2, 0, 1]);
    expect(s.wide.winRatePct).toBeCloseTo(66.667, 2);
    expect(s.narrow.noLossRatePct).toBeCloseTo(50, 5);
  });
  it('SLが1件も無ければ平均null・両帯0件', () => {
    const e = slWidthSummary([t({ pnl: 1 })]);
    expect(e.avgPips).toBeNull();
    expect([e.narrow.count, e.wide.count]).toEqual([0, 0]);
  });
});
