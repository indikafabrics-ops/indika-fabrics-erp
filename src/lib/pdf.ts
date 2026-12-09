import { buildPdf, type PdfPage } from './pdfWriter';
import { fmtDate, todayStr } from './helpers';
import { withDmy, openWhatsApp, type ShareDoc } from './share';
import { askWhatsAppNumber } from './waPhone';
import { tr } from './i18n';

/**
 * Real PDF files for every report / order / slip.
 * The page is drawn on a <canvas> (the browser shapes Tamil text correctly), saved as JPEG and wrapped into a PDF.
 * Long tables continue on the next page with the heading row repeated and "பக்கம் 1 / 3" at the bottom.
 */
const FONT = "'Noto Sans Tamil','Nirmala UI','Latha','Segoe UI',Arial,sans-serif";
const DPI = 150, PT_PER_PX = 72 / DPI;
const A4_W = Math.round(8.27 * DPI), A4_H = Math.round(11.69 * DPI); // 1240 x 1754
const MX = 50, MT = 50, MB = 70;
const FS = 21, LH = 29, PAD = 9, VPAD = 6;

const graphemeSeg: any = typeof Intl !== 'undefined' && (Intl as any).Segmenter ? new (Intl as any).Segmenter(undefined, { granularity: 'grapheme' }) : null;
const graphemes = (s: string): string[] => (graphemeSeg ? Array.from(graphemeSeg.segment(s), (x: any) => x.segment as string) : Array.from(s));

type Ctx = CanvasRenderingContext2D;

/** wraps text into lines no wider than maxW (long words are cut between letters, never inside a Tamil letter) */
function wrap(ctx: Ctx, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of String(text ?? '').split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const cand = line ? line + ' ' + word : word;
      if (ctx.measureText(cand).width <= maxW) { line = cand; continue; }
      if (line) { out.push(line); line = ''; }
      if (ctx.measureText(word).width <= maxW) { line = word; continue; }
      let part = '';
      for (const g of graphemes(word)) {
        if (part && ctx.measureText(part + g).width > maxW) { out.push(part); part = g; } else part += g;
      }
      line = part;
    }
    out.push(line);
  }
  return out.length ? out : [''];
}

const cellText = (c: unknown): string => (c === null || c === undefined ? '' : String(c));

export async function docToPdfBytes(rawDoc: ShareDoc): Promise<Uint8Array> {
  const doc = withDmy(rawDoc);
  const measure = document.createElement('canvas').getContext('2d') as Ctx;
  const normal = `${FS}px ${FONT}`, bold = `bold ${FS}px ${FONT}`;

  const nCols = Math.max(doc.headers.length, ...doc.rows.map(r => r.length), 1);
  const heads = Array.from({ length: nCols }, (_, i) => doc.headers[i] ?? '');
  const hasHead = doc.headers.length > 0;

  // natural width of every column (widest single line) and the narrowest it may be squeezed to (longest word)
  const natural: number[] = [], narrow: number[] = [];
  for (let c = 0; c < nCols; c++) {
    let nat = 0, nar = 0;
    const eat = (t: string, font: string) => {
      measure.font = font;
      nat = Math.max(nat, measure.measureText(t).width);
      t.split(/\s+/).forEach(w => { nar = Math.max(nar, Math.min(measure.measureText(w).width, 190)); });
    };
    if (hasHead) eat(heads[c], bold);
    doc.rows.forEach(r => eat(cellText(r[c]), normal));
    natural.push(nat + 2 * PAD);
    narrow.push(Math.max(46, nar + 2 * PAD));
  }
  const sumNat = natural.reduce((a, b) => a + b, 0);
  const landscape = nCols > 7 || sumNat > (A4_W - 2 * MX) * 1.5;
  const W = landscape ? A4_H : A4_W, H = landscape ? A4_W : A4_H;
  const tableW = W - 2 * MX;

  // final column widths: fit the page; extra room is shared in proportion to what each column needs
  let widths: number[];
  if (sumNat <= tableW) {
    widths = natural.map(n => n + (tableW - sumNat) * (n / sumNat));
  } else {
    const sumMin = narrow.reduce((a, b) => a + b, 0);
    if (sumMin >= tableW) widths = narrow.map(n => n * (tableW / sumMin));
    else {
      const extra = tableW - sumMin, want = natural.map((n, i) => Math.max(0, n - narrow[i])), sumWant = want.reduce((a, b) => a + b, 0) || 1;
      widths = narrow.map((n, i) => n + extra * (want[i] / sumWant));
    }
  }
  const rightAlign = Array.from({ length: nCols }, (_, c) => doc.rows.length > 0 && doc.rows.every(r => r[c] === undefined || r[c] === '' || typeof r[c] === 'number'));

  const limit = H - MB;
  const wPt = W * PT_PER_PX, hPt = H * PT_PER_PX;

  /** one full layout pass. draw=false only counts pages; draw=true paints and returns the JPEG pages */
  const run = async (draw: boolean, total: number): Promise<{ count: number; pages: PdfPage[] }> => {
    const pages: PdfPage[] = [];
    let pageNo = 0, y = MT, cv: HTMLCanvasElement | null = null, c: Ctx = measure;

    let curFont = normal;
    const font = (f: string) => { curFont = f; measure.font = f; if (draw) c.font = f; };
    const txt = (s: string, x: number, yy: number, color: string, align: CanvasTextAlign = 'left') => {
      if (!draw) return; c.fillStyle = color; c.textAlign = align; c.fillText(s, x, yy);
    };
    const rect = (x: number, yy: number, w: number, h: number, fill: string) => { if (draw) { c.fillStyle = fill; c.fillRect(x, yy, w, h); } };
    const hline = (x1: number, x2: number, yy: number, color: string) => { if (draw) { c.strokeStyle = color; c.lineWidth = 1; c.beginPath(); c.moveTo(x1, yy); c.lineTo(x2, yy); c.stroke(); } };

    const startPage = () => {
      pageNo++; y = MT;
      if (draw) {
        cv = document.createElement('canvas'); cv.width = W; cv.height = H;
        c = cv.getContext('2d') as Ctx; c.fillStyle = '#ffffff'; c.fillRect(0, 0, W, H); c.textBaseline = 'top'; c.font = curFont;
      }
    };
    const endPage = async () => {
      if (!draw || !cv) return;
      c.font = `${FS - 4}px ${FONT}`; c.fillStyle = '#64748b'; c.textAlign = 'right';
      c.fillText(tr(`பக்கம் ${pageNo} / ${total}`, `Page ${pageNo} / ${total}`), W - MX, H - MB + 22);
      c.textAlign = 'left';
      const blob: Blob | null = await new Promise(res => cv!.toBlob(res, 'image/jpeg', 0.92));
      if (!blob) throw new Error(tr('PDF பக்கத்தை உருவாக்க முடியவில்லை.', 'Could not create the PDF page.'));
      pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), wPx: W, hPx: H, wPt, hPt });
      cv.width = 0; cv.height = 0; cv = null; c = measure;
    };
    let inTable = false;
    const ensure = async (h: number) => {
      if (y + h <= limit) return;
      await endPage(); startPage();
      if (inTable && hasHead) await headRow();
    };
    const block = async (text: string, f: string, color: string, lh = LH, x = MX, w = tableW, gap = 0) => {
      font(f);
      for (const line of wrap(measure, text, w)) { await ensure(lh); txt(line, x, y, color); y += lh; }
      y += gap;
    };

    const rowHeight = (cells: string[], f: string): { lines: string[][]; h: number } => {
      font(f);
      const lines = cells.map((t, i) => wrap(measure, t, widths[i] - 2 * PAD));
      return { lines, h: Math.max(...lines.map(l => l.length)) * LH + 2 * VPAD };
    };
    const paintRow = (lines: string[][], h: number, fill: string | null, color: string, f: string) => {
      if (draw) {
        if (fill) rect(MX, y, tableW, h, fill);
        c.font = f; let x = MX;
        lines.forEach((ls, i) => {
          ls.forEach((ln, k) => {
            const right = rightAlign[i] && f === normal;
            txt(ln, right ? x + widths[i] - PAD : x + PAD, y + VPAD + k * LH, color, right ? 'right' : 'left');
          });
          x += widths[i];
        });
        c.strokeStyle = '#94a3b8'; c.lineWidth = 1; c.strokeRect(MX, y, tableW, h);
        x = MX; widths.slice(0, -1).forEach(w => { x += w; c.beginPath(); c.moveTo(x, y); c.lineTo(x, y + h); c.stroke(); });
      }
      y += h;
    };
    const headRow = async () => {
      const { lines, h } = rowHeight(heads, bold);
      await ensure(h);
      paintRow(lines, h, '#0f172a', '#ffffff', bold);
    };

    startPage();

    // ---- top block: company lines, title, date
    const head = doc.header || [];
    if (head.length) {
      await block(head[0], `bold ${FS + 5}px ${FONT}`, '#0f172a', LH + 6);
      for (const h of head.slice(1)) await block(h, `${FS - 2}px ${FONT}`, '#334155', LH - 3);
      hline(MX, MX + tableW, y + 2, '#94a3b8'); y += 12;
    }
    await block((head.length ? '' : 'Pommys Garment — ') + doc.title, `bold ${FS + 11}px ${FONT}`, '#0f172a', LH + 14);
    await block(tr(`${doc.subtitle ? doc.subtitle + '  •  ' : ''}தேதி: ${fmtDate(todayStr())}`, `${doc.subtitle ? doc.subtitle + '  •  ' : ''}Date: ${fmtDate(todayStr())}`), `${FS - 2}px ${FONT}`, '#475569', LH, MX, tableW, 6);
    if (doc.summary) await block(doc.summary, normal, '#0f172a', LH, MX, tableW, 6);

    // ---- table
    inTable = true;
    if (hasHead) await headRow();
    let zebra = false;
    const bset = new Set(doc.boldRows || []);
    for (const [ri, r] of doc.rows.entries()) {
      const isB = bset.has(ri);
      const { lines, h } = rowHeight(Array.from({ length: nCols }, (_, i) => cellText(r[i])), isB ? bold : normal);
      await ensure(h);
      paintRow(lines, h, isB ? '#e2e8f0' : zebra ? '#f1f5f9' : null, '#0f172a', isB ? bold : normal);
      zebra = !zebra;
    }
    inTable = false;

    // ---- totals, terms, signatures
    y += 10;
    for (const f of doc.footer || []) await block(f, `bold ${FS}px ${FONT}`, '#0f172a', LH, MX, tableW, 2);
    if (doc.terms && doc.terms.length) {
      y += 8;
      await block('Terms & conditions', `bold ${FS - 3}px ${FONT}`, '#334155', LH - 4);
      for (let i = 0; i < doc.terms.length; i++) await block(`${i + 1}. ${doc.terms[i]}`, `${FS - 3}px ${FONT}`, '#334155', LH - 4, MX + 8, tableW - 8);
    }
    if (doc.signatures && doc.signatures.length) {
      await ensure(110); y += 70;
      const n = doc.signatures.length, w = tableW / n;
      font(`${FS - 2}px ${FONT}`);
      doc.signatures.forEach((s, i) => {
        const x0 = MX + i * w + 8;
        hline(x0, x0 + w - 24, y, '#64748b');
        txt(s, x0 + (w - 24) / 2, y + 6, '#334155', 'center');
      });
      y += LH + 6;
    }
    await endPage();
    return { count: pageNo, pages };
  };

  const { count } = await run(false, 0);
  const { pages } = await run(true, count);
  return buildPdf(pages);
}

const slug = (t: string) => t.replace(/[^\w஀-௿]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'report';

export async function docToPdfFile(doc: ShareDoc): Promise<File> {
  const bytes = await docToPdfBytes(doc);
  return new File([bytes as BlobPart], `pommys-${slug(doc.title)}-${fmtDate(todayStr())}.pdf`, { type: 'application/pdf' });
}

function saveFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = file.name;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** 📄 PDF button: makes a real PDF file and saves it */
export async function downloadPdf(doc: ShareDoc): Promise<void> {
  saveFile(await docToPdfFile(doc));
}

const isPhone = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/i.test(navigator.userAgent));

/**
 * 📲 WhatsApp button: the PDF itself is sent.
 *  - phone: the share sheet opens with the PDF attached (choose WhatsApp and the contact)
 *  - computer: WhatsApp cannot take a file from a web link, so the PDF is saved and WhatsApp opens; attach it with 📎
 */
export async function sharePdfWhatsApp(rawDoc: ShareDoc, phone?: string): Promise<'shared' | 'saved' | 'cancelled'> {
  const doc = withDmy(rawDoc);
  const file = await docToPdfFile(doc);
  const nav: any = navigator;
  if (isPhone() && nav.share && nav.canShare && nav.canShare({ files: [file] })) {
    try { await nav.share({ files: [file], title: doc.title, text: doc.title }); return 'shared'; }
    catch (e: any) { if (e?.name === 'AbortError') return 'cancelled'; /* otherwise fall back to saving the file */ }
  }
  const chosen = await askWhatsAppNumber(phone, doc.title);
  if (chosen === null) return 'cancelled';
  saveFile(file);
  await openWhatsApp(tr(`${doc.title}
(PDF இணைக்கப்பட்டுள்ளது)`, `${doc.title}
(PDF attached)`), chosen, false);
  return 'saved';
}
