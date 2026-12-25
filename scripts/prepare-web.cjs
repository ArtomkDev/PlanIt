const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { load } = require('@expo/env');
const paymentPage = require('./payment-page.cjs');
const { WEBSITE_URL, WEB_APP_URL } = require('../src/config/website.cjs');
const { FIREBASE_DEVELOPMENT_PROJECT_ID, FIREBASE_PRODUCTION_PROJECT_ID } = require('../src/config/firebaseProjects.cjs');
const appAssociations = require('./app-associations.cjs');
const splash = require('../src/config/splash.cjs');

const dev = process.argv.includes('--dev');
const output = path.resolve(__dirname, dev ? '../.expo/web-dev' : '../dist');
const index = path.join(output, 'index.html');
if (!fs.existsSync(index)) throw new Error(`Missing web export: ${index}`);

const project = dev ? FIREBASE_DEVELOPMENT_PROJECT_ID : FIREBASE_PRODUCTION_PROJECT_ID;
fs.mkdirSync(path.join(output, '.well-known'), { recursive: true });
for (const [file, value] of Object.entries(appAssociations(project))) {
  fs.writeFileSync(path.join(output, file), JSON.stringify(value) + '\n');
}
if (dev) return;

// Never ship source maps with the production web bundle: they would reconstruct
// the original source. Expo omits them by default; this enforces the invariant.
for (const file of fs.readdirSync(output, { recursive: true })) {
  if (file.endsWith('.map')) fs.rmSync(path.join(output, file), { force: true });
}

const title = 'PlanIt — розклад занять і завдання';
const description = 'Плануйте навчання в браузері. Розклад занять, завдання й матеріали в одному місці. Спробуйте PlanIt без акаунта.';
const image = `${WEBSITE_URL}/uk/opengraph-image`;
// Paint the same logo before the JS bundle runs, using Metro's content-hashed URL.
const assets = fs.readdirSync(path.join(output, 'assets', 'assets'));
const splashUrl = image => {
  const name = path.parse(image).name;
  const file = assets.find(asset => asset.startsWith(name + '.') && asset.endsWith('.png'));
  if (!file) throw new Error(`Missing exported splash image: ${image}`);
  return `/assets/assets/${file}`;
};
const metadata = [
  `<style>
    #root:empty { background: url("${splashUrl(splash.image)}") center / ${splash.imageWidth}px auto no-repeat; }
    @media (prefers-color-scheme: dark) {
      #root:empty { background-image: url("${splashUrl(splash.dark.image)}"); }
    }
  </style>`,
  '<meta name="robots" content="noindex" />',
  `<meta name="description" content="${description}" />`,
  '<meta property="og:type" content="website" />',
  '<meta property="og:site_name" content="PlanIt" />',
  '<meta property="og:locale" content="uk_UA" />',
  `<meta property="og:title" content="${title}" />`,
  `<meta property="og:description" content="${description}" />`,
  `<meta property="og:url" content="${WEB_APP_URL}/" />`,
  `<meta property="og:image" content="${image}" />`,
  '<meta property="og:image:width" content="1200" />',
  '<meta property="og:image:height" content="630" />',
  '<meta property="og:image:alt" content="PlanIt — розклад занять у вебзастосунку" />',
  '<meta name="twitter:card" content="summary_large_image" />',
  `<meta name="twitter:title" content="${title}" />`,
  `<meta name="twitter:description" content="${description}" />`,
  `<meta name="twitter:image" content="${image}" />`,
];
fs.writeFileSync(index, fs.readFileSync(index, 'utf8').replace(
  '</head>', `${metadata.join('\n')}\n</head>`,
));
fs.writeFileSync(path.join(output, 'robots.txt'), 'User-agent: *\nAllow: /\n');

process.env.NODE_ENV ||= 'production';
load(path.resolve(__dirname, '..'), { silent: true });
const paymentToken = process.env.EXPO_PUBLIC_PADDLE_CLIENT_TOKEN;
if (paymentToken) fs.writeFileSync(path.join(output, 'pay.html'), paymentPage(paymentToken));

const files = {};
for (const file of fs.readdirSync(output, { recursive: true }).sort()) {
  const absolute = path.join(output, file);
  if (!fs.statSync(absolute).isFile() || file === 'release.json') continue;
  files[file.split(path.sep).join('/')] = createHash('sha256').update(fs.readFileSync(absolute)).digest('hex');
}
const buildId = createHash('sha256').update(JSON.stringify(files)).digest('hex');
fs.writeFileSync(path.join(output, 'release.json'), JSON.stringify({ buildId, origin: WEB_APP_URL, files }, null, 2) + '\n');
console.log(`Prepared production web release ${buildId.slice(0, 12)}.`);
