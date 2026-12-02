import { describe, expect, it } from 'vitest';
import { processOrderRange } from './orderMatching';
import type { Candle, PendingOrder, Position } from '../types';

const bar = (time: number, open: number, high: number, low: number, close: number): Candle => ({ time, open, high, low, close });
const pos = (over: Partial<Position>): Position => ({ id: 1, side: 'BUY', openPrice: 100, lots: 1000, openTime: 0, ...over });

// 約定・TP/SL判定の仕様（ADR 002）: 同一足でTPとSLの両方に触れたら不利な方（SL）を優先する
describe('processOrderRange: TP/SL', () => {
  it('BUY: 同一足でTP/SL両方に触れたらSL決済', () => {
    const candles = [bar(0, 100, 100, 100, 100), bar(60, 100, 103, 97, 100)];
    const r = processOrderRange(candles, 0, 1, [pos({ tp: 102, sl: 98 })], [], [], 1_000_000, 2);
    expect(r.positions).toHaveLength(0);
    expect(r.closedTrades).toHaveLength(1);
    expect(r.closedTrades[0].closePrice).toBe(98);
    expect(r.closedTrades[0].pnl).toBeCloseTo(-2000);
    expect(r.balance).toBeCloseTo(998_000);
    expect(r.changed).toBe(true);
  });

  it('SELL: 同一足でTP/SL両方に触れたらSL決済（損失）', () => {
    const candles = [bar(0, 100, 100, 100, 100), bar(60, 100, 103, 97, 100)];
    const r = processOrderRange(candles, 0, 1, [pos({ side: 'SELL', tp: 98, sl: 102 })], [], [], 1_000_000, 2);
    expect(r.closedTrades[0].closePrice).toBe(102);
    expect(r.closedTrades[0].pnl).toBeCloseTo(-2000);
  });

  it('BUY: TPだけに触れたらTP決済（利益）', () => {
    const candles = [bar(0, 100, 100, 100, 100), bar(60, 100, 103, 99.5, 102)];
    const r = processOrderRange(candles, 0, 1, [pos({ tp: 102, sl: 98 })], [], [], 0, 2);
    expect(r.closedTrades[0].closePrice).toBe(102);
    expect(r.closedTrades[0].pnl).toBeCloseTo(2000);
  });

  it('fromIdxの足は判定対象外（その次の足から見る）', () => {
    const candles = [bar(0, 100, 110, 90, 100), bar(60, 100, 101, 99, 100)];
    const r = processOrderRange(candles, 0, 1, [pos({ tp: 105, sl: 95 })], [], [], 0, 2);
    expect(r.positions).toHaveLength(1);
    expect(r.changed).toBe(false);
  });

  it('決済済み取引へ発注時のR:R画像を引き継ぐ', () => {
    const candles = [bar(0, 100, 100, 100, 100), bar(60, 100, 103, 99.5, 102)];
    const r = processOrderRange(candles, 0, 1, [pos({ tp: 102, rrImage: 'data:image/webp;base64,AAA' })], [], [], 0, 2);
    expect(r.closedTrades[0].rrImage).toBe('data:image/webp;base64,AAA');
  });
});

describe('processOrderRange: 指値・逆指値の約定', () => {
  const order = (over: Partial<PendingOrder>): PendingOrder => ({ id: 1, side: 'BUY', type: 'limit', price: 99, lots: 1000, ...over });

  it('足の高値〜安値の範囲に価格が入れば、注文価格・その足の時刻で建玉になる', () => {
    const candles = [bar(0, 100, 100, 100, 100), bar(60, 100, 101, 98.5, 100)];
    const r = processOrderRange(candles, 0, 1, [], [order({})], [], 0, 7);
    expect(r.pendingOrders).toHaveLength(0);
    expect(r.positions).toHaveLength(1);
    expect(r.positions[0]).toMatchObject({ id: 7, openPrice: 99, openTime: 60, side: 'BUY' });
    expect(r.nextId).toBe(8);
  });

  it('範囲に入らなければ未約定のまま', () => {
    const candles = [bar(0, 100, 100, 100, 100), bar(60, 100, 101, 99.5, 100)];
    const r = processOrderRange(candles, 0, 1, [], [order({})], [], 0, 7);
    expect(r.pendingOrders).toHaveLength(1);
    expect(r.positions).toHaveLength(0);
    expect(r.changed).toBe(false);
  });

  it('約定した注文のR:R画像は建玉へ引き継ぐ', () => {
    const candles = [bar(0, 100, 100, 100, 100), bar(60, 100, 101, 98.5, 100)];
    const r = processOrderRange(candles, 0, 1, [], [order({ rrImage: 'img' })], [], 0, 7);
    expect(r.positions[0].rrImage).toBe('img');
  });
});

// 2σタッチTP: 指定時間足の±2σの水準に触れたらその水準で決済。tpとは先に届いた方
describe('processOrderRange: 2σタッチTP', () => {
  const candles = [bar(0, 100, 100, 100, 100), bar(60, 100, 103, 99.5, 102)];

  it('BUY: 高値が＋2σに届いたら、その水準で決済する', () => {
    const r = processOrderRange(candles, 0, 1, [pos({ bbTpTf: 3600 })], [], [], 0, 2, () => ({ price: 102, barTime: 7 }));
    expect(r.closedTrades[0].closePrice).toBe(102);
    expect(r.closedTrades[0].bbTpTf).toBe(3600);
    expect(r.closedTrades[0].bbTpBarTime).toBe(7);
  });

  it('届かなければ決済しない', () => {
    const r = processOrderRange(candles, 0, 1, [pos({ bbTpTf: 3600 })], [], [], 0, 2, () => ({ price: 104, barTime: 0 }));
    expect(r.positions).toHaveLength(1);
  });

  it('SELL: 安値が−2σに届いたら決済する', () => {
    const cs = [bar(0, 100, 100, 100, 100), bar(60, 100, 100.5, 97, 98)];
    const r = processOrderRange(cs, 0, 1, [pos({ side: 'SELL', bbTpTf: 3600 })], [], [], 0, 2, () => ({ price: 98, barTime: 0 }));
    expect(r.closedTrades[0].closePrice).toBe(98);
    expect(r.closedTrades[0].pnl).toBeCloseTo(2000);
  });

  it('tpと併用: 先に届く（BUYは低い方の）水準で決済する', () => {
    const r = processOrderRange(candles, 0, 1, [pos({ tp: 101, bbTpTf: 3600 })], [], [], 0, 2, () => ({ price: 102, barTime: 0 }));
    expect(r.closedTrades[0].closePrice).toBe(101);
    expect(r.closedTrades[0].bbTpBarTime).toBeUndefined(); // 決済は価格TP側
  });

  it('SLが同じ足で先に触れていたらSL優先', () => {
    const r = processOrderRange(candles, 0, 1, [pos({ sl: 99.8, bbTpTf: 3600 })], [], [], 0, 2, () => ({ price: 102, barTime: 0 }));
    expect(r.closedTrades[0].closePrice).toBe(99.8);
  });

  it('水準が建値より不利側（BUYで建値以下）なら使わない', () => {
    const r = processOrderRange(candles, 0, 1, [pos({ bbTpTf: 3600 })], [], [], 0, 2, () => ({ price: 99, barTime: 0 }));
    expect(r.positions).toHaveLength(1);
  });

  it('水準を返せない（undefined）時は決済しない', () => {
    const r = processOrderRange(candles, 0, 1, [pos({ bbTpTf: 3600 })], [], [], 0, 2, () => undefined);
    expect(r.positions).toHaveLength(1);
  });

  it('指値が約定したポジションへbbTpTfを引き継ぐ', () => {
    const order: PendingOrder = { id: 1, side: 'BUY', type: 'limit', price: 100, lots: 1000, bbTpTf: 14400 };
    const r = processOrderRange(candles, 0, 1, [], [order], [], 0, 2, () => undefined);
    expect(r.positions[0].bbTpTf).toBe(14400);
  });
});

// 含み益がSL幅の50%に達したらSLを建値へ移す（次の足から有効）
describe('processOrderRange: SLを建値へ（50%）', () => {
  it('BUY: 高値がSL幅の50%に届いたらSLが建値へ移り、元のSLは保持する', () => {
    // 建値100・SL98（幅2）→ 101で発動
    const cs = [bar(0, 100, 100, 100, 100), bar(60, 100, 101.2, 99.5, 101)];
    const r = processOrderRange(cs, 0, 1, [pos({ sl: 98, beMove: 50 })], [], [], 0, 2);
    expect(r.positions[0].sl).toBe(100);
    expect(r.positions[0].slOrig).toBe(98);
    expect(r.closedTrades).toHaveLength(0);
    expect(r.changed).toBe(true); // 呼び出し側（ストア）はchangedの時だけ反映する
  });

  it('%を変えられる（30%: 建値100・SL98 → 100.6で発動）', () => {
    const cs = [bar(0, 100, 100, 100, 100), bar(60, 100, 100.7, 99.5, 100.5)];
    expect(processOrderRange(cs, 0, 1, [pos({ sl: 98, beMove: 30 })], [], [], 0, 2).positions[0].sl).toBe(100);
    expect(processOrderRange(cs, 0, 1, [pos({ sl: 98, beMove: 50 })], [], [], 0, 2).positions[0].sl).toBe(98);
  });

  it('旧保存データのbeMove=trueは50%として扱う', () => {
    const cs = [bar(0, 100, 100, 100, 100), bar(60, 100, 101.2, 99.5, 101)];
    const legacy = pos({ sl: 98 }); (legacy as { beMove?: unknown }).beMove = true;
    expect(processOrderRange(cs, 0, 1, [legacy], [], [], 0, 2).positions[0].sl).toBe(100);
  });

  it('届かなければ移さない', () => {
    const cs = [bar(0, 100, 100, 100, 100), bar(60, 100, 100.9, 99.5, 100.5)];
    const r = processOrderRange(cs, 0, 1, [pos({ sl: 98, beMove: 50 })], [], [], 0, 2);
    expect(r.positions[0].sl).toBe(98);
    expect(r.positions[0].slOrig).toBeUndefined();
  });

  it('移した後に建値へ戻ったら建値で決済（損益0、元のSLとbeMovedを記録）', () => {
    const cs = [bar(0, 100, 100, 100, 100), bar(60, 100, 101.2, 99.5, 101), bar(120, 101, 101, 99.9, 100.2)];
    const r = processOrderRange(cs, 0, 2, [pos({ sl: 98, beMove: 50 })], [], [], 1000, 2);
    expect(r.closedTrades[0].closePrice).toBe(100);
    expect(r.closedTrades[0].pnl).toBeCloseTo(0);
    expect(r.closedTrades[0].sl).toBe(98);
    expect(r.closedTrades[0].beMoved).toBe(true);
  });

  it('同じ足内では移動を反映しない（同じ足で建値まで戻っても決済しない）', () => {
    const cs = [bar(0, 100, 100, 100, 100), bar(60, 100, 101.2, 99.5, 100.1)];
    const r = processOrderRange(cs, 0, 1, [pos({ sl: 98, beMove: 50 })], [], [], 0, 2);
    expect(r.closedTrades).toHaveLength(0);
    expect(r.positions[0].sl).toBe(100);
  });

  it('SELL: 安値がSL幅の50%に届いたらSLが建値へ移る', () => {
    const cs = [bar(0, 100, 100, 100, 100), bar(60, 100, 100.5, 98.8, 99)];
    const r = processOrderRange(cs, 0, 1, [pos({ side: 'SELL', sl: 102, beMove: 50 })], [], [], 0, 2);
    expect(r.positions[0].sl).toBe(100);
    expect(r.positions[0].slOrig).toBe(102);
  });

  it('beMoveが無ければ移さない／SLが建値の利益側（不正）なら移さない', () => {
    const cs = [bar(0, 100, 100, 100, 100), bar(60, 100, 105, 99.9, 104)];
    expect(processOrderRange(cs, 0, 1, [pos({ sl: 98 })], [], [], 0, 2).positions[0].sl).toBe(98);
    const cs2 = [bar(0, 100, 100, 100, 100), bar(60, 103, 105, 102.5, 104)];
    expect(processOrderRange(cs2, 0, 1, [pos({ sl: 102, beMove: 50 })], [], [], 0, 2).positions[0].slOrig).toBeUndefined();
  });

  it('指値が約定したポジションへbeMoveを引き継ぐ', () => {
    const order: PendingOrder = { id: 1, side: 'BUY', type: 'limit', price: 100, lots: 1000, sl: 98, beMove: 50 };
    const cs = [bar(0, 100, 100, 100, 100), bar(60, 100, 100.5, 99.5, 100)];
    expect(processOrderRange(cs, 0, 1, [], [order], [], 0, 2).positions[0].beMove).toBe(50);
  });
});

// 約定した足では、高値・安値が約定の前後どちらで付いたか分からない。終値が水準を越えている時
// （約定後に必ず通ったと言える時）だけ、TP・SLに触れたとみなす
describe('processOrderRange: 約定した足のTP/SL', () => {
  const limitBuy = (over: Partial<PendingOrder>): PendingOrder => ({ id: 1, side: 'BUY', type: 'limit', price: 99, lots: 1000, ...over });
  const stopBuy = (over: Partial<PendingOrder>): PendingOrder => ({ id: 1, side: 'BUY', type: 'stop', price: 105.8, lots: 1000, ...over });

  it('約定した足の高値がTPを超えていても、終値がTP未満なら決済しない', () => {
    const cs = [bar(0, 102, 102, 102, 102), bar(60, 102, 102.5, 98.8, 99.5)];
    const r = processOrderRange(cs, 0, 1, [], [limitBuy({ tp: 101 })], [], 0, 7);
    expect(r.closedTrades).toHaveLength(0);
    expect(r.positions).toHaveLength(1);
  });

  it('約定した足の安値がSLを下回っていても（約定前に付いた可能性）、終値がSLより上なら決済しない', () => {
    // 逆指値BUY 105.8、SL 105.65: 安値105.64は約定前に付いた（終値は105.88）
    const cs = [bar(0, 105.7, 105.7, 105.7, 105.7), bar(60, 105.72, 105.96, 105.64, 105.88)];
    const r = processOrderRange(cs, 0, 1, [], [stopBuy({ sl: 105.65 })], [], 0, 7);
    expect(r.closedTrades).toHaveLength(0);
    expect(r.positions).toHaveLength(1);
  });

  it('約定した足でも、終値がSLを割っていればSL決済する（約定後に必ず通った）', () => {
    const cs = [bar(0, 102, 102, 102, 102), bar(60, 102, 102.5, 97.5, 97.8)];
    const r = processOrderRange(cs, 0, 1, [], [limitBuy({ tp: 101, sl: 98 })], [], 0, 7);
    expect(r.closedTrades[0].closePrice).toBe(98);
  });

  it('約定した足でも、終値がTPを超えていればTP決済する', () => {
    const cs = [bar(0, 98, 98, 98, 98), bar(60, 98, 101.5, 97.5, 101.2)];
    const r = processOrderRange(cs, 0, 1, [], [stopBuy({ price: 99, tp: 101 })], [], 0, 7);
    expect(r.closedTrades[0].closePrice).toBe(101);
  });

  it('次の足からは高値・安値で判定する', () => {
    const cs = [bar(0, 102, 102, 102, 102), bar(60, 102, 102.5, 98.8, 99.5), bar(120, 99.5, 101.5, 99.4, 100.5)];
    const r = processOrderRange(cs, 0, 2, [], [limitBuy({ tp: 101 })], [], 0, 7);
    expect(r.closedTrades[0].closePrice).toBe(101);
    expect(r.closedTrades[0].closeTime).toBe(120);
  });

  it('約定した足では2σタッチTPも、終値が水準を越えた時だけ', () => {
    const cs = [bar(0, 102, 102, 102, 102), bar(60, 102, 102.5, 98.8, 99.5)];
    const none = processOrderRange(cs, 0, 1, [], [limitBuy({ bbTpTf: 3600 })], [], 0, 7, () => ({ price: 101, barTime: 0 }));
    expect(none.closedTrades).toHaveLength(0);
    const cs2 = [bar(0, 98, 98, 98, 98), bar(60, 98, 101.5, 97.5, 101.2)];
    const hit = processOrderRange(cs2, 0, 1, [], [limitBuy({ price: 99, bbTpTf: 3600 })], [], 0, 7, () => ({ price: 101, barTime: 0 }));
    expect(hit.closedTrades[0].closePrice).toBe(101);
  });

  it('既に持っている建玉は、同じ足でTP決済できる', () => {
    const cs = [bar(0, 100, 100, 100, 100), bar(60, 100, 103, 99.5, 102)];
    const r = processOrderRange(cs, 0, 1, [pos({ tp: 102 })], [], [], 0, 2);
    expect(r.closedTrades[0].closePrice).toBe(102);
  });
});
