import type { Candle, Position, PendingOrder, ClosedTrade, Side, TimeframeSec } from '../types';

// 2σタッチTPの水準（価格と、その水準を出した足の開始時刻）を返す関数。算出できなければundefined
export type BbLevelFn = (tfSec: TimeframeSec, side: Side, time: number) => { price: number; barTime: number } | undefined;

// 通過したローソク足の範囲（fromIdx は除外、toIdx は含む）について
// 未約定注文の約定判定・オープン中ポジションの TP/SL 判定を行う。
// 高値・安値がレベルを跨いだら約定（始値ベースではなく範囲ベースで判定）。
export function processOrderRange(
  candles: Candle[],
  fromIdx: number,
  toIdx: number,
  positions: Position[],
  pendingOrders: PendingOrder[],
  closedTrades: ClosedTrade[],
  balance: number,
  nextId: number,
  bbLevel?: BbLevelFn,
): { positions: Position[]; pendingOrders: PendingOrder[]; closedTrades: ClosedTrade[]; balance: number; nextId: number; changed: boolean } {
  let changed = false;

  for (let i = fromIdx + 1; i <= toIdx; i++) {
    const c = candles[i];
    if (!c) break;

    // この足で約定した建玉。高値・安値が約定の前後どちらで付いたか4本値からは分からないので、
    // 終値が水準を越えている時だけ（約定後に必ず通ったと言える時だけ）TP・SLに触れたとみなす
    const filledNow = new Set<number>();
    if (pendingOrders.length > 0) {
      const stillPending: PendingOrder[] = [];
      for (const order of pendingOrders) {
        if (c.low <= order.price && order.price <= c.high) {
          positions = [...positions, {
            id: nextId, side: order.side, openPrice: order.price,
            lots: order.lots, openTime: c.time, tp: order.tp, sl: order.sl, bbTpTf: order.bbTpTf, beMove: order.beMove, rrImage: order.rrImage,
          }];
          filledNow.add(nextId);
          nextId += 1;
          changed = true;
        } else {
          stillPending.push(order);
        }
      }
      pendingOrders = stillPending;
    }

    if (positions.length > 0) {
      const stillOpen: Position[] = [];
      for (const pos of positions) {
        // SL を先に判定する（同一バーで TP/SL 両方ヒットした場合は不利な方を優先）
        let exitPrice: number | undefined;
        // 2σタッチTP: 利益側になる水準（BUYは建値より上、SELLは下）の時だけ有効
        let bandTp: number | undefined;
        let bandBarTime: number | undefined;
        const hi = filledNow.has(pos.id) ? c.close : c.high;
        const lo = filledNow.has(pos.id) ? c.close : c.low;
        if (pos.bbTpTf !== undefined && bbLevel) {
          const lv = bbLevel(pos.bbTpTf, pos.side, c.time);
          if (lv !== undefined && (pos.side === 'BUY' ? lv.price > pos.openPrice : lv.price < pos.openPrice)) { bandTp = lv.price; bandBarTime = lv.barTime; }
        }
        if (pos.side === 'BUY') {
          if (pos.sl !== undefined && lo <= pos.sl) exitPrice = pos.sl;
          else {
            const hits = [pos.tp, bandTp].filter((v): v is number => v !== undefined && hi >= v);
            if (hits.length > 0) exitPrice = Math.min(...hits); // 先に届くのは低い方
          }
        } else {
          if (pos.sl !== undefined && hi >= pos.sl) exitPrice = pos.sl;
          else {
            const hits = [pos.tp, bandTp].filter((v): v is number => v !== undefined && lo <= v);
            if (hits.length > 0) exitPrice = Math.max(...hits);
          }
        }
        const byBand = exitPrice !== undefined && exitPrice === bandTp && exitPrice !== pos.sl;
        if (exitPrice !== undefined) {
          const dir = pos.side === 'BUY' ? 1 : -1;
          const pnl = (exitPrice - pos.openPrice) * pos.lots * dir;
          balance += pnl;
          closedTrades = [...closedTrades, {
            id: pos.id, side: pos.side, openPrice: pos.openPrice, closePrice: exitPrice,
            openTime: pos.openTime, closeTime: c.time, lots: pos.lots, pnl,
            tp: pos.tp, sl: pos.slOrig ?? pos.sl, beMoved: pos.slOrig !== undefined ? true : undefined, bbTpTf: pos.bbTpTf, bbTpBarTime: byBand ? bandBarTime : undefined, rrImage: pos.rrImage,
          }];
          changed = true;
        } else {
          // 含み益がSL幅の beMove% に達したら、SLを建値へ移す（次の足から有効。同じ足内の前後関係は不明なため）
          if (pos.beMove && pos.slOrig === undefined && pos.sl !== undefined) {
            const frac = (typeof pos.beMove === 'number' ? pos.beMove : 50) / 100; // 旧保存データのtrueは50%
            const half = (pos.openPrice - pos.sl) * frac; // BUY: 正、SELL: 負
            const hit = pos.side === 'BUY'
              ? half > 0 && hi >= pos.openPrice + half
              : half < 0 && lo <= pos.openPrice + half;
            if (hit) {
              stillOpen.push({ ...pos, slOrig: pos.sl, sl: pos.openPrice });
              changed = true; // 呼び出し側はchangedの時だけpositionsを反映する
              continue;
            }
          }
          stillOpen.push(pos);
        }
      }
      positions = stillOpen;
    }
  }

  return { positions, pendingOrders, closedTrades, balance, nextId, changed };
}
