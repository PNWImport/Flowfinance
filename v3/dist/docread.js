/**
 * Reads PDF statements and statement images on the device. pdf.js extracts the text layer; pages with
 * no text (scans) and images go through the bundled Tesseract OCR engine. Both engines are loaded from
 * ../vendor/ only when needed, never from a CDN, and nothing leaves the browser.
 */
const vendor = (path) => new URL(`../vendor/${path}`, import.meta.url).href;
const MAX_PAGES = 30, MAX_OCR_PAGES = 10;
/** A page with fewer words than this is treated as a scan. */
const MIN_TEXT_TOKENS = 8;
let pdfjs, ocrWorker;
async function loadPdfjs() {
    if (!pdfjs) {
        pdfjs = await import(vendor('pdfjs/pdf.min.mjs'));
        pdfjs.GlobalWorkerOptions.workerSrc = vendor('pdfjs/pdf.worker.min.mjs');
    }
    return pdfjs;
}
/** Rejects after `ms`; OCR failures inside the engine's worker (such as a blocked WebAssembly compile) otherwise never settle. */
function within(promise, ms, message) {
    let timer;
    return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
}
const START_LIMIT = 60_000, PAGE_LIMIT = 180_000;
async function ocr() {
    if (!ocrWorker) {
        // The ESM build exposes the library as its default export.
        const { createWorker } = (await import(vendor('tesseract/tesseract.esm.min.js'))).default;
        // LSTM engine only (oem 1); every path is local, so the worker cannot reach a CDN.
        ocrWorker = await within(createWorker('eng', 1, {
            workerPath: vendor('tesseract/worker.min.js'),
            corePath: vendor('tesseract/tesseract-core-simd-lstm.wasm.js'),
            langPath: vendor('tesseract'),
            workerBlobURL: false,
            cacheMethod: 'none',
            gzip: true,
        }), START_LIMIT, 'Text recognition could not start in this browser. If you host FlowFinance yourself, serve /vendor/tesseract/ with the policy in v3/_headers (it needs \'wasm-unsafe-eval\').').catch(e => {
            void releaseOcr();
            throw e;
        });
    }
    return ocrWorker;
}
/** Releases the OCR engine (about 30 MB of memory) when the import screen no longer needs it. */
export async function releaseOcr() {
    const w = ocrWorker;
    ocrWorker = undefined;
    if (w)
        await w.terminate();
}
/** Tesseract result → parser lines with word positions and confidences. */
function ocrLines(data) {
    const lines = [];
    for (const block of data.blocks ?? [])
        for (const para of block.paragraphs ?? [])
            for (const line of para.lines ?? []) {
                const tokens = (line.words ?? []).map(w => ({ t: w.text, x0: w.bbox.x0, x1: w.bbox.x1, conf: w.confidence }));
                if (tokens.length)
                    lines.push({ y: (line.bbox.y0 + line.bbox.y1) / 2, tokens });
            }
    return lines;
}
async function recognize(image) {
    const worker = await ocr();
    let data;
    try {
        ({ data } = await within(worker.recognize(image, {}, { blocks: true, text: false }), PAGE_LIMIT, 'Text recognition took too long on this page. Try a sharper scan, or your bank\'s CSV or OFX download.'));
    }
    catch (e) {
        await releaseOcr();
        throw e;
    }
    return { lines: ocrLines(data) };
}
/**
 * PDF bytes → { pages, method } where method is 'text', 'ocr' or 'mixed'. `progress(message)` reports
 * each step. Encrypted PDFs, and more than 30 pages or 10 scanned pages, are refused.
 */
export async function readPDF(bytes, progress = () => { }) {
    const lib = await loadPdfjs();
    progress('Opening PDF…');
    const task = lib.getDocument({ data: bytes.slice(), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
    let doc;
    try {
        doc = await task.promise;
    }
    catch (e) {
        void task.destroy();
        if (e?.name === 'PasswordException')
            throw new Error('This PDF is password-protected. Download an unprotected copy from your bank.');
        throw new Error('This file could not be read as a PDF.');
    }
    try {
        if (doc.numPages > MAX_PAGES)
            throw new Error(`This PDF has ${doc.numPages} pages; statements of up to ${MAX_PAGES} pages are supported.`);
        const pages = [];
        let scanned = 0, texty = 0;
        for (let n = 1; n <= doc.numPages; n++) {
            progress(`Reading page ${n} of ${doc.numPages}…`);
            const page = await doc.getPage(n);
            const view = page.getViewport({ scale: 1 });
            const content = await page.getTextContent();
            const items = content.items.filter(i => typeof i.str === 'string').map(i => ({ str: i.str, x: i.transform[4], y: view.height - i.transform[5], w: i.width, h: Math.hypot(i.transform[2], i.transform[3]) || i.height }));
            const words = items.reduce((n, i) => n + (i.str.match(/\S+/g)?.length ?? 0), 0);
            if (words >= MIN_TEXT_TOKENS) {
                pages.push({ items });
                texty++;
                page.cleanup();
                continue;
            }
            if (++scanned > MAX_OCR_PAGES)
                throw new Error(`More than ${MAX_OCR_PAGES} scanned pages; split the statement or use your bank's CSV or OFX download.`);
            progress(`Page ${n} of ${doc.numPages} is a scan: recognising text (this can take a minute)…`);
            // Render at about 300 dpi for OCR.
            const viewport = page.getViewport({ scale: 300 / 72 });
            const canvas = document.createElement('canvas');
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
            page.cleanup();
            pages.push(await recognize(canvas));
            canvas.width = canvas.height = 0;
        }
        return { pages, method: scanned && texty ? 'mixed' : scanned ? 'ocr' : 'text' };
    }
    finally {
        await task.destroy();
    }
}
/** PNG/JPEG/WebP screenshot or photo → { pages: [page], method: 'ocr' }. */
export async function readImage(file, progress = () => { }) {
    progress('Recognising text in the image (this can take a minute)…');
    const bitmap = await createImageBitmap(file);
    try {
        // Small screenshots OCR poorly; scale them up so text is at least ~30 px tall.
        const scale = bitmap.width < 1600 ? Math.min(3, 1600 / bitmap.width) : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        return { pages: [await recognize(canvas)], method: 'ocr' };
    }
    finally {
        bitmap.close();
    }
}
export const isPDF = (name, bytes) => /\.pdf$/i.test(name) || (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46);
export const isImage = (name, type = '') => /^image\/(png|jpeg|webp)$/.test(type) || /\.(png|jpe?g|webp)$/i.test(name);
