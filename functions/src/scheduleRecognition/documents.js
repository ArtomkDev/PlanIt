import { timedRows } from './imageGrid.js';
import { readWordBody } from './word.js';
import { readPdfLayout } from './pdfLinks.js';
import { buildPdfGrid, printedClassCount, readGridPage } from './pdfGrid.js';
export { printedClassCount } from './pdfGrid.js';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import contract from './contract.cjs';

const { RecognitionError, MAX_BYTES, MAX_FILES } = contract;

const MAX_PAGES = 10;
const MAX_PIXELS = 32_000_000;
const EDGE = 2048;
const invalid = () => { throw new RecognitionError('invalid'); };
const tooLarge = () => { throw new RecognitionError('size', 413); };

function kind(buffer) {
  if (buffer.subarray(0, 5).toString() === '%PDF-') return 'pdf';
  if (buffer.readUInt32BE(0) === 0x504b0304) return 'docx';
  if (buffer.readUInt16BE(0) === 0xffd8 || buffer.readUInt32BE(0) === 0x89504e47
    || (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP')) return 'image';
  invalid();
}

async function toPhoto(sharp, buffer) {
  const photo = sharp(buffer, { limitInputPixels: MAX_PIXELS, failOn: 'warning' });
  const { format, pages, width, height } = await photo.metadata();
  if (!['png', 'jpeg', 'webp'].includes(format) || pages > 1) invalid();
  // Small diary photos can have single-digit row labels only a few pixels tall.
  const longest = Math.max(width, height);
  const edge = format === 'jpeg' && longest < 1200 ? Math.min(1200, longest * 2) : Math.min(EDGE, longest);
  return encodePage(photo.rotate().resize(edge, edge, { fit: 'inside' })
    .flatten({ background: 'white' }), format !== 'jpeg');
}

async function encodePage(source, tryLossless = true) {
  const jpeg = await source.clone().jpeg({ quality: 90 }).toBuffer();
  if (!tryLossless) return jpeg;
  const webp = await source.webp({ lossless: true, effort: 3 }).toBuffer();
  return webp.length < jpeg.length ? webp : jpeg;
}

async function readPdf(buffer, sharp, addImage, pdfLinks) {
  const { PDFiumLibrary } = await import('@hyzyla/pdfium');
  const library = await PDFiumLibrary.init();
  let document;
  const rows = [];
  let text = '';
  try {
    document = await library.loadDocument(buffer);
    if (document.getPageCount() > MAX_PAGES) tooLarge();
    for (const page of document.pages()) {
      try {
        const { originalWidth, originalHeight } = page.getOriginalSize();
        const edge = Math.max(originalWidth, originalHeight);
        if (!(Math.min(originalWidth, originalHeight) > 0 && edge < 20_000)) invalid();
        const pageText = page.getText();
        if (pageText.length > 100_000) tooLarge();
        if (contract.blockedInstruction.test(pageText)) throw new RecognitionError('rejected', 422);
        text += pageText + '\n';
        const layout = readPdfLayout(page);
        pdfLinks.push(...layout.hints);
        rows.push(...(readGridPage(layout) || []));
        const result = await page.render({
          scale: Math.min(3, EDGE / edge),
          colorSpace: 'RGBA',
          render: ({ data, width, height }) => encodePage(sharp(data, { raw: { width, height, channels: 4 } })
            .flatten({ background: 'white' })),
        });
        addImage(Buffer.from(result.data));
      } finally {
        page.close();
      }
    }
  } finally {
    document?.destroy();
    library.destroy();
  }
  const classCount = printedClassCount(text);
  return { classCount, grid: buildPdfGrid(rows, classCount, text) };
}

// Only body text and explicitly referenced inline pictures may leave the converter.
async function readWord(buffer, sharp, addImage) {
  const { default: yauzl } = await import('yauzl');
  const archive = await new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, strictFileNames: true },
      (error, zip) => error ? reject(error) : resolve(zip));
  });
  let bytes = 0;
  const parts = new Map();
  const body = 'word/document.xml';
  const relations = 'word/_rels/document.xml.rels';
  try {
    if (archive.entryCount > 256) tooLarge();
    for await (const entry of archive.eachEntry()) {
      bytes += entry.uncompressedSize;
      if (bytes > 32 * 1024 * 1024) tooLarge();
      if (entry.isEncrypted() || /vbaProject|embeddings\/|activeX\//i.test(entry.fileName)) invalid();
      const name = entry.fileName;
      const image = /^word\/media\/[^/]+$/i.test(name);
      if (!image && ![body, relations, '[Content_Types].xml'].includes(name)) continue;
      const max = image ? MAX_BYTES : 2 * 1024 * 1024;
      if (parts.has(name)) invalid();
      if (entry.uncompressedSize > max) tooLarge();
      const stream = await archive.openReadStreamPromise(entry);
      const chunks = [];
      let size = 0;
      for await (const chunk of stream) {
        size += chunk.length;
        if (size > max) tooLarge();
        chunks.push(chunk);
      }
      parts.set(name, Buffer.concat(chunks));
    }
  } finally {
    archive.close();
  }
  const { text, pictures } = readWordBody(parts);
  for (const name of pictures) {
    const data = parts.get(name);
    if (kind(data) !== 'image') invalid();
    addImage(await toPhoto(sharp, data));
  }
  return text;
}

export async function prepareDocuments(files) {
  let pdf;
  let imageGrid;
  let photos = false;
  const images = [];
  const pdfLinks = [];
  let text = '';
  let total = 0;
  const addImage = buffer => {
    total += buffer.length;
    if (total > MAX_BYTES) tooLarge();
    const mime = buffer.toString('ascii', 0, 4) === 'RIFF' ? 'webp' : 'jpeg';
    images.push('data:image/' + mime + ';base64,' + buffer.toString('base64'));
  };
  if (!files.length || files.length > MAX_FILES) tooLarge();
  const { default: sharp } = await import('sharp');
  for (const encoded of files) {
    const data = Buffer.from(encoded, 'base64');
    if (data.length < 12 || data.toString('base64') !== encoded) invalid();
    const format = kind(data);
    if (format !== 'image' && files.length !== 1) invalid();
    if (format === 'pdf') pdf = await readPdf(data, sharp, addImage, pdfLinks);
    else if (format === 'docx') text = await readWord(data, sharp, addImage);
    else {
      photos = true;
      const image = await toPhoto(sharp, data);
      addImage(image);
      if (files.length === 1) {
        const pixels = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        imageGrid = timedRows({ ...pixels.info, data: pixels.data });
      }
    }
  }
  if (!images.length && !text) invalid();
  return { images, text, photos, ...imageGrid, ...(pdfLinks.length && { pdfLinks }),
    ...(pdf?.classCount > 0 && pdf.classCount <= 1800 && { printedClassCount: pdf.classCount }),
    ...(pdf?.grid && { grid: pdf.grid }) };
}

if (parentPort && workerData?.recognition) {
  prepareDocuments(workerData.files).then(
    result => parentPort.postMessage({ result }),
    error => parentPort.postMessage({ error: error instanceof RecognitionError ? error.message : 'invalid' }),
  );
}

export function processUpload(files) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { recognition: true, files }, env: {}, resourceLimits: { maxOldGenerationSizeMb: 192 },
    });
    const timer = setTimeout(() => finish({ error: 'invalid' }), 20_000);
    function finish({ result, error }) {
      clearTimeout(timer);
      worker.terminate();
      if (result) resolve(result);
      else reject(new RecognitionError(error, error === 'size' ? 413 : error === 'rejected' ? 422 : 400));
    }
    worker.once('message', finish);
    worker.once('error', () => finish({ error: 'invalid' }));
    worker.once('exit', () => {
      clearTimeout(timer);
      reject(new RecognitionError('invalid'));
    });
  });
}
