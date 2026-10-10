import { describe, expect, it } from 'vitest';
import { isTwoOrMoreAbove } from './types';

// 「描いた時間足の2つ上から非表示」の判定（TIMEFRAMESの並び: 5m,15m,1H,4H,1D,1W,MN）
describe('isTwoOrMoreAbove', () => {
  it('1Hで描いた図形: 4H（1つ上）は表示、1D・1W・MN（2つ以上上）は非表示', () => {
    const o = { drawnOnTimeframe: 3600 as const };
    expect(isTwoOrMoreAbove(o, 3600)).toBe(false);
    expect(isTwoOrMoreAbove(o, 14400)).toBe(false);
    expect(isTwoOrMoreAbove(o, 86400)).toBe(true);
    expect(isTwoOrMoreAbove(o, 604800)).toBe(true);
  });

  it('15mで描いた図形: 1H（1つ上）は表示、4H以上は非表示。下位足では常に表示', () => {
    const o = { drawnOnTimeframe: 900 as const };
    expect(isTwoOrMoreAbove(o, 3600)).toBe(false);
    expect(isTwoOrMoreAbove(o, 14400)).toBe(true);
    expect(isTwoOrMoreAbove(o, 300)).toBe(false);
  });

  it('描いた時間足が不明（旧データ）は対象外', () => {
    expect(isTwoOrMoreAbove({}, 2629746)).toBe(false);
  });
});
