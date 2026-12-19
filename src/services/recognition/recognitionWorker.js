import { readRuledTimetable } from './ruledTimetable';
import { createWorker, OEM, PSM } from 'tesseract.js';
import { PDFiumLibrary } from '@hyzyla/pdfium';
import { unzipSync, Unzip, UnzipInflate } from 'fflate';
import { readWordBody } from '../../../functions/src/scheduleRecognition/word.js';
import { parseTimetable } from './parseTimetable.js';
import { readGridPage, buildPdfGrid, printedClassCount } from '../../../functions/src/scheduleRecognition/pdfGrid.js';
import { readPdfLayout, attachPdfLinks } from '../../../functions/src/scheduleRecognition/pdfLinks.js';
import contract from '../../../functions/src/scheduleRecognition/contract.cjs';

const { MAX_FILES, MAX_BYTES, RecognitionError } = contract;
const tooLarge = () => { throw new RecognitionError('size'); };
// The assistant needs only an idea of a file: the first pages and the start of the text.
const TEXT_PAGES = 3;
const TEXT_LIMIT = 16000;
const invalid = () => { throw new RecognitionError('invalid'); };

function readWordArchive(data) {
  const parts = new Map();
  let entries = 0;
  let total = 0;
  const archive = new Unzip(entry => {
    if (++entries > 256) tooLarge();
    const { name } = entry;
    if (/vbaProject|embeddings\/|activeX\//i.test(name) || parts.has(name)) invalid();
    const media = /^word\/media\/[^/]+$/i.test(name);
    if (!media && !['word/document.xml', 'word/_rels/document.xml.rels', '[Content_Types].xml'].includes(name)) return;
    const max = media ? MAX_BYTES : 2 * 1024 * 1024;
    let size = 0;
    const chunks = [];
    entry.ondata = (error, chunk, final) => {
      if (error) invalid();
      total += chunk.length;
      size += chunk.length;
      if (size > max || total > 32 * 1024 * 1024) tooLarge();
      chunks.push(chunk);
      if (final) {
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const part of chunks) {
          bytes.set(part, offset);
          offset += part.length;
        }
        parts.set(name, bytes);
      }
    };
    entry.start();
  });
  archive.register(UnzipInflate);
  for (let i = 0; i < data.length; i += 4096) archive.push(data.subarray(i, i + 4096), i + 4096 >= data.length);
  const { text, pictures } = readWordBody(parts);
  return { text, pictures: [...pictures].map(name => new Blob([parts.get(name)])) };
}

async function readPdf(data, wasmBinary, scan, preview, textOnly) {
  const pdfLinks = [];
  const library = await PDFiumLibrary.init({ wasmBinary });
  let document;
  const pages = [];
  const rows = [];
  let fullText = '';
  let pageCount = 0;
  try {
    document = await library.loadDocument(data);
    pageCount = document.getPageCount();
    if (pageCount > 10 && !textOnly) tooLarge();
    let number = 0;
    for (const page of document.pages()) {
      try {
        number++;
        if (textOnly && number > TEXT_PAGES) break;
        if (preview && number !== preview) continue;
        if (preview) {
          const canvas = await renderPage(page);
          const reader = new FileReaderSync();
          return { pages: document.getPageCount(), width: canvas.width, height: canvas.height, photo: true,
            type: 'image/png', uri: reader.readAsDataURL(await canvas.convertToBlob()) };
        }
        const text = page.getText();
        if (textOnly) {
          pages.push(text.trim() ? text.slice(0, TEXT_LIMIT) : await scan(await renderPage(page)));
          continue;
        }
        if (text.length > TEXT_LIMIT) tooLarge();
        const layout = readPdfLayout(page);
        fullText += text + '\n';
        pdfLinks.push(...layout.hints);
        rows.push(...(readGridPage(layout) || []));
        if (printedClassCount(fullText) && /(?:графік тижнів|week calendar)/i.test(text)) continue;
        if (/\d{1,2}[:.]\d{2}/.test(text) && /\p{L}{3}/u.test(text)) {
          pages.push(text);
          continue;
        }
        pages.push(await scan(await renderPage(page)));
      } finally {
        page.close();
      }
    }
  } finally {
    document?.destroy();
    library.destroy();
  }
  if (preview) invalid();
  if (textOnly) return { text: pages.join('\n'), pages: pageCount };
  const count = printedClassCount(fullText);
  return buildPdfGrid(rows, count, fullText) || attachPdfLinks(parseTimetable(pages), pdfLinks);
}

async function renderPage(page) {
  const { originalWidth, originalHeight } = page.getOriginalSize();
  const edge = Math.max(originalWidth, originalHeight);
  if (!(Math.min(originalWidth, originalHeight) > 0 && edge < 20000)) invalid();
  const picture = await page.render({ scale: Math.min(3, 2200 / edge), colorSpace: 'RGBA' });
  const canvas = new OffscreenCanvas(picture.width, picture.height);
  const pixels = new ImageData(new Uint8ClampedArray(picture.data), picture.width, picture.height);
  canvas.getContext('2d').putImageData(pixels, 0, 0);
  return canvas;
}

async function toCanvas(blob) {
  const bitmap = await createImageBitmap(blob);
  try {
    if (bitmap.width * bitmap.height > 32000000) tooLarge();
    const scale = Math.min(2, 2400 / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    bitmap.close();
  }
}

self.onmessage = async ({ data: { files, bundle, preview, textOnly } }) => {
  let reader;
  let assets;
  let ocr;
  const scan = async canvas => {
    if (!reader) {
      ocr = URL.createObjectURL(new Blob([assets['ocr.js']], { type: 'text/javascript' }));
      const { ukr, eng } = assets;
      reader = await createWorker([{ code: 'ukr', data: ukr }, { code: 'eng', data: eng }], OEM.LSTM_ONLY, {
        workerPath: ocr, workerBlobURL: false, cacheMethod: 'none',
      });
    }
    if (textOnly) {
      await reader.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
      const { data } = await reader.recognize(canvas, {}, { text: true });
      return data.text.slice(0, TEXT_LIMIT);
    }
    const table = await readRuledTimetable(canvas, reader);
    if (table) return table;
    await reader.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, tessedit_char_whitelist: '' });
    const { data } = await reader.recognize(canvas, {}, { text: true, blocks: true });
    if (data.text.length > TEXT_LIMIT) tooLarge();
    return data.blocks?.flatMap(block => block.paragraphs.flatMap(p => p.lines.flatMap(line =>
      line.words.map(({ text, bbox }) => ({ text, ...bbox }))))) ?? [];
  };
  try {
    if (!files?.length || files.length > MAX_FILES || files.reduce((sum, f) => sum + f.file.size, 0) > MAX_BYTES) tooLarge();
    assets = unzipSync(new Uint8Array(bundle));
    const pages = [];
    for (const { file, photo } of files) {
      if (photo) pages.push(await scan(await toCanvas(file)));
      else {
        if (files.length !== 1) invalid();
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (bytes[0] === 37) {
          self.postMessage({ draft: await readPdf(bytes, assets['pdfium.wasm'], scan, preview, textOnly) });
          return;
        }
        const word = readWordArchive(bytes);
        pages.push(word.text);
        for (const image of word.pictures) pages.push(await scan(await toCanvas(image)));
      }
    }
    self.postMessage({ draft: textOnly ? { text: pages.join('\n') } : parseTimetable(pages) });
  } catch (error) {
    self.postMessage({ error: ['not_schedule', 'size', 'convert', 'rejected'].includes(error.message) ? error.message : 'invalid' });
  } finally {
    await reader?.terminate();
    if (ocr) URL.revokeObjectURL(ocr);
  }
};
