const fs = require('node:fs');
const path = require('node:path');

module.exports = function paymentPage(token) {
  if (!/^live_[a-zA-Z0-9]{27}$/.test(token)) throw new Error('Expected a public Paddle Live client-side token.');
  const catalogs = {
    en: require('../src/locales/en.js').default.premium,
    uk: require('../src/locales/uk.js').default.premium,
  };
  return fs.readFileSync(path.join(__dirname, 'payment.html'), 'utf8')
    .replace(/\r\n/g, '\n')
    .replace('{{token}}', token)
    .replace(/{{(en|uk)\.(\w+)}}/g, (_, lang, key) =>
      catalogs[lang][key].replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'));
};
