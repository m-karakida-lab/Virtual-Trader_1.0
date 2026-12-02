import { useEffect } from 'react';
import { useTraderStore } from '../store/useTraderStore';
import { captureChartAreaCanvas, encodeCanvasFitted } from './screenshot';

// 決済の何足後（メイン足）の画面を「その後」として撮るか
export const FOLLOW_BARS = 20;

const nextFrames = () => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));

// time以下で最大の足のindex（無ければ-1）
function indexAtOrBefore(candles: { time: number }[], time: number): number {
  let lo = 0, hi = candles.length - 1, idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time <= time) { idx = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return idx;
}

// 決済した取引（自動・手動）について、決済からFOLLOW_BARS足進んだ時点のチャート領域を撮り、
// followImageとして付ける。同時に対象になった取引は画像1枚を共有する。
// 待ちはメモリ上だけ（再読込・リセットで消える）。飛び越した時は到達した時点の画面で撮る
export function useExitCapture(): void {
  useEffect(() => {
    let running = false;
    const followPending: { id: number; closeTime: number }[] = [];

    const checkFollow = () => {
      const { candles, cursor, closedTrades } = useTraderStore.getState();
      const due: number[] = [];
      for (let i = followPending.length - 1; i >= 0; i--) {
        const p = followPending[i];
        const t = closedTrades.find(x => x.id === p.id && x.closeTime === p.closeTime);
        if (!t || t.followImage) { followPending.splice(i, 1); continue; }
        const base = indexAtOrBefore(candles, p.closeTime);
        if (base >= 0 && cursor >= base + FOLLOW_BARS) { due.push(p.id); followPending.splice(i, 1); }
      }
      return due;
    };

    const drain = async () => {
      if (running) return;
      running = true;
      try {
        for (;;) {
          const s = useTraderStore.getState();
          const closedIds = s.closedIdQueue.length > 0 ? s.consumeClosedIdQueue() : [];
          for (const id of closedIds) {
            const t = s.closedTrades.find(x => x.id === id);
            if (t) followPending.push({ id, closeTime: t.closeTime });
          }
          const followIds = checkFollow();
          if (followIds.length === 0) break;
          // 足・マーカーがチャートへ描画されるのを待つ
          await nextFrames();
          const canvas = await captureChartAreaCanvas();
          const img = canvas ? await encodeCanvasFitted(canvas) : null;
          if (img) useTraderStore.getState().attachFollowImage(followIds, img);
        }
      } finally { running = false; }
    };

    return useTraderStore.subscribe((s, prev) => {
      if (s.closedIdQueue.length > 0 && s.closedIdQueue !== prev.closedIdQueue) void drain();
      else if (followPending.length > 0 && s.cursor !== prev.cursor) void drain();
    });
  }, []);
}
