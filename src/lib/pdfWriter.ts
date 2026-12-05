import { tr } from './i18n';
/**
 * Minimal PDF writer (no library needed): every page is one JPEG picture.
 * The pictures are drawn by the browser itself (see pdf.ts), so Tamil text is always shaped correctly.
 * Pure functions only – no imports – so it can also be tested outside the browser.
 */
export interface PdfPage {
  jpeg: Uint8Array;
  /** picture size in pixels */
  wPx: number;
  hPx: number;
  /** page size in PDF points (1/72 inch) */
  wPt: number;
  hPt: number;
}

export function buildPdf(pages: PdfPage[]): Uint8Array {
  if (pages.length === 0) throw new Error(tr('PDF-ல் பக்கம் இல்லை.', 'The PDF has no pages.'));
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let len = 0;
  const push = (d: Uint8Array | string) => { const b = typeof d === 'string' ? enc.encode(d) : d; chunks.push(b); len += b.length; };
  const begin = (n: number) => { offsets[n] = len; push(`${n} 0 obj\n`); };
  const f2 = (n: number) => n.toFixed(2);

  push('%PDF-1.4\n');
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // binary marker so tools treat the file as binary

  // 1 = catalog, 2 = page tree, then 3 objects per page (page, content, picture)
  begin(1); push('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  begin(2);
  push(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>\nendobj\n`);

  pages.forEach((p, i) => {
    const pg = 3 + i * 3, ct = pg + 1, im = pg + 2;
    begin(pg);
    push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f2(p.wPt)} ${f2(p.hPt)}] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${ct} 0 R >>\nendobj\n`);
    const draw = `q ${f2(p.wPt)} 0 0 ${f2(p.hPt)} 0 0 cm /Im0 Do Q`;
    begin(ct);
    push(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream\nendobj\n`);
    begin(im);
    push(`<< /Type /XObject /Subtype /Image /Width ${p.wPx} /Height ${p.hPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
    push(p.jpeg);
    push('\nendstream\nendobj\n');
  });

  const total = 3 + pages.length * 3;
  const xref = len;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let n = 1; n < total; n++) push(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(len);
  let at = 0;
  chunks.forEach(c => { out.set(c, at); at += c.length; });
  return out;
}
