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
