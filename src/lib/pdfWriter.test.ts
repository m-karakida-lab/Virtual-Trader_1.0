import { describe, it, expect } from 'vitest';
import { buildPdfFromJpegs } from './pdfWriter';

const dec = (b: Uint8Array) => new TextDecoder('latin1').decode(b);
const jpeg = (n: number) => new Uint8Array([0xff, 0xd8, ...Array(n).fill(7), 0xff, 0xd9]);

describe('buildPdfFromJpegs', () => {
  it('ヘッダ・終端・ページ数が正しい', () => {
    const s = dec(buildPdfFromJpegs([{ jpeg: jpeg(5), width: 10, height: 6 }, { jpeg: jpeg(9), width: 10, height: 6 }], 842, 595));
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(s).toContain('/Count 2');
    expect(s.match(/\/Type \/Page /g)).toHaveLength(2);
  });

  it('xrefの各オフセットが対応するオブジェクトの先頭を指す', () => {
    const bytes = buildPdfFromJpegs([{ jpeg: jpeg(100), width: 4, height: 3 }, { jpeg: jpeg(3), width: 4, height: 3 }], 842, 595);
    const s = dec(bytes); // latin1なので文字位置=バイト位置
    const xref = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(xref, xref + 4)).toBe('xref');
    const lines = s.slice(xref).split('\n');
    const count = Number(lines[1].split(' ')[1]);
    expect(count).toBe(3 + 3 * 2);
    for (let n = 1; n < count; n++) {
      const off = Number(lines[2 + n].slice(0, 10));
      expect(s.slice(off, off + `${n} 0 obj`.length)).toBe(`${n} 0 obj`);
    }
  });

  it('画像のLengthとstream内のバイト数が一致する', () => {
    const j = jpeg(50);
    const s = dec(buildPdfFromJpegs([{ jpeg: j, width: 4, height: 3 }], 842, 595));
    expect(s).toContain(`/Length ${j.length} >>`);
    const start = s.indexOf('stream\n', s.indexOf('/DCTDecode')) + 7;
    expect(s.slice(start + j.length, start + j.length + 10)).toBe('\nendstream');
  });
});
