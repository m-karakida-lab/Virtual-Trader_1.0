// 画面の同期スクロール: 操作した画面の中央の時刻を、他の画面へ配る（購読はパネルごと）
type Listener = (fromId: string, centerTime: number) => void;
const listeners = new Set<Listener>();

export function subscribeSyncScroll(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function publishSyncScroll(fromId: string, centerTime: number): void {
  listeners.forEach(fn => fn(fromId, centerTime));
}

// 価格軸の同期: 価格軸を手動で動かした画面の中央の価格を配る。受け取った画面は縦幅を保って中央を合わせる
type PriceListener = (fromId: string, centerPrice: number) => void;
const priceListeners = new Set<PriceListener>();

export function subscribeSyncPrice(fn: PriceListener): () => void {
  priceListeners.add(fn);
  return () => { priceListeners.delete(fn); };
}

export function publishSyncPrice(fromId: string, centerPrice: number): void {
  priceListeners.forEach(fn => fn(fromId, centerPrice));
}

// 同期で指定された価格範囲（チャートごと）。ローソク足シリーズのautoscaleInfoProviderが返し、
// 再生中・表示リセット時に解除して自動スケールへ戻す
export const fixedPriceRanges = new WeakMap<object, { min: number; max: number }>();
