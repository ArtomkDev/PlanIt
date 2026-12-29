const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');

const compile = (relative, mocks = {}) => {
  const filename = path.resolve(__dirname, '..', relative);
  const output = babel.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, configFile: false, babelrc: false,
    plugins: [
      ...(filename.endsWith('.jsx') ? ['@babel/plugin-transform-react-jsx'] : []),
      '@babel/plugin-transform-modules-commonjs',
    ],
  }).code;
  const instance = new Module(filename, module);
  instance.filename = filename;
  instance.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = instance.require.bind(instance);
  instance.require = (request) => mocks[request] ?? originalRequire(request);
  instance._compile(output, filename);
  return instance.exports;
};
const uk = compile('src/locales/uk.js');
const en = compile('src/locales/en.js');
const { t, normalizeLanguage, getLocale, formatText, SUPPORTED_LANGUAGES } = compile('src/utils/i18n.js', {
  '../locales/uk.js': uk, '../locales/en.js': en,
});

test('announcement drafts require a translation for each language offered by the app', () => {
  const { LANGUAGES } = require('../functions/src/announcementContract.cjs');
  assert.deepEqual(LANGUAGES, SUPPORTED_LANGUAGES.map(({ code }) => code));
});

test('time formatting respects the device clock, falls back to the browser and preserves every minute', () => {
  const { getTimeFormat, resolve24Hour } = compile('src/utils/timeFormat.js');
  const browser = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions();
  assert.equal(resolve24Hour(undefined, null), !browser.hour12);
  assert.equal(resolve24Hour(false, true), false);
  assert.equal(resolve24Hour(true, false), true);
  const twelve = getTimeFormat(false);
  const twentyFour = getTimeFormat(true);
  assert.equal(twelve.range('00:00', '12:00'), '12:00 AM – 12:00 PM');
  assert.equal(twelve.range('11:59', '13:01'), '11:59 AM – 1:01 PM');
  assert.equal(twelve.time('23:59'), '11:59 PM');
  assert.equal(twelve.fromInput('00:00', false), null);
  assert.equal(twelve.fromInput('13:00', true), null);
  for (let minute = 0; minute < 1440; minute++) {
    const value = [Math.floor(minute / 60), minute % 60].map(n => String(n).padStart(2, '0')).join(':');
    assert.equal(twentyFour.time(value), value);
    assert.equal(twelve.fromInput(twelve.input(value), minute >= 720), value);
  }
});

test('normalizes regional language tags and unsupported languages', () => {
  assert.equal(normalizeLanguage(' UK_ua '), 'uk');
  assert.equal(normalizeLanguage('en-GB'), 'en');
  for (const language of ['pl', '__proto__', null, undefined]) {
    assert.equal(normalizeLanguage(language), 'en');
  }
  assert.equal(getLocale('uk-UA'), uk.default.locale);
  assert.equal(t('common.save', 'uk-UA'), 'Зберегти');
});
test('interpolates repeated parameters literally and preserves missing parameters', () => {
  assert.equal(formatText('{value} / {value} / {missing}', { value: '$&' }), '$& / $& / {missing}');
  assert.equal(formatText('{count}', { count: 0 }), '0');
  assert.equal(formatText(null), '');
});
test('does not expose prototype values or catalog objects', () => {
  for (const key of ['missing.key', 'constructor', '__proto__', 'common']) assert.equal(t(key, 'uk'), key);
  assert.equal(t(null), '');
});
test('uses Ukrainian plural categories, including fractional counts', () => {
  for (const [count, category] of [[-22, 'few'], [0, 'many'], [1, 'one'], [2, 'few'], [5, 'many'], [11, 'many'], [21, 'one'], [22, 'few'], [111, 'many'], [1.5, 'other']]) {
    assert.equal(t('tasks.count', 'uk', { count }), formatText(uk.default.tasks.count[category], { count }));
  }
});
test('uses English plural forms and localized recurrence counts', () => {
  for (const count of [-1, 0, 1, 2, 11]) {
    const category = Math.abs(count) === 1 ? 'one' : 'other';
    assert.equal(t('tasks.count', 'en', { count }), formatText(en.default.tasks.count[category], { count }));
    assert.equal(t('tasks.editor.occurrences_count', 'en', { count }), formatText(en.default.tasks.editor.occurrences_count[category], { count }));
  }
});

test('loads and pluralizes when Intl.PluralRules is unavailable', () => {
  const originalPluralRules = Intl.PluralRules;
  try {
    Intl.PluralRules = undefined;
    const i18nWithoutPluralRules = compile('src/utils/i18n.js', {
      '../locales/uk.js': uk, '../locales/en.js': en,
    });
    assert.equal(
      i18nWithoutPluralRules.t('tasks.count', 'uk', { count: 22 }),
      formatText(uk.default.tasks.count.few, { count: 22 }),
    );
    assert.equal(i18nWithoutPluralRules.t('tasks.count', 'en', { count: 1 }), '1 task');
  } finally {
    Intl.PluralRules = originalPluralRules;
  }
});

test('falls back to English for a missing localized key', () => {
  en.default.test_fallback = 'Value {count}';
  try { assert.equal(t('test_fallback', 'uk', { count: 3 }), 'Value 3'); }
  finally { delete en.default.test_fallback; }
});


test('legal browser links follow the configured website origin and normalized document language', () => {
  const documents = compile('src/config/legalDocuments.generated.js', { '../utils/i18n': { normalizeLanguage } });
  const links = compile('src/utils/legalDocumentLinks.js', {
    './i18n': { normalizeLanguage },
    '../config/website.cjs': { WEBSITE_URL: 'https://new.example.com' },
  });
  assert.equal(Object.hasOwn(documents.LEGAL_DOCUMENTS, 'provider'), false);
  assert.equal(Object.hasOwn(documents.LEGAL_DOCUMENTS_UK, 'provider'), false);
  for (const type of [...Object.keys(documents.LEGAL_DOCUMENTS), 'provider']) {
    assert.equal(links.getLegalDocumentBrowserUrl(type, 'uk-UA'), `https://new.example.com/uk/wiki/${type}`);
    assert.equal(links.getLegalDocumentBrowserUrl(type, 'pl'), `https://new.example.com/en/wiki/${type}`);
  }
  assert.equal(links.getLegalDocumentBrowserUrl('missing', 'en'), 'https://new.example.com/en/wiki/privacy');
  assert.equal(links.getLegalDocumentBrowserUrl('__proto__', 'en'), 'https://new.example.com/en/wiki/privacy');
});

test('all legal documents are complete in both languages and use safe fallback lookup', () => {
  const metadata = require('../src/config/legalMetadata.generated.json');
  const { getLegalDocument, LEGAL_DOCUMENTS, LEGAL_DOCUMENTS_UK } = compile('src/config/legalDocuments.generated.js', {
    '../utils/i18n': { normalizeLanguage },
  });
  for (const type of Object.keys(LEGAL_DOCUMENTS)) {
    const english = getLegalDocument(type, 'en');
    const ukrainian = getLegalDocument(type, 'uk-UA');
    assert.deepEqual(metadata[type], { slug: english.slug, version: english.version });
    assert.deepEqual(metadata[type], { slug: ukrainian.slug, version: ukrainian.version });
    assert.equal(ukrainian, LEGAL_DOCUMENTS_UK[type]);
    assert.notEqual(ukrainian.title, english.title);
    assert.equal(ukrainian.sections.length, english.sections.length);
    ukrainian.sections.forEach((section, index) => {
      assert.equal(section.blocks.length, english.sections[index].blocks.length);
      assert.match(section.title, /[А-ЯІЇЄа-яіїє]/);
    });
  }
  assert.equal(getLegalDocument('__proto__', 'uk'), LEGAL_DOCUMENTS_UK.privacy);
  assert.equal(getLegalDocument('terms', 'pl'), LEGAL_DOCUMENTS.terms);
});


test('language selection reacts to device preference changes and ignores stale async reads', async () => {
  const React = require('react');
  const renderer = require('react-test-renderer');
  global.IS_REACT_ACT_ENVIRONMENT = true;
  let resolvePrefs;
  let current;
  const useAppLanguage = compile('src/hooks/useAppLanguage.js', {
    '../utils/storage': { getDevicePrefs: () => new Promise((resolve) => { resolvePrefs = resolve; }) },
    'expo-localization': { getLocales: () => [{ languageCode: 'uk' }] },
    '../utils/i18n': { normalizeLanguage },
  }).default;
  const Probe = (props) => { current = useAppLanguage(props.globalLanguage, props.deviceLanguage); return null; };
  let tree;
  await renderer.act(async () => { tree = renderer.create(React.createElement(Probe, { globalLanguage: 'uk' })); });
  assert.equal(current.isLangLoading, true);
  await renderer.act(async () => { tree.update(React.createElement(Probe, { globalLanguage: 'uk', deviceLanguage: 'en-US' })); });
  assert.equal(current.lang, 'en');
  await renderer.act(async () => { resolvePrefs({ language: 'uk' }); });
  assert.equal(current.lang, 'en');
  await renderer.act(async () => { tree.update(React.createElement(Probe, { globalLanguage: 'en', deviceLanguage: 'uk-UA' })); });
  assert.equal(current.lang, 'uk');
  assert.equal(current.isLangLoading, false);
  await renderer.act(async () => { tree.unmount(); });
});

test('first launch uses Ukrainian for Ukrainian or Russian devices and English otherwise', async () => {
  const React = require('react');
  const renderer = require('react-test-renderer');
  global.IS_REACT_ACT_ENVIRONMENT = true;
  for (const [deviceLanguage, expected] of [['uk', 'uk'], ['ru', 'uk'], ['RU', 'uk'], ['en', 'en'], ['pl', 'en'], [undefined, 'en']]) {
    let current;
    const useAppLanguage = compile('src/hooks/useAppLanguage.js', {
      '../utils/storage': { getDevicePrefs: async () => ({}) },
      'expo-localization': { getLocales: () => [{ languageCode: deviceLanguage }, { languageCode: 'uk' }] },
      '../utils/i18n': { normalizeLanguage },
    }).default;
    const Probe = () => { current = useAppLanguage(); return null; };
    let tree;
    await renderer.act(async () => { tree = renderer.create(React.createElement(Probe)); });
    assert.equal(current.lang, expected, `device language ${deviceLanguage}`);
    await renderer.act(async () => { tree.unmount(); });
  }
});

const LEGAL_LANGUAGE_NAMES = { en: 'English', uk: 'Українська' };

async function mountLegalDocument(context, documentType = 'privacy') {
  const React = require('react');
  const { act, create } = require('react-test-renderer');
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const state = {
    route: { params: { documentType, lang: 'uk-UA' } },
    focused: true,
    split: false,
    data: { global: { language: 'uk', theme: ['light', 'blue'] }, lang: 'uk' },
    openedUrls: [], alerts: [], scrolls: [], failLink: false,
  };
  const native = {
    View: 'View', Text: 'Text', TouchableOpacity: 'TouchableOpacity',
    StyleSheet: { create: value => value },
    Linking: { openURL: async url => {
      state.openedUrls.push(url);
      if (state.failLink) throw new Error('Browser unavailable');
    } },
    Animated: {
      Value: class { setValue() {} },
      event: () => () => {},
      View: 'AnimatedView',
      ScrollView: React.forwardRef((props, ref) => {
        React.useImperativeHandle(ref, () => ({ scrollTo: options => state.scrolls.push(options) }), []);
        return React.createElement('ScrollView', props);
      }),
    },
  };
  const documents = compile('src/config/legalDocuments.generated.js', { '../utils/i18n': { normalizeLanguage } });
  const links = compile('src/utils/legalDocumentLinks.js', { './i18n': { normalizeLanguage } });
  const Screen = compile('src/pages/Settings/components/LegalDocumentScreen.jsx', {
    'react-native': native,
    'expo-status-bar': { StatusBar: () => null },
    'phosphor-react-native': { Globe: 'Globe' },
    '@react-navigation/native': {
      useRoute: () => state.route,
      useFocusEffect: callback => React.useEffect(() => {
        if (state.focused) return callback();
      }, [callback, state.focused]),
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    '../../../config/themes': { getColors: () => ({}) },
    '../../../config/legalDocuments.generated': documents,
    '../../../components/ui/SettingsHeader': ({ rightButton, ...props }) => React.createElement('SettingsHeader', props, rightButton),
    '../../../components/ui/AppButton': props => React.createElement('TouchableOpacity', { accessibilityRole: 'button', accessibilityLabel: props.label, ...props }),
    '../../../context/ScheduleProvider': { useScheduleData: () => state.data },
    '../../../context/AppDialogContext': { useAppDialog: () => ({ alert: async (options) => state.alerts.push(options) }) },
    '../../../utils/i18n': { t },
    '../../../utils/haptics': { triggerHaptic() {} },
    '../../../utils/legalDocumentLinks': links,
    '../../../config/layoutMetrics': { getSettingsHeaderHeight: () => 60 },
    '../../../layouts/SettingsPresentationContext': { useSettingsPresentation: () => ({ embedded: true, split: state.split }) },
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  context.after(async () => { await act(async () => tree.unmount()); });
  const header = () => tree.root.findByType('SettingsHeader');
  const browserLabels = ['en', 'uk'].map(language => t('settings.about_screen.open_in_browser', language));
  return {
    state,
    async render() { await act(async () => tree.update(React.createElement(Screen))); },
    // The header offers only the other language, so picking the shown one is a no-op.
    async select(language) {
      const [button] = header().findAllByProps({ accessibilityRole: 'button', accessibilityLabel: LEGAL_LANGUAGE_NAMES[language] });
      if (button) await act(async () => button.props.onPress());
    },
    async openProvider() {
      const links = tree.root.findAllByType('TouchableOpacity').filter(node => node.props.accessibilityRole === 'link');
      assert.equal(links.length, documentType === 'privacy' ? 2 : 1);
      for (const link of links) await act(async () => link.props.onPress());
    },
    async openBrowser() {
      const button = tree.root.findAllByProps({ accessibilityRole: 'button' })
        .find(item => browserLabels.includes(item.props.accessibilityLabel));
      await act(async () => button.props.onPress());
    },
    assertLanguage(type, language) {
      const document = documents.getLegalDocument(type, language);
      const text = tree.root.findAllByType('Text').flatMap(node => node.props.children);
      assert.equal(header().props.title, document.title);
      assert.equal(header().props.parentTitle, t('settings.sections.about', language));
      assert.ok(text.includes(document.title));
      assert.ok(text.includes(document.sections[0].title));
      assert.ok(text.includes(document.effectiveDateLine || document.effectiveDate));
      assert.equal(text.includes(t('settings.about_screen.document_language_notice', 'uk')), language === 'uk');
      const switches = header().findAllByProps({ accessibilityRole: 'button' });
      assert.deepEqual(switches.map(button => button.props.accessibilityLabel), [LEGAL_LANGUAGE_NAMES[language === 'uk' ? 'en' : 'uk']]);
      const browserButtons = tree.root.findAllByProps({ accessibilityRole: 'button' })
        .filter(item => browserLabels.includes(item.props.accessibilityLabel));
      assert.ok(browserButtons.length > 0);
      for (const button of browserButtons) {
        assert.equal(button.props.accessibilityLabel, t('settings.about_screen.open_in_browser', language));
      }
    },
    contents: () => tree.root.findAllByProps({ accessibilityRole: 'navigation' }),
    browserUrl: (type, language) => links.getLegalDocumentBrowserUrl(type, language),
  };
}

for (const type of ['privacy', 'terms', 'cookies', 'delete', 'licenses']) {
  test(`${type} opens in English despite app and route languages, with an independent translation switch`, async context => {
    const ui = await mountLegalDocument(context, type);
    ui.assertLanguage(type, 'en');
    await ui.openBrowser();
    assert.equal(ui.state.openedUrls.at(-1), ui.browserUrl(type, 'en'));
    await ui.select('uk');
    ui.assertLanguage(type, 'uk');
    await ui.openBrowser();
    assert.equal(ui.state.openedUrls.at(-1), ui.browserUrl(type, 'uk'));
    await ui.select('en');
    ui.assertLanguage(type, 'en');
    assert.equal(ui.state.data.global.language, 'uk');
  });
}

test('legal language survives app language changes and resets on refocus or a different document', async context => {
  const ui = await mountLegalDocument(context);
  await ui.select('uk');
  for (const language of ['en', 'uk']) {
    ui.state.data = { ...ui.state.data, lang: language, global: { language } };
    await ui.render();
    ui.assertLanguage('privacy', 'uk');
  }
  ui.state.focused = false;
  await ui.render();
  ui.state.focused = true;
  await ui.render();
  ui.assertLanguage('privacy', 'en');
  await ui.select('uk');
  ui.state.route = { params: { documentType: 'terms', lang: 'uk' } };
  await ui.render();
  ui.assertLanguage('terms', 'en');
  assert.deepEqual(ui.state.scrolls, Array(3).fill({ y: 0, animated: false }));
});

test('the side table of contents appears in split settings', async context => {
  const ui = await mountLegalDocument(context);
  assert.equal(ui.contents().length, 0);
  ui.state.split = true;
  await ui.render();
  assert.ok(ui.contents()[0].findAllByProps({ accessibilityRole: 'button' }).length > 0);
});

test('browser failures use the explicitly selected legal language', async context => {
  const ui = await mountLegalDocument(context);
  ui.state.failLink = true;
  for (const language of ['en', 'uk']) {
    await ui.select(language);
    ui.assertLanguage('privacy', language);
    await ui.openBrowser();
    assert.deepEqual(ui.state.alerts.at(-1), {
      title: t('common.error', language),
      message: t('settings.about_screen.link_open_failed', language),
      buttonLabel: t('common.ok', language),
    });
  }
});

for (const type of ['privacy', 'terms']) {
  test(`${type} opens provider details in the reader language and handles a missing browser`, async context => {
    const ui = await mountLegalDocument(context, type);
    for (const lang of ['en', 'uk']) {
      await ui.select(lang);
      await ui.openProvider();
      assert.equal(ui.state.openedUrls.at(-1), ui.browserUrl('provider', lang));
    }
    ui.state.failLink = true;
    await ui.openProvider();
    assert.equal(ui.state.alerts.at(-1).message, t('settings.about_screen.link_open_failed', 'uk'));
  });
}
