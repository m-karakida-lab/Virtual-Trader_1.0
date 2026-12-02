// JPEG画像を1ページ1枚で並べるだけの最小PDFを組み立てる（依存ライブラリ無し）。
// 日本語の文字はフォント埋め込みが要るため、呼び出し側でページ全体を画像に描いて渡す
export type PdfJpegPage = { jpeg: Uint8Array; width: number; height: number }; // width/height=画像のpx

const enc = new TextEncoder();

export function buildPdfFromJpegs(pages: PdfJpegPage[], pageWidthPt: number, pageHeightPt: number): Uint8Array {
  const chunks: Uint8Array[] = [];
  const offsets: number[] = []; // 1始まりのオブジェクト番号 → ファイル先頭からのバイト位置
  let pos = 0;
  const push = (b: Uint8Array | string) => {
    const u = typeof b === 'string' ? enc.encode(b) : b;
    chunks.push(u); pos += u.length;
  };
  const obj = (n: number, body: string | (() => void)) => {
    offsets[n] = pos;
    push(`${n} 0 obj\n`);
    if (typeof body === 'string') push(body); else body();
    push('\nendobj\n');
  };

  // オブジェクト番号: 1=Catalog, 2=Pages, ページiは 3+3i(Page)・4+3i(Content)・5+3i(Image)
  push('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + 3 * i} 0 R`).join(' ')}] >>`);
  pages.forEach((p, i) => {
    const page = 3 + 3 * i, content = 4 + 3 * i, image = 5 + 3 * i;
    obj(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidthPt} ${pageHeightPt}] /Resources << /XObject << /Im0 ${image} 0 R >> >> /Contents ${content} 0 R >>`);
    const stream = `q ${pageWidthPt} 0 0 ${pageHeightPt} 0 0 cm /Im0 Do Q`;
    obj(content, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    obj(image, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
      push(p.jpeg);
      push('\nendstream');
    });
  });

  const total = 3 + 3 * pages.length;
  const xrefPos = pos;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let n = 1; n < total; n++) push(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

  const out = new Uint8Array(pos);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
