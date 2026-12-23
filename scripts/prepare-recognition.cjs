const fs = require('node:fs');
const path = require('node:path');

if (process.env.npm_config_omit?.split(' ').includes('dev')) process.exit(0);

const { zipSync } = require('fflate');
const read = file => fs.readFileSync(require.resolve(file));
const folder = path.resolve(__dirname, '../src/services/recognition');
const { outputFiles } = require('esbuild').buildSync({
  entryPoints: [path.join(folder, 'recognitionWorker.js')],
  bundle: true, platform: 'browser', format: 'iife', write: false, minify: true,
  define: { 'import.meta.url': 'self.location.href' },
});

// Tesseract.js 7 loads each in-memory model by its code but initializes with
// the byte array as a filename. Pass just language codes for that second step.
const initLanguages = Buffer.from(`
self.addEventListener('message', ({ data }) => {
  if (data.action === 'initialize' && Array.isArray(data.payload.langs)) {
    data.payload.langs = data.payload.langs.map(language => language.code);
  }
});
`);

const worker = outputFiles[0].text;
fs.writeFileSync(path.resolve(__dirname, '../public/recognition-worker.js'), worker);
fs.writeFileSync(path.join(folder, 'workerSource.generated.js'), 'export default ' + JSON.stringify(worker) + ';\n');

const notices = ['@hyzyla/pdfium/LICENSE.md', '@hyzyla/pdfium/THIRD_PARTY_NOTICES.md',
  'tesseract.js/LICENSE.md', 'tesseract.js-core/LICENSE', 'fflate/LICENSE', 'xmlchars/LICENSE',
  'expo-asset/LICENSE', '@expo/dom-webview/LICENSE'];
const bundle = zipSync({
  ...Object.fromEntries(notices.map(file => ['licenses/' + file, fs.readFileSync(path.resolve(__dirname, '../node_modules', file))])),
  'licenses/saxes.json': read('saxes/package.json'),
  'licenses/ukr.json': read('@tesseract.js-data/ukr/package.json'),
  'licenses/eng.json': read('@tesseract.js-data/eng/package.json'),
  'pdfium.wasm': read('@hyzyla/pdfium/pdfium.wasm'),
  'ocr.js': Buffer.concat([read('tesseract.js-core/tesseract-core-lstm.wasm.js'),
    initLanguages, read('tesseract.js/dist/worker.min.js')]),
  ukr: [read('@tesseract.js-data/ukr/4.0.0_best_int/ukr.traineddata.gz'), { level: 0 }],
  eng: [read('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'), { level: 0 }],
}, { level: 9, mtime: new Date(2000, 0, 1) });
fs.writeFileSync(path.join(folder, 'recognition.zip'), bundle);
