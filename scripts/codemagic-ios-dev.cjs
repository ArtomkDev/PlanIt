const childProcess = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const yaml = require('js-yaml');
const { APP_ICONS } = require('../src/config/appIcons.cjs');
const { REPOSITORY_URL: repository } = require('./build-info.cjs');
const { FIREBASE_DEVELOPMENT_PROJECT_ID } = require('../src/config/firebaseProjects.cjs');
const registry = require('./build-registry.cjs');

const root = path.resolve(__dirname, '..');
const appId = '6b21359760c98ebb5ef3bf15';
const appUrl = 'https://codemagic.io/app/' + appId;
const workflow = 'planit-ios-dev';
const branchPrefix = 'codemagic/ios-dev-';
const idPattern = /^[0-9a-f]{24}$/;
const shaPattern = /^[0-9a-f]{40}$/;
const usage = `npm run ios:dev
npm run ios:dev -- prepare <гілка>
npm run ios:dev -- check <гілка>
npm run ios:dev -- start <гілка> <повний SHA>
npm run ios:dev -- recent
npm run ios:dev -- status <ID> [повний SHA]
Деталі в docs/IOS_DEV_CODEMAGIC.md`;

function git(args, cwd = root) {
  const { CM_API_TOKEN, ...env } = process.env;
  try {
    return childProcess.execFileSync('git', args, {
      cwd, env: { ...env, GIT_TERMINAL_PROMPT: '0' }, encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000,
    }).trimEnd();
  } catch {
    throw new Error('Не вдалося виконати git ' + args[0] + '. Перевірте Git і доступ до ' + repository + '.');
  }
}

function devBranch(branch) {
  return branch?.startsWith(branchPrefix) && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(branch.slice(branchPrefix.length))
    && !branch.includes('..') && !branch.endsWith('.') && !branch.endsWith('.lock');
}

function branches() {
  return git(['ls-remote', '--heads', repository + '.git', 'refs/heads/' + branchPrefix + '*'])
    .split('\n').map(line => line.split('\trefs/heads/'))
    .filter(([sha, name]) => shaPattern.test(sha) && devBranch(name));
}

function head(branch) {
  const match = branches().find(([, name]) => name === branch);
  if (!match) throw new Error('Гілку не знайдено на GitHub. Запустіть npm run ios:dev.');
  return match[0];
}

function prepare(branch) {
  const dir = mkdtempSync(path.join(tmpdir(), 'planit-ios-dev-'));
  try {
    git(['clone', '--quiet', '--depth=1', '--no-tags', '--branch', branch, repository + '.git', dir]);
    const sha = git(['rev-parse', 'HEAD'], dir);
    if (sha !== head(branch)) throw new Error('Гілка змінилася. Повторіть підготовку.');
    const sources = ['app.config.js', 'package.json', 'package-lock.json', 'codemagic.yaml', 'react-native.config.js',
      'plugins', 'modules', 'targets', 'assets', 'src/locales/native', 'src/config/*.cjs', 'scripts/patch-apple-targets.cjs',
      'scripts/patch-react-native-screens.cjs', 'scripts/build-info.cjs'];
    const diff = git(['--work-tree=' + root, 'diff', '--name-status', '--no-ext-diff', 'HEAD', '--', ...sources], dir);
    const added = git(['--work-tree=' + root, 'ls-files', '--others', '--exclude-standard', '--', ...sources], dir);
    console.log(branch, sha, '\nОкрема копія гілки GitHub у', dir);
    console.log('Відмінності локальних файлів для перевірки перед збіркою');
    console.log([diff, added].filter(Boolean).join('\n') || 'Відмінностей у вибраних шляхах немає.');
    console.log('Локальні зміни залишилися в робочій папці. Далі див. docs/IOS_DEV_CODEMAGIC.md');
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

function verifyWorkflow(source) {
  const config = yaml.load(source, { schema: yaml.JSON_SCHEMA })?.workflows?.[workflow];
  const env = config?.environment;
  const scripts = config?.scripts?.map(step => step.script).join('\n') || '';
  if (!/^\s*node scripts\/build-info\.cjs\s*$/m.test(scripts)) {
    throw new Error('Оновіть нумерацію збірок у planit-ios-dev.');
  }
  if (!scripts.includes('CFBundleIcons.CFBundleAlternateIcons')) {
    throw new Error('У planit-ios-dev бракує перевірки іконок у підписаній збірці.');
  }
  if (env?.vars?.EXPO_PUBLIC_FIREBASE_PROJECT_ID !== FIREBASE_DEVELOPMENT_PROJECT_ID
    || env.vars.PLANIT_BUILD_PLATFORM !== 'ios'
    || env.vars.GOOGLE_SERVICE_INFO_PLIST !== './GoogleService-Info.dev.plist'
    || env.vars.EXPO_PUBLIC_FORCE_TEST_ADS !== 'true'
    || env.ios_signing?.distribution_type !== 'ad_hoc'
    || env.ios_signing.bundle_identifier !== 'com.artomk.planit'
    || env.groups?.length !== 1 || env.groups[0] !== 'planit_ios_dev'
    || !/^\s*xcode-project build-ipa .*--config Debug\s*$/m.test(scripts)
    || scripts.includes('--config Release') || !config.artifacts?.some(pattern => pattern.endsWith('.ipa'))
    || config.publishing || config.triggering) {
    throw new Error('Перевірте підпис, Debug, групу та Firebase у planit-ios-dev. Запуск зупинено.');
  }
}

async function check(branch, expected) {
  const sha = head(branch);
  if (expected && expected !== sha) throw new Error('SHA гілки змінився. Перевірте новий коміт перед запуском.');
  const raw = 'https://raw.githubusercontent.com/ArtomkDev/PlanIt/' + sha + '/';
  async function file(name) {
    const response = await fetch(raw + name, { redirect: 'error', signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error('GitHub не повернув ' + name + ' (HTTP ' + response.status + ').');
    return response.text();
  }
  const [source, manifest, lockfile, config, plugin, catalog] = await Promise.all([
    file('codemagic.yaml'), file('package.json'), file('package-lock.json'),
    file('app.config.js'), file('plugins/withIosAppStoreCompliance.js'), file('src/config/appIcons.cjs'),
  ]);
  verifyWorkflow(source);
  const pkg = JSON.parse(manifest);
  const packages = JSON.parse(lockfile).packages;
  const appCheck = '@react-native-firebase/app-check';
  const installed = ['expo-dev-client', '@react-native-firebase/app', appCheck].every(name =>
    pkg.dependencies?.[name] && pkg.dependencies[name] === packages?.['']?.dependencies?.[name]
    && packages['node_modules/' + name]?.version);
  if (!installed || !config.includes(appCheck) || !config.includes('./plugins/withIosAppStoreCompliance')
    || !plugin.includes('RNFBAppCheckModule.sharedInstance()')) {
    throw new Error('У гілці бракує Expo Dev Client або Firebase App Check. Перевірте нативні зміни.');
  }
  // Metro serves local JS to the client built from this remote commit. Never execute downloaded config.
  const names = new Set(Array.from(catalog.matchAll(/\bnativeName\s*:\s*['"](\w+)['"]/g), match => match[1]));
  const missing = APP_ICONS.map(icon => icon.nativeName).filter(name => name && !names.has(name));
  if (missing.length) {
    throw new Error('У гілці бракує іконок PlanIt (' + missing.join(', ') + '). Оновіть каталог і ресурси перед збіркою.');
  }
  if (!config.includes('./plugins/withAlternateAppIcons')) {
    throw new Error('Підключіть withAlternateAppIcons у конфігурації Expo.');
  }
  console.log('PlanIt', pkg.version, workflow, FIREBASE_DEVELOPMENT_PROJECT_ID, 'Debug · ad hoc');
  console.log(repository + '/commit/' + sha);
  console.log('Джерело збірки на GitHub', branch, sha);
  return { sha, version: pkg.version };
}

async function api(endpoint, body) {
  const token = process.env.CM_API_TOKEN?.trim();
  if (!token) throw new Error('CM_API_TOKEN відсутній. Відкрийте ' + appUrl + ' у Chrome. Див. docs/IOS_DEV_CODEMAGIC.md');
  const response = await fetch('https://codemagic.io/api/v3/' + endpoint, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(30_000),
    headers: { 'x-auth-token': token, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error('Codemagic HTTP ' + response.status + '. Перевірте доступ і стан збірок у ' + appUrl);
  try {
    return (await response.json()).data;
  } catch {
    throw new Error('Некоректна відповідь Codemagic.');
  }
}

async function builds(branch) {
  const app = await api('apps/' + appId);
  if (app?.id !== appId || !idPattern.test(app.team_id) || app.archived
    || app.repository?.url?.replace(/(\.git)?\/?$/, '').toLowerCase() !== repository.toLowerCase()) {
    throw new Error('Перевірте відповідність застосунку PlanIt і репозиторію GitHub у Codemagic.');
  }
  const query = new URLSearchParams({ app_id: appId, workflow_id: workflow });
  if (branch) {
    query.set('branch', branch);
    query.set('status', 'building');
  }
  const list = await api('teams/' + app.team_id + '/builds?' + query);
  if (!Array.isArray(list)) throw new Error('Не вдалося перевірити список збірок.');
  return list;
}

function show(build) {
  if (!idPattern.test(build?.id) || build.app_id !== appId || build.workflow?.id !== workflow
    || build.workflow.source !== 'file') {
    throw new Error('Це не збірка PlanIt iOS Dev Client.');
  }
  console.log('#' + build.index, build.status, build.branch, build.commit?.hash || 'SHA ще невідомий');
  console.log(appUrl + '/build/' + build.id);
  if (build.status === 'finished') {
    const ipa = build.artifacts?.some(item => item.name.endsWith('.ipa'));
    console.log(ipa ? 'IPA доступний' : 'Файл IPA відсутній');
    return ipa;
  }
  return !['failed', 'timeout', 'canceled', 'skipped'].includes(build.status);
}

async function start(branch, sha, version) {
  const active = await builds(branch);
  if (active.length) {
    console.log('Гілка вже має активну збірку. Нову не запущено.');
    active.forEach(show);
    return;
  }
  if (head(branch) !== sha) throw new Error('Гілка змінилася перед запуском. Повторіть перевірку.');
  const { number } = registry.reserveBuild('ios', version);
  let id;
  try {
    const created = await api('apps/' + appId + '/builds', {
      workflow_id: workflow, branch, environment: { variables: { PLANIT_BUILD_NUMBER: String(number) } },
    });
    id = created?.id;
    if (!idPattern.test(id)) throw new Error('Немає ID збірки.');
  } catch (error) {
    throw new Error(error.message + ' Перед повторним запуском перевірте npm run ios:dev -- recent.');
  }
  console.log('Codemagic прийняв запит.', appUrl + '/build/' + id);
  console.log('npm run ios:dev -- status', id, sha);
}

async function main(args) {
  const [command, value, sha] = args;
  if (command === '--help' && args.length === 1) {
    console.log(usage);
  } else if (!args.length) {
    console.log(usage);
    console.log('Гілки на GitHub');
    for (const [hash, name] of branches()) console.log(name, hash);
  } else if (command === 'recent' && args.length === 1) {
    const recent = await builds();
    if (!recent.length) console.log('Збірок iOS Dev ще немає.');
    recent.slice(0, 5).forEach(show);
  } else if (command === 'status' && idPattern.test(value)
    && (args.length === 2 || (args.length === 3 && shaPattern.test(sha)))) {
    const build = await api('builds/' + value);
    const ok = show(build);
    if (sha && (build.commit?.hash || build.status === 'finished') && build.commit?.hash !== sha) {
      throw new Error('Не вдалося підтвердити SHA збірки. Перевірте коміт у Codemagic.');
    }
    if (!ok) throw new Error('Збірка не створила готовий IPA. Перевірте журнал Codemagic.');
  } else if (command === 'prepare' && args.length === 2 && devBranch(value)) {
    prepare(value);
  } else if (command === 'check' && args.length === 2 && devBranch(value)) {
    console.log('Після перевірки коду запустіть npm run ios:dev -- start', value, (await check(value)).sha);
  } else if (command === 'start' && args.length === 3 && devBranch(value) && shaPattern.test(sha)) {
    const { version } = await check(value, sha);
    await start(value, sha, version);
  } else {
    throw new Error(usage);
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { main, verifyWorkflow };
