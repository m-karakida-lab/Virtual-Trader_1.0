import { describe, expect, it } from 'vitest';
import { bbLevelAt, buildBbLevels } from './bbLevels';
import type { Candle } from '../types';

const flat = (n: number, price = 100): Candle[] =>
  Array.from({ length: n }, (_, i) => ({ time: i * 3600, open: price, high: price, low: price, close: price }));

describe('buildBbLevels / bbLevelAt', () => {
  it('20本未満は算出できずundefined', () => {
    const lv = buildBbLevels(flat(19));
    expect(bbLevelAt(lv, 'BUY', 18 * 3600)).toBeUndefined();
  });

  it('時刻tを含む足は未確定なので、直前に確定した足の値を返す', () => {
    // 終値が一定なら σ=0 で ±2σ = 100。20本目（index19）が最初の算出足
    const lv = buildBbLevels(flat(25));
    expect(bbLevelAt(lv, 'BUY', 19 * 3600)).toBeUndefined(); // index19を含む＝直前確定はindex18（未算出）
    expect(bbLevelAt(lv, 'BUY', 20 * 3600)?.price).toBeCloseTo(100); // 直前確定はindex19
    expect(bbLevelAt(lv, 'BUY', 20 * 3600)?.barTime).toBe(19 * 3600);
  });

  it('BUYは＋2σ、SELLは−2σ', () => {
    const cs = flat(30);
    cs[28] = { time: 28 * 3600, open: 100, high: 110, low: 100, close: 110 };
    const lv = buildBbLevels(cs);
    const up = bbLevelAt(lv, 'BUY', 29 * 3600)!.price;
    const dn = bbLevelAt(lv, 'SELL', 29 * 3600)!.price;
    expect((up + dn) / 2).toBeCloseTo(100.5); // 直近20本の平均を中心に対称
    expect(up).toBeGreaterThan(100);
    expect(dn).toBeLessThan(100);
  });

  it('範囲より前の時刻はundefined', () => {
    const lv = buildBbLevels(flat(25));
    expect(bbLevelAt(lv, 'BUY', -1)).toBeUndefined();
  });
});
