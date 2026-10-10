import { describe, expect, it } from 'vitest';
import { buildVtdBlob, buildVtdBundle, splitVtdBundle, type VtdDrawings } from './vtd';

const empty = (over: Partial<VtdDrawings> = {}): VtdDrawings => ({
  lines: [], vlines: [], rects: [], trendLines: [], channels: [], arrows: [], brushes: [], texts: [], closedTrades: [], ...over,
});
const CSV = '2016.01.04,00:00,1,2,0.5,1.5,10\n2016.01.04,00:01,1.5,2,1,1.2,5\n';

describe('vtdバンドル', () => {
  it('書き出して読み戻すと、CSVも描画データも同じ', () => {
    const drawings = empty({
      lines: [{ id: 3, price: 110.5, color: '#fff', dash: 'solid', width: 1 }],
      closedTrades: [{ id: 1, side: 'BUY', openPrice: 100, closePrice: 101, openTime: 10, closeTime: 20, lots: 1000, pnl: 1000, memo: 'メモ', rrImage: 'data:image/webp;base64,AAA' }],
      cursorTime: 1451865600,
    });
    const r = splitVtdBundle(buildVtdBundle(CSV, drawings));
    expect(r.csvText).toBe(CSV);
    expect(r.drawings).toEqual(drawings);
  });

  it('マーカーの無い素のCSVはそのまま返り、描画はnull', () => {
    const r = splitVtdBundle(CSV);
    expect(r.csvText).toBe(CSV);
    expect(r.drawings).toBeNull();
  });

  it('古い形式（後から増えたフィールドが無い）は空配列・undefinedで補う', () => {
    const old = CSV + '\n===VT_DRAWINGS_V1===\n' + JSON.stringify({ lines: [], vlines: [], rects: [] });
    const r = splitVtdBundle(old);
    expect(r.drawings).not.toBeNull();
    expect(r.drawings?.trendLines).toEqual([]);
    expect(r.drawings?.channels).toEqual([]);
    expect(r.drawings?.closedTrades).toEqual([]);
    expect(r.drawings?.cursorTime).toBeUndefined();
  });

  it('末尾のJSONが壊れていてもCSV部分は活かす', () => {
    const broken = CSV + '\n===VT_DRAWINGS_V1===\n{"lines": [';
    const r = splitVtdBundle(broken);
    expect(r.csvText).toBe(CSV);
    expect(r.drawings).toBeNull();
  });
});

// 複数CSVの結合保存: 各ファイルの末尾の制御文字・改行を切り落として改行でつなぎ、再読込できること
describe('buildVtdBlob（複数CSVの結合）', () => {
  it('末尾の0x1A・改行の有無が違うファイルを、1行ずつの正しいCSVにつなぐ', async () => {
    const a = new Blob(['1,2\n3,4\n\x1a']);
    const b = new Blob(['5,6\n7,8']);
    const r = splitVtdBundle(await (await buildVtdBlob([a, b], empty())).text());
    expect(r.csvText).toBe('1,2\n3,4\n5,6\n7,8\n');
    expect(r.csvText).not.toContain('\x1a');
  });

  it('描画データも往復で同じ', async () => {
    const drawings = empty({ lines: [{ id: 1, price: 100, color: '#fff', dash: 'solid', width: 1 }], cursorTime: 123 });
    const r = splitVtdBundle(await (await buildVtdBlob([new Blob([CSV])], drawings)).text());
    expect(r.drawings).toEqual(drawings);
  });

  it('1ファイルなら、文字列版（buildVtdBundle）と同じ中身になる', async () => {
    const d = empty({ cursorTime: 5 });
    expect(await (await buildVtdBlob([new Blob([CSV])], d)).text()).toBe(buildVtdBundle(CSV, d));
  });

  it('CRLFのCSVはCRLFのままつなぐ（LFだけの境界を作らない）', async () => {
    const a = new Blob(['1,2\r\n3,4\r\n\x1a']);
    const b = new Blob(['5,6\r\n7,8']);
    const r = splitVtdBundle(await (await buildVtdBlob([a, b], empty())).text());
    expect(r.csvText).toBe('1,2\r\n3,4\r\n5,6\r\n7,8\r\n');
    expect(r.csvText.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('改行コードが違うファイルは、先頭のファイルに揃える', async () => {
    const lf = new Blob(['1,2\n3,4\n']);
    const crlf = new Blob(['5,6\r\n7,8\r\n']);
    const a = splitVtdBundle(await (await buildVtdBlob([lf, crlf], empty())).text());
    expect(a.csvText).toBe('1,2\n3,4\n5,6\n7,8\n');
    const b = splitVtdBundle(await (await buildVtdBlob([crlf, lf], empty())).text());
    expect(b.csvText).toBe('5,6\r\n7,8\r\n1,2\r\n3,4\r\n');
  });
});
