const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const { setTestTimeZone } = require('./testTimeZone.cjs');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;
const compiled = new Map();
function load(relative, mocks) {
  const source = path.resolve(__dirname, '../src', relative);
  const filename = fs.existsSync(source + '.jsx') ? source + '.jsx' : require.resolve(source);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name === 'expo-crypto') return { randomUUID };
    if (name === 'expo-constants') return { sessionId: 'first-launch' };
    if (name === 'expo') return { requireOptionalNativeModule: () => null };
    return name.startsWith('.') ? load(path.resolve(path.dirname(filename), name), mocks) : original(name);
  };
  if (!compiled.has(filename)) compiled.set(filename, babel.transformFileSync(filename).code);
  mod._compile(compiled.get(filename), filename);
  return mod.exports;
}

function nativeSpeech(dictateWithContext) {
  const speech = { dictateWithContext, addListener: () => ({ remove() {} }), cancel() {} };
  return { requireOptionalNativeModule: name => name === 'PlanItSpeech' ? speech : null };
}
const quota = { limit: 3, used: 0, resetAt: null };
const drafts = [{ text: 'Read chapter two', date: '2026-12-18' }, { text: 'Finish lab', date: null }];
const authUser = { uid: 'user', emailVerified: true, getIdToken: async () => 'identity' };

test('personal assistant allowances accept bonuses and unlimited usage without increasing plan or Free edition caps', async t => {
  const service = orbitEnabled => load('services/taskAssistantService.js', {
    '../config/storeEdition.cjs': { orbitEnabled },
    '../config/firebase': { auth: { currentUser: authUser }, app: { options: { projectId: 'planit-hub' } } },
    '../config/scheduleRecognition': { taskAssistantEnabled: true },
    './accountAccessService': { getAccountRequestHeaders: async () => ({}) },
  });
  const { requestTaskAssistant } = service(true);
  const signal = new AbortController().signal;
  const command = { text: 'Read', adult: true, consent: true };
  const limits = { free: 3, premium: 100 };
  const resetAt = Date.now() + 60_000;
  const unlimited = { used: 115, limit: null, resetAt, limits };
  const bonus = { used: 101, limit: 110, resetAt, limits, bonusUntil: Date.now() + 30_000 };
  let balance;
  const fetch = t.mock.method(global, 'fetch', async () => Response.json({ quota: balance, tasks: drafts }));
  for (balance of [unlimited, bonus]) {
    assert.deepEqual((await requestTaskAssistant('user', signal)).quota, balance);
    assert.deepEqual((await requestTaskAssistant('user', signal, command)).quota, balance);
  }
  for (balance of [{ ...bonus, limit: 111 }, { ...bonus, used: 111 }, { ...bonus, bonusUntil: 'tomorrow' },
    { ...bonus, limits: { ...limits, premium: 101 } }, { ...unlimited, used: -1 }, { ...unlimited, limit: undefined }]) {
    await assert.rejects(requestTaskAssistant('user', signal), /unavailable/);
  }
  const free = service(false);
  for (balance of [unlimited, bonus]) {
    const before = fetch.mock.callCount();
    await assert.rejects(free.requestTaskAssistant('user', signal, command), error =>
      error.message === 'exhausted' && error.quota.limit === limits.free && error.quota.used === limits.free);
    assert.equal(fetch.mock.callCount(), before + 1);
    assert.deepEqual(JSON.parse(fetch.mock.calls.at(-1).arguments[1].body), { action: 'quota' });
  }
});

test('assistant diagnostics separate transport, HTTP, validation and timeout errors without recording chats', async t => {
  const log = [];
  const { requestTaskAssistant, assistantQuota } = load('services/taskAssistantService.js', {
    '../utils/appLog': { recordLog: (...args) => log.push(args) },
    '../config/firebase': { auth: { currentUser: authUser }, app: { options: { projectId: 'planit-hub' } } },
    '../config/scheduleRecognition': { taskAssistantEnabled: true },
    './accountAccessService': { getAccountRequestHeaders: async () => ({ Authorization: 'private' }) },
  });
  const command = { messages: ['Private homework'], adult: true, consent: true, requestId: 'private-id' };
  const controller = new AbortController();
  const send = () => requestTaskAssistant('user', controller.signal, command);
  const responses = [
    Response.json({ error: 'invalid' }, { status: 400 }), Response.json({ quota, tasks: drafts }),
    Response.json({ error: 'busy', quota }, { status: 429 }),
    Response.json({ error: 'private message' }, { status: 500 }),
    Response.json({ quota, tasks: [] }),
    new Response('private message', { status: 502 }),
  ];
  t.mock.method(global, 'fetch', async () => {
    if (responses.length) return responses.shift();
    throw new TypeError('private URL');
  });
  await send();
  await assert.rejects(send(), { message: 'busy', status: 429, quota });
  await assert.rejects(send(), /private message/);
  await assert.rejects(send(), /unavailable/);
  await assert.rejects(send(), SyntaxError);
  await assert.rejects(send(), /private URL/);
  controller.abort();
  await assert.rejects(send(), /verification/);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const check = assistantQuota.load('user', false);
  t.mock.timers.tick(15_000);
  await check;
  assert.deepEqual(log.map(([level, label, { durationMs, ...data }]) => {
    assert.ok(Number.isFinite(durationMs));
    return [level, label, data];
  }), [
    ['info', 'AI assistant draft completed', { status: 200, attempts: 2 }],
    ['error', 'AI assistant draft failed', { stage: 'http', code: 'busy', status: 429 }],
    ['error', 'AI assistant draft failed', { stage: 'http', code: 'unknown', status: 500 }],
    ['error', 'AI assistant draft failed', { stage: 'response', code: 'unavailable', status: 200 }],
    ['error', 'AI assistant draft failed', { stage: 'http', code: 'invalid_json', status: 502 }],
    ['error', 'AI assistant draft failed', { stage: 'network', code: 'network' }],
    ['error', 'AI assistant quota failed', { stage: 'verification', code: 'timeout' }],
  ]);
});

test('flag, App Check, consent, private fields, account changes and invalid responses', async t => {
  for (const key of ['EXPO_PUBLIC_TASK_ASSISTANT', 'EXPO_PUBLIC_RECOGNITION_RECAPTCHA_KEY']) {
    const saved = process.env[key];
    t.after(() => {
      if (saved === undefined) delete process.env[key];
      else process.env[key] = saved;
    });
  }
  const auth = { currentUser: authUser };
  const service = site => {
    process.env.EXPO_PUBLIC_RECOGNITION_RECAPTCHA_KEY = site;
    return load('services/taskAssistantService.js', {
      'react-native': { Platform: { OS: 'web' } },
      '../config/firebase': { auth, app: { options: { projectId: 'dev' } } },
      './recognitionAppCheck': { getRecognitionToken: async () => 'app-check' },
    });
  };
  const signal = new AbortController().signal;
  const calls = [];
  let tasks = drafts;
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.match(url, /cloudfunctions\.net\/taskAssistant$/);
    assert.equal(options.headers.Authorization, 'Bearer identity');
    assert.equal(options.headers['X-Firebase-AppCheck'], 'app-check');
    calls.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ tasks, quota, reported: true }) };
  });
  process.env.EXPO_PUBLIC_TASK_ASSISTANT = 'false';
  await assert.rejects(service('site').requestTaskAssistant('user', signal), /unavailable/);
  process.env.EXPO_PUBLIC_TASK_ASSISTANT = 'true';
  assert.equal(service('').taskAssistantEnabled, false);
  const { requestTaskAssistant, reportTaskDraft } = service('site');
  const command = { text: 'Read and finish my lab', adult: true, consent: true, schedule: { name: 'Private' } };
  for (const invalid of [{ consent: false }, { adult: false }, { text: 'student@mail.com' }]) {
    await assert.rejects(requestTaskAssistant('user', signal, { ...command, ...invalid }), /rejected/);
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(await requestTaskAssistant('user', signal), { quota });
  assert.deepEqual(calls[0], { action: 'quota' });
  const result = await requestTaskAssistant('user', signal, command);
  assert.equal(calls[1].schedule, undefined);
  assert.equal(calls[1].consent, 'task-drafts-v1');
  assert.equal(result.tasks[1].date, calls[1].today);
  assert.equal(result.tasks[0].dateIsDefault, false);
  assert.equal(result.tasks[1].dateIsDefault, true);
  await reportTaskDraft('user', signal, result.requestId);
  assert.deepEqual(calls[2], { action: 'report', requestId: calls[1].requestId });
  tasks = [{ text: 'Bad schedule', date: '2026-02-29' }];
  await assert.rejects(requestTaskAssistant('user', signal, command), /unavailable/);
  const pending = requestTaskAssistant('user', signal, command);
  auth.currentUser = null;
  await assert.rejects(pending, /verification/);
  assert.equal(calls.length, 4);
});

test('chat forwards only bounded message context, keeps the named class, and negotiates older servers', async t => {
  const { requestTaskAssistant } = load('services/taskAssistantService.js', {
    '../config/firebase': { auth: { currentUser: authUser }, app: { options: { projectId: 'planit-hub' } } },
    '../config/scheduleRecognition': { taskAssistantEnabled: true },
    './accountAccessService': { getAccountRequestHeaders: async () => ({}) },
  });
  const calls = [];
  const item = { operation: 'addClass', text: 'Physics', date: null, start: null, end: null,
    previousStart: null, room: null, subjectName: 'Physics' };
  t.mock.method(global, 'fetch', async (_, options) => {
    calls.push(JSON.parse(options.body));
    if (calls.length === 2) return { status: 400, ok: false, json: async () => ({ error: 'invalid' }) };
    return { ok: true, json: async () => ({ quota, tasks: [item], revisesDraft: true }) };
  });
  const entry = { text: 'Put physics on Monday', today: '2026-12-16', state: 'draft' };
  const command = { messages: ['In the morning'], replyLanguage: 'en', adult: true, consent: true,
    context: [{ ...entry, chatId: 'private', draft: 'edited privately' }] };
  const send = patch => requestTaskAssistant('user', new AbortController().signal, { ...command, ...patch });
  const result = await send();
  assert.equal(result.tasks[0].subjectName, 'Physics');
  assert.equal(result.revisesDraft, true);
  assert.deepEqual(calls[0].context, [entry]);
  assert.equal(calls[0].consent, 'task-chat-v3');
  assert.equal(calls[0].replyLanguage, 'en');
  await send();
  const { context, replyLanguage, ...rest } = calls[1];
  assert.deepEqual(calls[2], { ...rest, consent: 'task-drafts-v1' });
  const history = Array.from({ length: 12 }, (_, i) => ({ ...entry, text: ('Chapter ' + i).padEnd(500, '.') }));
  await send({ context: history });
  assert.deepEqual(calls[3].context, history);
  await send({ contextConsent: 'task-chat-v2' });
  assert.equal(calls[4].consent, 'task-chat-v2');
  for (const patch of [{ mode: 'demo' }, { context: [...history, ...history] },
    { context: history, contextConsent: 'task-chat-v2' },
    { context: [{ ...entry, text: 'name@example.com' }] }]) await assert.rejects(send(patch), /rejected/);
  assert.equal(calls.length, 5);
});

test('schedule styling accepts style-only replies and the 0.3.1 compatibility fields', async t => {
  const { requestTaskAssistant } = load('services/taskAssistantService.js', {
    '../config/firebase': { auth: { currentUser: authUser }, app: { options: { projectId: 'planit-hub' } } },
    '../config/scheduleRecognition': { taskAssistantEnabled: true },
    './accountAccessService': { getAccountRequestHeaders: async () => ({}) },
  });
  const styles = [{ subject: 'Фізика', icon: 'physics', tone: 'indigo', picture: 'rocket' }];
  let item = { operation: 'styleClasses', styles, subjectName: null, subjectMention: null };
  t.mock.method(global, 'fetch', async () => ({ ok: true, json: async () => ({ quota, tasks: [item] }) }));
  const send = () => requestTaskAssistant('user', new AbortController().signal, {
    messages: ['Прикрась мій розклад'], subjects: ['Фізика'], appLanguage: 'uk', adult: true, consent: true,
  });
  const expected = [{ operation: 'styleClasses', text: '', styles }];
  assert.deepEqual((await send()).tasks, expected);
  item = { ...item, text: 'Фізика', date: null };
  assert.deepEqual((await send()).tasks, expected);
  const mix = { color: 0, gradient: 0, picture: 0, icons: 100 };
  item = { ...item, mix };
  assert.deepEqual((await send()).tasks, [{ ...expected[0], mix }]);
  for (const invalid of [{ ...mix, icons: -1 }, { ...mix, color: 50, picture: 51 }, {}, null]) {
    item = { ...item, mix: invalid };
    await assert.rejects(send(), /unavailable/);
  }
  for (const invalid of [[], [null], [{ ...styles[0], icon: 'unknown' }], [{ ...styles[0], tone: 'unknown' }]]) {
    item = { operation: 'styleClasses', styles: invalid };
    await assert.rejects(send(), /unavailable/);
  }
});

test('the chat opts into task details, room and relative time commands and rejects malformed updates', async t => {
  const { requestTaskAssistant } = load('services/taskAssistantService.js', {
    '../config/firebase': { auth: { currentUser: authUser }, app: { options: { projectId: 'planit-hub' } } },
    '../config/scheduleRecognition': { taskAssistantEnabled: true },
    './accountAccessService': { getAccountRequestHeaders: async () => ({}) },
  });
  const command = { messages: ['Reopen “Report”', 'Move math to room 204', 'Shift physics 15 minutes earlier'],
    today: '2026-12-16', adult: true, consent: true };
  const status = { operation: 'updateTask', target: 'Report', completed: false,
    estimatedMinutes: null, difficulty: null, priority: null };
  const room = { operation: 'changeRoom', text: 'Math', date: null, previousStart: null, room: '204', scope: 'once' };
  const shift = { operation: 'shiftClass', text: 'Physics', date: '2026-12-17',
    previousStart: '10:00', shiftMinutes: -15, scope: 'regular' };
  let tasks = [status, room, shift];
  const calls = [];
  t.mock.method(global, 'fetch', async (_, options) => {
    calls.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ quota, tasks }) };
  });
  const send = () => requestTaskAssistant('user', new AbortController().signal, command);
  const result = await send();
  assert.equal(calls[0].updates, true);
  assert.deepEqual(result.tasks, [
    { operation: 'updateTask', target: 'Report', text: 'Report', changes: { completed: false } },
    { ...room, start: null, end: null },
    { ...shift, start: null, end: null, room: null },
  ]);
  for (const invalid of [
    { ...status, completed: null }, { ...status, completed: 'false' }, { ...status, target: ' ' },
    { ...status, priority: 'important' }, { ...status, estimatedMinutes: 300 }, { ...status, difficulty: 'max' },
    { ...shift, shiftMinutes: 0 }, { ...shift, shiftMinutes: 5.5 }, { ...shift, shiftMinutes: -721 },
    { ...room, room: null }, { ...room, room: 'someone@example.com' }, { ...room, scope: 'forever' },
  ]) {
    tasks = [invalid];
    await assert.rejects(send(), /unavailable/);
  }
  tasks = drafts;
  await requestTaskAssistant('user', new AbortController().signal, { ...command, updates: false });
  assert.equal(calls.at(-1).updates, undefined);
});

test('class picture requests fall back to the catalog supported by the server', async t => {
  const { requestTaskAssistant } = load('services/taskAssistantService.js', {
    '../config/firebase': { auth: { currentUser: authUser }, app: { options: { projectId: 'planit-hub' } } },
    '../config/scheduleRecognition': { taskAssistantEnabled: true },
    './accountAccessService': { getAccountRequestHeaders: async () => ({}) },
  });
  const requests = [];
  let supported = 3;
  t.mock.method(global, 'fetch', async (_, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    const version = body.pictureCatalog ?? (body.characterPictures ? 2 : 1);
    if (version > supported) return { ok: false, status: 400, json: async () => ({ error: 'invalid' }) };
    const picture = version === 3 ? 'stargazer' : version === 2 ? 'orbiStars' : 'rocket';
    const styles = [{ subject: 'Астрономія', icon: 'physics', tone: 'indigo', picture }];
    return { ok: true, json: async () => ({ quota, tasks: [{ operation: 'styleClasses', styles }] }) };
  });
  const send = () => requestTaskAssistant('user', new AbortController().signal, {
    messages: ['Прикрась розклад малюнками'], subjects: ['Астрономія'], appLanguage: 'uk', adult: true, consent: true,
  });
  assert.equal((await send()).tasks[0].styles[0].picture, 'stargazer');
  supported = 2;
  assert.equal((await send()).tasks[0].styles[0].picture, 'orbiStars');
  supported = 1;
  assert.equal((await send()).tasks[0].styles[0].picture, 'rocket');
  assert.deepEqual(requests.map(body => body.pictureCatalog ?? (body.characterPictures ? 2 : 1)), [3, 3, 3, 2, 3, 3, 2, 1]);
  assert.deepEqual(requests[1], { ...requests[2], updates: true });
  assert.deepEqual(requests[4], { ...requests[5], updates: true });
  assert.deepEqual(requests[5], { ...requests[7], pictureCatalog: 3 });
  assert.deepEqual(requests[6], { ...requests[7], characterPictures: true });
});

test('the chat sends the app language, preserves localized subject fields and validates them', async t => {
  const { requestTaskAssistant } = load('services/taskAssistantService.js', {
    'react-native': { Platform: { OS: 'web' } },
    '../config/firebase': { auth: { currentUser: authUser }, app: { options: { projectId: 'dev' } } },
    '../config/scheduleRecognition': { taskAssistantEnabled: true },
    './recognitionAppCheck': { getRecognitionToken: async () => 'token' },
  });
  const item = { text: 'Зробити ДЗ з географії', subjectName: 'Географія', subjectMention: 'географии',
    operation: 'create', date: null, target: null, priority: 'normal', estimatedMinutes: 20, difficulty: 'easy', subtasks: [] };
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(JSON.parse(options.body).appLanguage, 'uk');
    return { ok: true, json: async () => ({ quota, tasks: [item] }) };
  });
  const send = () => requestTaskAssistant('user', new AbortController().signal, {
    adult: true, consent: true, messages: ['Сделать ДЗ по географии'], appLanguage: 'uk',
  });
  const result = await send();
  assert.equal(result.tasks[0].subjectName, 'Географія');
  assert.equal(result.tasks[0].subjectMention, 'географии');
  item.subjectName = 'a'.repeat(81);
  await assert.rejects(send(), /unavailable/);
});

test('a named addClass can use the expanded subject from text when the nickname is in the current message', async t => {
  const { requestTaskAssistant } = load('services/taskAssistantService.js', {
    '../config/firebase': { auth: { currentUser: authUser }, app: { options: { projectId: 'planit-hub' } } },
    '../config/scheduleRecognition': { taskAssistantEnabled: true },
    './accountAccessService': { getAccountRequestHeaders: async () => ({}) },
  });
  const { prepareClassDraft, reviewClassDrafts } = load('utils/assistantClasses.js', {});
  const message = 'Постав матешу на понеділок пж, з 10 по 13';
  const item = { operation: 'addClass', text: 'Математика', subjectName: null, subjectMention: 'матешу',
    date: '2026-12-21', start: '10:00', end: '13:00', previousStart: null, room: null };
  let reply;
  t.mock.method(global, 'fetch', async () => ({ ok: true, json: async () => ({ quota, tasks: [reply] }) }));
  const send = async (patch = {}, text = message) => {
    reply = { ...item, ...patch };
    const result = await requestTaskAssistant('user', new AbortController().signal, {
      adult: true, consent: true, messages: [text], appLanguage: 'uk', subjects: ['Хімія'],
    });
    return result.tasks[0];
  };
  const schedule = { ...studio, subjects: [{ id: 'chemistry', name: 'Хімія' }], schedule: Array.from({ length: 7 }, () => ({})) };
  const draft = prepareClassDraft(await send(), schedule);
  assert.equal(draft.createSubject, true);
  const { next } = reviewClassDrafts(schedule, [draft]);
  assert.deepEqual(next.subjects.map(subject => subject.name), ['Хімія', 'Математика']);
  assert.equal(next.dateLessons[0].lessons[0].subjectId, next.subjects[1].id);
  for (const patch of [{ operation: 'changeTime' }, { subjectMention: null }, { subjectMention: 'мат' },
    { text: 'Заняття' }, { text: 'Add a class' }, { text: 'а'.repeat(81) }]) {
    assert.equal((await send(patch)).subjectName, undefined);
  }
  assert.equal((await send({ subjectMention: 'пару' }, 'Постав пару на понеділок')).subjectName, undefined);
  await assert.rejects(send({ text: 'name@example.com' }), /unavailable/);
});

test('only a description of each file leaves the device, and a reply may answer with file summaries alone', async t => {
  const { requestTaskAssistant } = load('services/taskAssistantService.js', {
    'react-native': { Platform: { OS: 'web' } },
    '../config/firebase': { auth: { currentUser: authUser }, app: { options: { projectId: 'dev' } } },
    '../config/scheduleRecognition': { taskAssistantEnabled: true },
    './recognitionAppCheck': { getRecognitionToken: async () => 'token' },
  });
  const bodies = [];
  let reply;
  t.mock.method(global, 'fetch', async (url, options) => {
    bodies.push(JSON.parse(options.body));
    return { ok: true, json: async () => reply };
  });
  const library = { id: 'lab', name: 'lab3.pdf', mimeType: 'application/pdf', size: 1200, storageMode: 'local' };
  const file = { id: 'lab', message: 1, kind: 'pdf', name: 'lab3 teacher@school.ua.pdf', size: 1200, pages: 3, timetable: true,
    excerpt: 'Lab 3. Ask teacher@school.ua or +380 50 123 45 67.', file: library };
  const command = { adult: true, consent: true, messages: ['Physics lab', ''], appLanguage: 'en', files: [file] };
  const send = () => requestTaskAssistant('user', new AbortController().signal, command);
  reply = { quota, tasks: [], files: [{ ref: 'f1', summary: 'Lab 3 instructions.' }, { ref: 'f2', summary: 'Unknown.' },
    { ref: 'f1', summary: 'Write to teacher@school.ua' }] };
  const result = await send();
  assert.deepEqual(bodies[0].files, [{ ref: 'f1', message: 1, kind: 'pdf', name: 'lab3 …', size: 1200, pages: 3,
    timetable: true, excerpt: 'Lab 3. Ask … or … .' }]);
  assert.deepEqual(bodies[0].messages, ['Physics lab', '']);
  assert.deepEqual(result.tasks, []);
  assert.deepEqual(result.files, [{ ref: 'f1', summary: 'Lab 3 instructions.' }]);

  reply = { quota, tasks: [
    { text: 'Lab 3', date: null, operation: 'create', target: null, priority: 'normal', difficulty: 'normal',
      estimatedMinutes: 60, subtasks: [], files: ['f1'] },
    { text: 'Physics', date: null, subjectName: 'Physics', subjectMention: null, operation: 'attachToClass', files: ['f1'] },
  ] };
  const placed = await send();
  assert.deepEqual(placed.tasks.map(task => [task.operation, task.files]), [['create', ['f1']], ['attachToClass', ['f1']]]);
  assert.deepEqual(placed.files, []);
  for (const files of [[], ['f2'], ['f1', 'f1']]) {
    reply = { quota, tasks: [{ text: 'Week', date: null, operation: 'importSchedule', files }] };
    await assert.rejects(send(), /unavailable/);
  }
  reply = { quota, tasks: [] };
  await assert.rejects(send(), /unavailable/, 'an empty reply without summaries is not an answer');

  const calls = bodies.length;
  for (const invalid of [
    { messages: ['Physics lab', ''], files: [{ ...file, message: 0 }] },
    { files: [{ ...file, message: 2 }] },
    { files: [{ ...file, kind: 'binary' }] },
    { files: Array.from({ length: 6 }, (_, index) => ({ ...file, id: 'f' + index, file: { ...library, id: 'f' + index } })) },
    { mode: 'demo' },
    { messages: undefined, text: 'Physics lab' },
  ]) await assert.rejects(requestTaskAssistant('user', new AbortController().signal, { ...command, ...invalid }), /rejected|unavailable/);
  assert.equal(bodies.length, calls);
});

test('files are read on the device: text, office documents, archives, scans and recordings', async t => {
  const { zipSync, strToU8 } = require('fflate');
  const readLocalSchedule = t.mock.fn(async ([source]) => source.photo ? { text: 'Mon 08:30 Physics' } : { text: 'Page text', pages: 12 });
  const reader = load('services/assistantFileReader.js', {
    'react-native': { Platform: { OS: 'web' } },
    'expo-file-system': {}, 'expo-file-system/legacy': {},
    './attachmentService': { ensureLocalAttachment: async file => ({ ...file, localUri: 'blob:' + file.id }) },
    './recognition/localSchedule': { readLocalSchedule },
  });
  const signal = new AbortController().signal;
  const read = (name, mimeType, bytes, extra) => reader.analyzeAssistantFile({ name, mimeType, size: bytes.length,
    file: new Blob([bytes]), ...extra }, { signal, setJob() {} });
  const docx = zipSync({
    'word/document.xml': strToU8('<w:document><w:p><w:r><w:t>Lab 3 &amp; report</w:t></w:r></w:p><w:p><w:t>Due Friday.'
      + ' Mail me@school.ua</w:t></w:p></w:document>'),
    'word/media/image1.png': new Uint8Array(10),
  });
  assert.deepEqual(await read('lab.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', docx),
    { kind: 'document', excerpt: 'Lab 3 & report\nDue Friday. Mail …' });
  const slides = zipSync({ 'ppt/slides/slide10.xml': strToU8('<a:p><a:t>Ten</a:t></a:p>'),
    'ppt/slides/slide2.xml': strToU8('<a:p><a:t>Two</a:t></a:p>') });
  assert.equal((await read('s.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', slides)).excerpt,
    'Two\nTen');
  const archive = zipSync({ 'lab/': new Uint8Array(0), 'lab/report.docx': new Uint8Array(4), '__MACOSX/x': new Uint8Array(1) });
  assert.deepEqual(await read('lab.zip', 'application/zip', archive), { kind: 'archive', excerpt: 'lab/report.docx' });
  const long = strToU8('Monday 08:30 Maths\nTuesday 10:00 Physics\n12:00 Art\n14:00 Music\n' + 'x'.repeat(3000));
  const text = await read('rozklad.txt', 'text/plain', long);
  assert.equal(text.excerpt.length, 1500);
  assert.equal(text.truncated, true);
  assert.equal(text.timetable, undefined, 'only photos and documents can become a schedule');
  assert.deepEqual(await read('scan.png', 'image/png', new Uint8Array(8)), { kind: 'image', excerpt: 'Mon 08:30 Physics' });
  assert.deepEqual(await read('book.pdf', 'application/pdf', new Uint8Array(8)), { kind: 'pdf', excerpt: 'Page text', pages: 12 });
  assert.deepEqual(await read('broken.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    new Uint8Array(8)), { kind: 'document' }, 'an unreadable file keeps only its name, type and size');
  readLocalSchedule.mock.mockImplementation(async () => { throw new Error('size'); });
  assert.deepEqual(await read('huge.pdf', 'application/pdf', new Uint8Array(8)), { kind: 'pdf' });
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(reader.analyzeAssistantFile({ name: 'a.pdf', mimeType: 'application/pdf', size: 8, file: new Blob(['x']) },
    { signal: aborted.signal, setJob() {} }), /aborted/);

  const { looksLikeTimetable } = load('utils/assistantFiles.js', {});
  assert.equal(looksLikeTimetable('Понеділок 08:30 Фізика 10:00 Хімія\nВівторок 08:30 Алгебра 10:00 Право'), true);
  assert.equal(looksLikeTimetable('Лабораторна робота 3, здати до 12:00'), false);
  assert.equal(looksLikeTimetable('08:30 Physics 10:10 Maths', 'Розклад 2 курс.jpg'), true);
});

test('cancelling during App Check releases the assistant even when verification never finishes', async t => {
  const started = Promise.withResolvers();
  const { requestTaskAssistant } = load('services/taskAssistantService.js', {
    'react-native': { Platform: { OS: 'web' } },
    '../config/firebase': { auth: { currentUser: authUser }, app: { options: { projectId: 'dev' } } },
    '../config/scheduleRecognition': { taskAssistantEnabled: true },
    './recognitionAppCheck': { getRecognitionToken: () => { started.resolve(); return new Promise(() => {}); } },
  });
  const fetch = t.mock.method(global, 'fetch', () => assert.fail('Request should not reach Firebase'));
  const controller = new AbortController();
  const pending = requestTaskAssistant('user', controller.signal);
  await started.promise;
  controller.abort();
  await assert.rejects(pending, /verification/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('Dev clients require server confirmation, send an explicit mode and never retry a demo live', async t => {
  const previous = process.env.EXPO_PUBLIC_PREMIUM_SANDBOX;
  process.env.EXPO_PUBLIC_PREMIUM_SANDBOX = 'true';
  t.after(() => {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_PREMIUM_SANDBOX;
    else process.env.EXPO_PUBLIC_PREMIUM_SANDBOX = previous;
  });
  const { requestTaskAssistant } = load('services/taskAssistantService.js', {
    'react-native': { Platform: { OS: 'web' } },
    '../config/firebase': { auth: { currentUser: authUser }, app: { options: { projectId: 'planitflow-dev' } } },
    '../config/scheduleRecognition': { taskAssistantEnabled: true, recognitionDevProject: true },
    './recognitionAppCheck': { getRecognitionToken: async () => 'app-check' },
  });
  const modes = [];
  let sandbox = false;
  t.mock.method(global, 'fetch', async (url, options) => {
    const { mode, action } = JSON.parse(options.body);
    if (action === 'draft') modes.push(mode);
    return { ok: mode !== 'demo' || modes.length > 1, json: async () => ({ quota, sandbox, tasks: drafts }) };
  });
  const request = command => requestTaskAssistant('user', new AbortController().signal, command);
  await assert.rejects(request(), /unavailable/);
  sandbox = true;
  assert.deepEqual(await request(), { quota, sandbox: true });
  const command = { text: 'Study', adult: true, consent: true };
  await assert.rejects(request(command), /unavailable/);
  await assert.rejects(request({ ...command, mode: 'demo' }), /unavailable/);
  assert.deepEqual(modes, ['demo']);
  await request({ ...command, mode: 'live' });
  assert.deepEqual(modes, ['demo', 'live']);
  const demo = await request({ ...command, mode: 'demo' });
  assert.equal(demo.tasks[0].dateIsDefault, true);
});

test('older chat servers can reject appLanguage without losing live mode or reissuing an accepted request', async t => {
  let token = 0;
  const { requestTaskAssistant } = load('services/taskAssistantService.js', {
    'react-native': { Platform: { OS: 'ios' } },
    '../config/firebase': { auth: { currentUser: authUser }, app: { options: { projectId: 'planitflow-dev' } } },
    '../config/scheduleRecognition': { taskAssistantEnabled: true, recognitionDevProject: true },
    './recognitionAppCheck': { getRecognitionToken: async () => 'token-' + ++token },
  });
  const calls = [];
  let status = 400;
  t.mock.method(global, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    assert.equal(options.headers['X-Firebase-AppCheck'], 'token-' + calls.length);
    if (body.appLanguage) return { ok: false, status, json: async () => ({ error: 'invalid' }) };
    return { ok: true, json: async () => ({ quota, tasks: drafts }) };
  });
  const command = { messages: ['Додай заняття з математики'], today: '2026-12-16', mode: 'live',
    requestId: randomUUID(), appLanguage: 'uk', adult: true, consent: true };
  const send = () => requestTaskAssistant('user', new AbortController().signal, command);
  assert.equal((await send()).requestId, command.requestId);
  const { appLanguage, updates, ...expected } = calls[0];
  assert.equal(appLanguage, 'uk');
  assert.equal(updates, true);
  assert.deepEqual(calls[1], { ...expected, appLanguage });
  assert.deepEqual(calls[2], expected);
  assert.equal(expected.mode, 'live');
  assert.deepEqual(expected.messages, command.messages);
  status = 503;
  await assert.rejects(send(), /invalid/);
  assert.equal(calls.length, 4);
});

test('only a format rejection of a demo batch retries with the previous Dev request format', async t => {
  let token = 0;
  const { requestTaskAssistant } = load('services/taskAssistantService.js', {
    'react-native': { Platform: { OS: 'web' } },
    '../config/firebase': { auth: { currentUser: authUser }, app: { options: { projectId: 'planitflow-dev' } } },
    '../config/scheduleRecognition': { taskAssistantEnabled: true, recognitionDevProject: true },
    './recognitionAppCheck': { getRecognitionToken: async () => 'token-' + ++token },
  });
  const calls = [];
  let status = 400;
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(options.headers['X-Firebase-AppCheck'], 'token-' + (calls.length + 1));
    const body = JSON.parse(options.body);
    calls.push(body);
    return body.text ? { ok: true, json: async () => ({ quota, tasks: drafts }) }
      : { ok: false, status, json: async () => ({ error: 'invalid' }) };
  });
  const requestId = randomUUID();
  const command = { messages: ['Read', 'Study'], adult: true, consent: true, today: '2026-12-16', requestId };
  const request = mode => requestTaskAssistant('user', new AbortController().signal, { ...command, mode });
  assert.equal((await request('demo')).requestId, requestId);
  assert.deepEqual(calls[0].messages, command.messages);
  assert.deepEqual(calls[1], { action: 'draft', mode: 'demo', adult: true, today: command.today,
    consent: 'task-drafts-v1', text: 'Read\nStudy', requestId });
  await assert.rejects(request('live'), /invalid/);
  status = 503;
  await assert.rejects(request('demo'), /invalid/);
  assert.deepEqual(calls.map(item => item.mode), ['demo', 'demo', 'live', 'live', 'demo']);
  assert.deepEqual(calls[2], { ...calls[3], updates: true });
});

const voiceMotion = {
  __esModule: true, default: { Text: 'AnimatedText', View: 'AnimatedView' },
  useSharedValue: value => React.useRef({ value }).current, useAnimatedStyle: style => style(),
  withTiming: target => target, withDelay: (_, value) => value, withSequence: (...values) => values.at(-1),
  cancelAnimation() {}, interpolateColor: (progress, range, colors) => colors[range.indexOf(progress)],
};

async function renderAssistant(t, sandbox = false, scheduleId, {
  studio, schoolSubjects, items = drafts, onAdd, onUndo, storage, mocks, isOnline = true, onStateChange, os = 'web',
  confirmed = false, voiceRequest, onVoiceHandled, onCreateHandled, respond, loadQuota, Layout, createNodeMock, themeColors = {},
} = {}) {
  const saved = [];
  const requests = [];
  const navigation = [];
  let focused = true;
  const school = { id: 'school', name: 'School', subjects: schoolSubjects };
  const schedules = [school, { id: 'studio', name: 'Design', ...studio }];
  const appListeners = new Set();
  onStateChange?.(state => appListeners.forEach(listener => listener(state)));
  const assistantService = {
    ...require('../functions/src/taskAssistantContract.cjs'),
    taskAssistantEnabled: true, premiumSandboxEnabled: sandbox,
    requestTaskAssistant: async (uid, signal, command) => {
      requests.push(command);
      if (!command && loadQuota) return loadQuota(signal);
      if (command && respond) return respond(command, signal);
      return command ? { tasks: items, quota: { ...quota, used: sandbox ? 1 : 3 }, requestId: command.requestId } : { quota, sandbox };
    },
  };
  assistantService.assistantQuota = load('services/aiQuota.js', {}).createAiQuota(assistantService.requestTaskAssistant);
  const Screen = load('pages/Settings/components/Premium/TaskAssistant.jsx', {
    '../../../../context/AppDialogContext': { useAppDialog: () => ({ confirm: async () => true }) },
    '../../AccountAccessContext': { useAccountAccess() {
      const [adult, setAdult] = React.useState(confirmed);
      return { adult, age: { pending: false, setConfirmed: setAdult } };
    } },
    'react-native': { Platform: { OS: os }, Text: 'Text', View: 'View', Image: 'Thumbnail', Pressable: 'Pressable', ScrollView: 'Scroll',
      Animated: { View: 'AnimatedView', Value: class {} }, AccessibilityInfo: {},
      Keyboard: { dismiss() {} }, useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }), StyleSheet: { create: styles => styles },
      Linking: { openURL: async url => navigation.push(url) },
      AppState: { addEventListener: (_, handler) => {
        appListeners.add(handler);
        return { remove: () => appListeners.delete(handler) };
      } } },
    'react-native-reanimated': voiceMotion,
    '@react-native-async-storage/async-storage': storage || { getItem: async () => null, setItem: async () => {} },
    'expo-clipboard': { setStringAsync: async () => true },
    'expo-localization': { getLocales: () => [{ languageTag: 'en-US' }] },
    'phosphor-react-native': { WarningCircle: 'WarningCircle', Microphone: 'Microphone', CalendarBlank: 'CalendarBlank', Flag: 'Flag', ArrowClockwise: 'ArrowClockwise', ArrowUpRight: 'ArrowUpRight',
      BookOpen: 'BookOpen', Network: 'Network', Target: 'Target', Database: 'Database', Sigma: 'Sigma',
      Sparkle: 'Sparkle', Square: 'Square', CheckSquare: 'CheckSquare', CalendarPlus: 'CalendarPlus',
      ArrowsLeftRight: 'ArrowsLeftRight', Clock: 'Clock', PaintBrush: 'PaintBrush', PencilSimple: 'PencilSimple',
      Files: 'Files', File: 'File', FileAudio: 'FileAudio', FileVideo: 'FileVideo', Image: 'Image' },
    '../ui/AppButton': 'Button', '../ui/SelectionButton': 'Checkbox',
    '../../utils/haptics': { triggerHaptic() {} },
    '../../utils/legalDocumentLinks': { getLegalDocumentBrowserUrl: type => type },
    '@react-navigation/native': { useIsFocused: () => focused },
    '../../../../navigation/navigationMetrics': { usesNativeTabBar: () => false },
    '../../../../context/ScheduleProvider': {
      useScheduleData: () => ({ user: authUser, schedule: school, schedules }),
      useScheduleSync: () => ({ isOnline }),
    },
    '../../../../hooks/useTaskActions': () => ({ undoTaskBatch: onUndo, addTasks: (target, tasks, edits, plan, files) => {
      if (onAdd?.(target, tasks, edits, plan, files) === false) return false;
      saved.push(...tasks.map(task => ({ scheduleId: target, task })));
      return true;
    } }),
    '../../../../hooks/useGuestSignIn': () => () => {},
    '../../../../utils/haptics': { triggerHaptic() {} },
    '../../../../services/taskAssistantService': assistantService,
    './taskAssistantService': assistantService,
    '../../../../layouts/SettingsScreenLayout': ({ children, rightButton }) => React.createElement('Layout', {}, rightButton, children),
    '../../../../components/CalendarSheet/CalendarSheet': 'Calendar',
    '../../../../components/ui/AppButton': 'Button',
    '../../../../components/ui/AppTextInput': 'Input',
    '../../../../components/ui/AppSwitch': 'Switch',
    '../../../../components/ui/IconButton': 'IconButton',
    './AssistantMark': 'AssistantMark',
    '../../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../../components/ui/SettingsKit/SettingsRow': ({ rightContent }) => rightContent,
    '../../../../components/ui/SettingsKit/SettingsSelectionRow': props => React.createElement('Choice', props, props.leftContent),
    ...mocks,
  }).default;
  let tree;
  const render = createRequest => React.createElement(Screen, {
    lang: 'en', themeColors, scheduleId, voiceRequest, onVoiceHandled, createRequest, onCreateHandled, Layout,
    onPlanWeek: id => navigation.push(['planner', id]), onShowTasks: () => navigation.push(['tasks']),
  });
  await act(async () => { tree = create(render(), { createNodeMock }); });
  const online = value => act(async () => { isOnline = value; tree.update(render()); });
  const createChat = request => act(async () => tree.update(render(request)));
  const switchTarget = id => act(async () => { scheduleId = id; tree.update(render()); });
  const focus = value => act(async () => { focused = value; tree.update(render()); });
  t.after(() => act(async () => tree.unmount()));
  const button = label => (tree.root.findAll(node => node.props.accessibilityLabel === label && node.props.onPress)[0]
    || tree.root.findByProps({ label })).props;
  const input = () => tree.root.findAllByType('Input')[0].props;
  const confirmAge = async () => {
    await act(async () => tree.root.findByType('Checkbox').props.onPress());
    await act(async () => button('Confirm').onPress());
  };
  return { tree, requests, saved, button, input, confirmAge, navigation, online, switchTarget, focus, createChat };
}

test('Android guests can open the assistant and sign in without sending a request', async t => {
  const signIn = t.mock.fn();
  const chat = await renderAssistant(t, false, undefined, { os: 'android', mocks: {
    '../../../../context/ScheduleProvider': { useScheduleData: () => ({ guest: true, schedules: [] }) },
    '../../../../hooks/useGuestSignIn': () => signIn,
  } });
  assert.ok(chat.tree.root.findByProps({ children: 'Sign in or create an account to use AI features.' }));
  assert.equal(chat.tree.root.findAllByType('Input').length, 0);
  assert.deepEqual(chat.requests, []);
  await act(async () => chat.button('Sign in or create account').onPress());
  assert.equal(signIn.mock.callCount(), 1);
});

test('clearing a pinned live schedule restores the assistant for the current editable schedule', async t => {
  const chat = await renderAssistant(t, false, 'studio', { confirmed: true, studio: { liveCode: 'LIVE' } });
  const hint = () => chat.tree.root.findAllByProps({ children: 'Request access to edit classes or save a copy for your own changes.' }).length;
  assert.equal(hint(), 1);
  assert.equal(chat.tree.root.findAllByType('Input').length, 0);
  await chat.switchTarget(undefined);
  assert.equal(hint(), 0);
  assert.ok(chat.input());
  await chat.switchTarget('studio');
  assert.equal(hint(), 1);
  assert.equal(chat.tree.root.findAllByType('Input').length, 0);
});

test('the chat shows the server balance and reset, and exhausted requests stay queued', async t => {
  const resetAt = Date.now() + 3_600_000;
  const storage = sessionStorage();
  const chat = await renderAssistant(t, true, 'studio', { confirmed: true, storage,
    loadQuota: async () => ({ quota: { used: 6, limit: 8, resetAt }, sandbox: true }),
    respond: async () => { throw Object.assign(Error('exhausted'), { quota: { used: 8, limit: 8, resetAt } }); },
  });
  const meter = () => chat.tree.root.findByProps({ accessibilityRole: 'progressbar' }).props;
  assert.deepEqual(meter().accessibilityValue, { min: 0, max: 8, now: 2, text: 'Responses left · 2 of 8' });
  await sendMessage(chat, 'Read');
  assert.equal(meter().accessibilityLabel, 'Responses left · 0 of 8');
  assert.equal(storage.current().queue[0].retryAt, resetAt);
  assert.equal(chat.tree.root.findByType('AssistantMark').props.state, 'queued');
  const messages = chat.tree.root.findAllByType('Text').map(node => node.props.children);
  assert.ok(messages.includes('Queued until the limit resets.'));
  assert.equal(messages.filter(text => text === 'Response limit reached').length, 1);
  assert.ok(messages.includes(load('utils/i18n.js', {}).t('recognition.quota_reset', 'en', {
    time: load('utils/timeFormat.js', {}).getTimeFormat().dateTime(resetAt, 'en-US'),
  })));
});

test('a fresh allowance releases a message queued until reset and keeps its original request ID', async t => {
  const resetAt = Date.now() + 3_600_000;
  for (const limit of [null, 8]) {
    const storage = sessionStorage();
    let balance = { used: 3, limit: 3, resetAt };
    const chat = await renderAssistant(t, true, 'studio', { confirmed: true, storage,
      loadQuota: async () => ({ quota: balance, sandbox: true }),
      respond: async ({ requestId }) => {
        if (balance.limit === 3) throw Object.assign(Error('exhausted'), { quota: balance });
        return { requestId, tasks: drafts, quota: { ...balance, used: 4 } };
      },
    });
    await sendMessage(chat, 'Read');
    const [queued] = storage.current().queue;
    assert.equal(queued.retryAt, resetAt);
    await act(async () => chat.button('Chat settings').onPress());
    const refresh = () => act(async () => chat.button('Refresh AI usage').onPress());
    await refresh();
    assert.equal(chat.requests.filter(Boolean).length, 1);
    balance = { used: 3, limit, resetAt, ...(limit && { bonusUntil: resetAt }) };
    await refresh();
    assert.deepEqual(chat.requests.filter(Boolean).map(item => item.requestId), [queued.id, queued.id]);
    assert.deepEqual(storage.current().queue, []);
    const { root } = chat.tree;
    assert.equal(root.findAllByProps({ children: 'Response limit reached' }).length, 0);
    if (limit === null) {
      assert.equal(root.findAllByProps({ accessibilityRole: 'progressbar' }).length, 0);
      assert.ok(root.findByProps({ children: 'Unlimited · Used 4' }));
      assert.equal(root.findByProps({ label: 'Unlimited · Used 4' }).props.desc, undefined);
    } else {
      assert.equal(root.findByProps({ accessibilityRole: 'progressbar' }).props.accessibilityLabel, 'Responses left · 4 of 8');
    }
  }
});

test('the compact assistant shows unlimited access without a numeric progress bar or a false upgrade prompt', async t => {
  const { Layout } = await loadChatLayout(t, 'ios', { top: 47, bottom: 34, left: 0, right: 0 }, () => true);
  const { tree } = await renderAssistant(t, false, undefined, {
    os: 'ios', Layout, confirmed: true, loadQuota: async () => ({ quota: { limit: null, used: 120, resetAt: null } }),
  });
  assert.equal(tree.root.findByProps({ children: 'Unlimited' }).props.accessibilityLabel, 'Unlimited · Used 120');
  assert.equal(tree.root.findAllByProps({ accessibilityRole: 'progressbar' }).length, 0);
  assert.equal(tree.root.findAllByProps({ children: 'Response limit reached' }).length, 0);
});

test('only a usable allowance for the same account can release a scheduled quota retry early', async () => {
  const assistantQuota = load('services/aiQuota.js', {}).createAiQuota(async () => ({ quota }));
  const { nextAssistantRequest } = load('services/taskAssistantQueue.js', {
    './taskAssistantService': { assistantQuota }, './taskAssistantStorage': {},
  });
  const due = Date.now() + 3_600_000;
  const waiting = { error: 'exhausted', retryAt: due };
  const queue = [{ error: 'app_check', retryAt: due }, { error: 'exhausted', retryAt: null }, waiting];
  await assistantQuota.load('other', false);
  assert.equal(nextAssistantRequest(queue, 'user'), undefined);
  await assistantQuota.load('user', false);
  assert.equal(nextAssistantRequest(queue, 'user'), waiting);
  assistantQuota.publish('user', false, { ...quota, resetAt: Date.now() - 1 });
  assert.equal(nextAssistantRequest(queue, 'user'), undefined);
  assistantQuota.pause('user');
  assert.equal(nextAssistantRequest(queue, 'user'), undefined);
});

test('schedule changes share the pending check, balance and last charged reply', async t => {
  const pending = Promise.withResolvers();
  const chat = await renderAssistant(t, true, undefined, { confirmed: true, loadQuota: () => pending.promise,
    respond: async ({ requestId }) => ({ requestId, tasks: drafts, quota: { ...quota, used: 3 } }),
  });
  const meter = () => chat.tree.root.findByProps({ accessibilityRole: 'progressbar' }).props.accessibilityValue;
  await chat.switchTarget('studio');
  assert.equal(chat.tree.root.findAllByProps({ accessibilityRole: 'progressbar' }).length, 0);
  assert.deepEqual(chat.requests, [undefined]);
  await act(async () => pending.resolve({ quota: { ...quota, used: 2 }, sandbox: true }));
  assert.equal(meter().now, 1);
  await chat.switchTarget(undefined);
  assert.equal(meter().now, 1);
  await sendMessage(chat, 'Study');
  await chat.switchTarget('studio');
  assert.equal(meter().now, 0);
  assert.equal(chat.requests.filter(command => !command).length, 1);
  assert.equal(chat.requests.filter(Boolean).length, 1);
});

test('an admin quota change supersedes a pending balance and expires at the bonus deadline', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const reads = [];
  const source = load('services/aiQuota.js', {}).createAiQuota((owner, signal) => {
    const pending = Promise.withResolvers();
    reads.push({ signal, ...pending });
    return pending.promise;
  });
  const old = source.load('user', false);
  const granted = source.load('user', false, false, 1);
  assert.equal(reads[0].signal.aborted, true);
  reads[1].resolve({ quota: { ...quota, limit: 6, bonusUntil: now + 1000 } });
  await granted;
  reads[0].resolve({ quota });
  await old;
  assert.equal(source.snapshot().quota.limit, 6);
  assert.equal(source.snapshot().reset, now + 1000);
  t.mock.timers.tick(1001);
  const refreshed = source.load('user', false, false, 1);
  assert.equal(source.snapshot().quota, undefined);
  reads[2].resolve({ quota });
  await refreshed;
  const newer = source.load('user', false, false, 2);
  reads[3].resolve({ quota: { ...quota, limit: null } });
  await newer;
  const reply = source.publish('user', false, quota, 1);
  assert.equal(source.snapshot().quota.limit, null);
  reads[4].resolve({ quota: { ...quota, limit: null, used: 1 } });
  await reply;
  assert.equal(source.snapshot().quota.limit, null);
  assert.equal(source.snapshot().quota.used, 1);
});

test('AI balances isolate owners and tiers, discard late reads and expire at the earliest device reset', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const reads = [];
  const source = load('services/aiQuota.js', {}).createAiQuota((owner, signal) => {
    const pending = Promise.withResolvers();
    reads.push({ owner, signal, ...pending });
    return pending.promise;
  });
  const first = source.load('first', true);
  const second = source.load('second', false);
  assert.equal(reads[0].signal.aborted, true);
  reads[0].resolve({ quota });
  await first;
  assert.equal(source.snapshot().quota, undefined);
  const value = { ...quota, used: 1, resetAt: now + 60000, device: { used: 2, limit: 2, resetAt: now + 1000 } };
  reads[1].resolve({ quota: value });
  await second;
  source.publish('first', true, quota);
  source.publish('second', true, quota);
  await source.load('second', false);
  assert.equal(reads.length, 2);
  assert.equal(source.snapshot().quota, value);
  t.mock.timers.tick(1001);
  const expired = source.load('second', false);
  assert.equal(source.snapshot().quota, undefined);
  reads[2].resolve({ quota });
  await expired;
  const upgrade = source.load('second', true);
  assert.equal(source.snapshot().quota, undefined);
  t.mock.timers.tick(15000);
  assert.equal(source.snapshot().error, 'unavailable');
  assert.equal(reads[3].signal.aborted, true);
  reads[3].resolve({ quota });
  await upgrade;
  assert.equal(source.snapshot().quota, undefined);
});

test('the assistant keeps the last confirmed count during a slow refresh and retries after a failure', async t => {
  const pending = Promise.withResolvers();
  let checks = 0;
  const chat = await renderAssistant(t, false, undefined, { confirmed: true, loadQuota: () => {
    if (++checks === 2) return pending.promise;
    return { quota: { ...quota, used: checks === 1 ? 2 : 3 } };
  } });
  const meter = () => chat.tree.root.findByProps({ accessibilityRole: 'progressbar' }).props.accessibilityValue.now;
  await act(async () => chat.button('Chat settings').onPress());
  await act(async () => chat.button('Refresh AI usage').onPress());
  assert.equal(meter(), 1);
  await act(async () => pending.reject(Error('unavailable')));
  assert.equal(meter(), 1);
  assert.ok(chat.tree.root.findByProps({ children: 'Couldn’t check your limit. Try refreshing.' }));
  await act(async () => chat.button('Refresh AI usage').onPress());
  assert.equal(meter(), 0);
  assert.equal(checks, 3);
});

test('a delayed quota refresh cannot overwrite a newer reply, and a failed check never invents a balance', async t => {
  const pending = Promise.withResolvers();
  const chat = await renderAssistant(t, true, 'studio', { confirmed: true, loadQuota: () => pending.promise });
  const placeholder = () => chat.tree.root.findAllByProps({ importantForAccessibility: 'no-hide-descendants' }).length;
  assert.equal(placeholder(), 1);
  assert.equal(chat.tree.root.findAllByProps({ accessibilityRole: 'progressbar' }).length, 0);
  await sendMessage(chat, 'Study');
  assert.equal(placeholder(), 0);
  await act(async () => pending.resolve({ quota, sandbox: true }));
  assert.ok(chat.tree.root.findByProps({ children: 'Responses left · 2 of 3' }));
  const failed = await renderAssistant(t, true, 'studio', { loadQuota: async () => { throw Error('unavailable'); } });
  assert.ok(failed.tree.root.findByProps({ children: 'Couldn’t check your limit. Try refreshing.' }));
  assert.equal(failed.tree.root.findAllByProps({ accessibilityRole: 'progressbar' }).length, 0);
});

test('a service pause prevents automatic resubmission and preserves a draft for manual retry', async t => {
  const storage = sessionStorage();
  let paused = true;
  const chat = await renderAssistant(t, true, 'studio', { storage, confirmed: true,
    respond: async command => {
      if (paused) throw Error('paused');
      return { quota, requestId: command.requestId, tasks: drafts };
    } });
  await sendMessage(chat, 'Review notes');
  const [request] = storage.current().queue;
  assert.equal(request.error, 'paused');
  assert.equal(request.retryAt, null);
  assert.ok(chat.tree.root.findByProps({ children: 'The assistant was paused. Retry this request when it’s available again.' }));
  assert.ok(chat.tree.root.findByProps({ children: 'The assistant is temporarily unavailable. Try again later.' }));
  await chat.online(false);
  paused = false;
  await chat.online(true);
  assert.equal(chat.requests.filter(Boolean).length, 1);
  await act(async () => chat.button('Try again').onPress());
  assert.deepEqual(chat.requests.filter(Boolean).map(item => item.requestId), [request.id, request.id]);
  assert.deepEqual(storage.current().queue, []);
});

test('an accepted reply finishes during a pause and cannot reopen the service', async t => {
  const storage = sessionStorage();
  const answer = Promise.withResolvers();
  const check = Promise.withResolvers();
  let signal;
  const chat = await renderAssistant(t, true, 'studio', { storage, confirmed: true,
    loadQuota: () => check.promise,
    respond: async ({ requestId }, controller) => {
      signal = controller;
      await answer.promise;
      return { requestId, quota, tasks: [{ text: 'Delayed draft', date: null }] };
    },
  });
  await sendMessage(chat, 'Study');
  await act(async () => check.reject(Error('paused')));
  assert.equal(signal.aborted, false);
  await act(async () => answer.resolve());
  assert.equal(storage.current().drafts[0].text, 'Delayed draft');
  assert.ok(chat.tree.root.findByProps({ children: 'The assistant is temporarily unavailable. Try again later.' }));
  assert.equal(chat.tree.root.findAllByProps({ accessibilityRole: 'progressbar' }).length, 0);
});

test('a paused quota survives failed refreshes and late replies until a successful check', async () => {
  const pending = Promise.withResolvers();
  let attempts = 0;
  const source = load('services/aiQuota.js', {}).createAiQuota(() => ++attempts === 2 ? pending.promise : { quota });
  await source.load('user', false);
  source.pause('another');
  assert.equal(source.snapshot().quota, quota);
  source.pause('user');
  const refresh = source.load('user', false, true);
  assert.equal(source.snapshot().error, 'paused');
  source.publish('user', false, quota);
  pending.reject(Error('offline'));
  await refresh;
  assert.equal(source.snapshot().quota, undefined);
  assert.equal(source.snapshot().error, 'paused');
  await source.load('user', false);
  assert.equal(source.snapshot().quota, quota);
  assert.equal(source.snapshot().error, null);
});

test('a paused assistant shows its status until the owner resumes the service and usage refreshes', async t => {
  let paused = true;
  const chat = await renderAssistant(t, true, 'studio', { confirmed: true, loadQuota: async () => {
    if (paused) throw Error('paused');
    return { quota };
  } });
  assert.ok(chat.tree.root.findByProps({ children: 'The assistant is temporarily unavailable. Try again later.' }));
  assert.equal(chat.tree.root.findAllByProps({ children: 'Couldn’t check your limit. Try refreshing.' }).length, 0);
  paused = false;
  await act(async () => chat.button('Refresh AI usage').onPress());
  assert.equal(chat.tree.root.findAllByProps({ children: 'The assistant is temporarily unavailable. Try again later.' }).length, 0);
  await sendMessage(chat, 'Review notes');
  assert.equal(chat.requests.filter(Boolean).length, 1);
});

test('App Check failures keep the draft retryable and a quota refresh never resends it', async t => {
  let verified = false;
  const storage = sessionStorage();
  const chat = await renderAssistant(t, true, 'studio', { os: 'android', confirmed: true, storage,
    loadQuota: async () => {
      if (!verified) throw Error('app_check');
      return { quota, sandbox: true };
    },
    respond: async ({ requestId }) => {
      if (!verified) throw Error('app_check');
      return { requestId, quota, tasks: drafts };
    },
  });
  const errors = () => chat.tree.root.findAllByProps({ children: 'Couldn’t verify PlanIt on this device. Try again later.' });
  assert.equal(errors().length, 1);
  await sendMessage(chat, 'Read chapter two');
  assert.equal(errors().length, 2);
  const [item] = storage.current().queue;
  assert.equal(item.error, 'app_check');
  assert.ok(item.retryAt > Date.now());
  verified = true;
  await act(async () => chat.button('Refresh AI usage').onPress());
  assert.equal(errors().length, 1);
  assert.ok(chat.tree.root.findByProps({ children: 'Responses left · 3 of 3' }));
  assert.equal(chat.requests.filter(Boolean).length, 1);
  await act(async () => chat.button('Try again').onPress());
  assert.deepEqual(chat.requests.filter(Boolean).map(command => command.requestId), [item.id, item.id]);
  assert.equal(errors().length, 0);
  assert.deepEqual(storage.current().queue, []);
});

test('more command examples can be browsed and inserted without using quota', async t => {
  const chat = await renderAssistant(t, true, 'studio', { confirmed: true });
  for (let i = 0; i < 13 && !chat.tree.root.findAllByProps({ accessibilityLabel: 'Complete a task' }).length; i++) {
    await act(async () => chat.button('More examples').onPress());
  }
  await act(async () => chat.button('Complete a task').onPress());
  assert.equal(chat.input().value, 'Mark “Report” as done');
  assert.deepEqual(chat.requests, [undefined]);
});

test('tapping a suggestion fills the composer without sending or overwriting edits', async t => {
  const chat = await renderAssistant(t, true, 'studio', { confirmed: true });
  const prompt = 'Add physics tomorrow at 10:00';
  await act(async () => chat.button('Add a class').onPress());
  assert.equal(chat.input().value, prompt);
  assert.equal(chat.tree.root.findAllByType('Pressable').length, 0);
  const key = { key: 'Enter', nativeEvent: {}, preventDefault: t.mock.fn() };
  await act(async () => {
    chat.input().onKeyPress({ ...key, shiftKey: true });
    chat.input().onKeyPress({ ...key, nativeEvent: { isComposing: true } });
  });
  assert.equal(key.preventDefault.mock.callCount(), 0);
  assert.deepEqual(chat.requests, [undefined]);
  await act(async () => chat.input().onKeyPress(key));
  assert.equal(key.preventDefault.mock.callCount(), 1);
  assert.deepEqual(chat.requests.at(-1).messages, [prompt]);
});

test('demo shows its destination and checks line limits before sending, then saves to the filtered schedule', async t => {
  const { tree, requests, saved, button, input, confirmAge } = await renderAssistant(t, true, 'studio');
  await act(async () => button('Chat settings').onPress());
  assert.ok(tree.root.findByProps({ label: 'Schedule', value: 'Design' }));
  await act(async () => button('Chat settings').onPress());
  await confirmAge();
  for (const text of ['1\n2\n3\n4\n5\n6', 'a'.repeat(201), ';;;']) {
    await act(async () => input().onChangeText(text));
    assert.match(tree.root.findByProps({ accessibilityRole: 'alert' }).props.children,
      text === ';;;' ? /No tasks or classes found/ : /up to 200 characters/);
    assert.equal(button('Send to Firebase').disabled, true);
    assert.deepEqual(requests, [undefined]);
  }
  await act(async () => input().onChangeText('a'.repeat(200) + '\r\n\n2\n3\n4\n5'));
  assert.equal(button('Send to Firebase').disabled, false);
  await act(async () => button('Send to Firebase').onPress());
  assert.equal(requests.at(-1).scheduleId, undefined);
  assert.equal(saved.length, 0);
  await act(async () => button('Add 2 tasks').onPress());
  assert.deepEqual(saved.map(entry => entry.scheduleId), ['studio', 'studio']);
  assert.ok(saved.every(entry => entry.task.lessonRef.scheduleId === 'studio'));
});

test('a missing target never falls back to the current schedule or requests a quota', async t => {
  const { tree, requests } = await renderAssistant(t, true, 'removed');
  assert.match(tree.root.findByType('Text').props.children, /Go back to Tasks/);
  assert.equal(tree.root.findAllByType('Input').length, 0);
  assert.deepEqual(requests, []);
  const deleted = await renderAssistant(t, true, 'studio', { studio: { isDeleted: true } });
  assert.match(deleted.tree.root.findByType('Text').props.children, /Go back to Tasks/);
  assert.deepEqual(deleted.requests, []);
});

test('adding reviewed tasks commits one change and rejects the entire batch on a missing target or id collision', () => {
  const original = { id: 'original', text: 'Unrelated assignment', completed: true };
  const other = { id: 'other', tasks: [] };
  let data = { schedules: [other, { id: 'school', tasks: [original] }] };
  let writes = 0;
  const actions = load('hooks/useTaskActions.js', {
    react: { useCallback: callback => callback },
    '../context/ScheduleProvider': { useScheduleActions: () => ({ setData: update => {
      const next = update(data);
      if (next !== data) writes++;
      data = next;
    } }) },
    '../services/attachmentService': { normalizeAttachmentDraftList: () => [] },
  }).default();
  const tasks = [
    { id: 'a', text: 'First', links: ['one', 'one'], lessonRef: { date: '2026-12-16', lessonIndex: 0, start: '08:30' } },
    { id: 'b', text: 'Second' },
  ];
  assert.equal(actions.addTasks('missing', tasks), false);
  assert.equal(actions.addTasks('school', [tasks[0], { ...original, text: 'Changed' }]), false);
  assert.equal(actions.addTasks('school', [tasks[0], tasks[0]]), false);
  assert.equal(actions.addTasks('school', [tasks[0], { ...tasks[1], text: ' ' }]), false);
  assert.equal(writes, 0);
  assert.equal(actions.addTasks('school', tasks), true);
  assert.equal(actions.addTasks('school', tasks), false);
  assert.equal(writes, 1);
  assert.equal(data.schedules[0], other);
  const stored = data.schedules[1].tasks;
  assert.equal(stored[0], original);
  assert.deepEqual(stored.map(task => task.id), ['original', 'a', 'b']);
  assert.deepEqual(stored[1].links, ['one']);
  assert.deepEqual(stored[1].lessonRef, { ...tasks[0].lessonRef, scheduleId: 'school' });
});

test('failed save keeps all drafts for retry and successful review opens the destination planner without another request', async t => {
  let attempts = 0;
  const logs = [];
  const { tree, saved, requests, button, input, confirmAge, navigation } = await renderAssistant(t, true, 'studio', {
    studio, items: [{ text: 'Math', date: null }, { text: 'Unrelated task', date: null }],
    onAdd: () => ++attempts > 1,
    mocks: { '../../../../utils/appLog': { recordLog: (...args) => logs.push(args) } },
  });
  await act(async () => input().onChangeText('Math\nUnrelated task'));
  await confirmAge();
  await act(async () => button('Send to Firebase').onPress());
  assert.equal(tree.root.findAllByProps({ children: 'Math\nUnrelated task' }).length, 1);
  assert.ok(tree.root.findByProps({ children: 'Linked to classes · 1 of 2' }));
  await act(async () => button('Add 2 tasks').onPress());
  assert.equal(saved.length, 0);
  assert.deepEqual(logs, [['error', 'AI assistant apply draft failed']]);
  assert.equal(tree.root.findAllByType('Input').length, 3);
  assert.ok(tree.root.findByProps({ accessibilityLabel: 'What should change?' }));
  const save = button('Add 2 tasks').onPress;
  await act(async () => { save(); save(); });
  assert.equal(attempts, 2);
  assert.equal(saved.length, 2);
  assert.ok(tree.root.findByProps({ children: 'Linked to classes · 1 of 2' }));
  await act(async () => button('View changes').onPress());
  assert.equal(tree.root.findAllByProps({ children: 'Task added' }).length, 2);
  button('Weekly plan').onPress();
  button('Go to tasks').onPress();
  assert.deepEqual(navigation, [['planner', 'studio'], ['tasks']]);
  assert.equal(requests.filter(Boolean).length, 1);
});

const studio = {
  repeat: 2, starting_week: '2026-12-07',
  subjects: [{ id: 'physics', name: 'Фізика', links: ['notes'] }, { id: 'math', name: 'Math' }],
  links: [{ id: 'notes' }, { id: 'lab' }],
  schedule: [{}, {}, {}, { week2: [
    { subjectId: 'physics', timeMode: 'custom', startTime: '10:00', endTime: '11:15',
      recurrence: { id: 'series' }, links: ['lab', 'obsolete'] },
  ] }, { week2: [
    { subjectId: 'math', timeMode: 'custom', startTime: '08:30', endTime: '09:15' },
    { subjectId: 'math', timeMode: 'custom', startTime: '12:00', endTime: '13:00' },
  ] }],
};

async function review(t, items, destination = studio, now = new Date(2026, 11, 16, 14)) {
  t.mock.timers.enable({ apis: ['Date'], now: now.getTime() });
  const form = await renderAssistant(t, true, destination.id || 'studio', { studio: destination, items });
  await act(async () => form.input().onChangeText(items.map(item => item.text).join('\n')));
  await form.confirmAge();
  await act(async () => form.button('Send to Firebase').onPress());
  return form;
}

test('existing tasks change only on approval, with the requested details and no renaming or relinking', async t => {
  const { parseDemoOperation, parseDemoLines } = require('../functions/src/taskAssistantContract.cjs');
  for (const command of ['Познач «Звіт» виконаним', 'Mark “Звіт” as done']) {
    assert.deepEqual(parseDemoOperation(command), { operation: 'updateTask', text: 'Звіт', target: 'Звіт', changes: { completed: true } });
  }
  for (const command of ['Поверни «Звіт» у роботу', 'Reopen “Звіт”', 'Mark “Звіт” as incomplete']) {
    assert.equal(parseDemoOperation(command).changes.completed, false);
  }
  assert.deepEqual(parseDemoOperation('Move Read in English to Friday'), { operation: 'move', target: 'Read in English', text: 'Friday' });
  assert.deepEqual(parseDemoOperation('Перенеси завдання «Звіт» через три дні'), { operation: 'move', target: 'Звіт', text: 'через три дні' });
  assert.equal(parseDemoOperation('Finish report tomorrow').operation, 'create');
  assert.equal(parseDemoOperation('Зміни «Звіт» на «Стаття»').operation, 'edit');
  const text = 'Для завдання «Звіт» — високий пріоритет, 45 хв';
  assert.deepEqual(parseDemoLines(text), [text]);
  const storage = sessionStorage();
  const save = t.mock.fn();
  const task = { id: 't', text: 'Звіт', updatedAt: 13, priority: 'low', lessonRef: { date: '2026-12-17' } };
  const setup = { confirmed: true, studio: { ...studio, tasks: [task] }, storage, onAdd: save };
  const chat = await renderAssistant(t, true, 'studio', { ...setup, items: [{ text, date: '2026-12-16', dateIsDefault: true }] });
  await sendMessage(chat, text);
  assert.equal(save.mock.callCount(), 0);
  assert.deepEqual(storage.current().drafts[0].changes, { estimatedMinutes: 45, priority: 'high' });
  assert.ok(chat.tree.root.findByProps({ label: 'Update task' }));
  await act(async () => chat.tree.unmount());
  const restored = await renderAssistant(t, true, 'studio', setup);
  assert.equal(restored.button('Save').disabled, false);
  await act(async () => restored.button('Save').onPress());
  const [destination, tasks, edits] = save.mock.calls[0].arguments;
  assert.equal(destination, 'studio');
  assert.deepEqual(tasks, []);
  assert.deepEqual(edits, [{ id: 't', text: 'Звіт', previousUpdatedAt: 13, updatedAt: edits[0].updatedAt,
    changes: { estimatedMinutes: 45, priority: 'high' } }]);
  await act(async () => restored.button('View changes').onPress());
  assert.ok(restored.tree.root.findAllByType('Text').some(node => /^High priority · 45/.test(node.props.children)));
  assert.equal(restored.requests.filter(Boolean).length, 0);
});

test('updates do not duplicate unchanged tasks or apply to stale or ambiguous targets', async t => {
  const task = { id: 'one', text: 'Report', updatedAt: 10, completed: true };
  const { prepareTaskDraft, reviewTaskDrafts } = load('utils/taskDraftReview.js', {});
  const input = { operation: 'updateTask', target: 'Report', text: 'Report', changes: { completed: true } };
  const saved = prepareTaskDraft(input, [task], 'en');
  const resolve = () => ({ fields: {} });
  const [same] = reviewTaskDrafts([saved], [task], resolve);
  assert.equal(same.blocked, true);
  assert.equal(same.unchanged, true);
  const [stale] = reviewTaskDrafts([saved], [{ ...task, completed: false, updatedAt: 11 }], resolve);
  assert.ok(stale.blocked && stale.stale);
  const both = [task, { ...task, id: 'two' }];
  const ambiguous = prepareTaskDraft(input, both, 'en');
  assert.equal(ambiguous.targetId, undefined);
  assert.equal(reviewTaskDrafts([ambiguous], both, resolve)[0].blocked, true);
});

test('one request routes by subject, asks about ties and lets each task change schedules', async t => {
  const storage = sessionStorage();
  const items = ['Math homework', 'History homework', 'ДЗ з фізики', 'ДЗ з географії'].map(text => ({ text, date: '2026-12-18' }));
  const schoolSubjects = [{ id: 'history', name: 'History' }, { id: 'science', name: 'Фізика' }];
  const chat = await renderAssistant(t, true, 'studio', { storage, confirmed: true, items, studio, schoolSubjects });
  await act(async () => chat.button('Schedule').onPress());
  await act(async () => chat.tree.root.findByProps({ accessibilityLabel: 'School' }).props.onValueChange(true));
  assert.ok(chat.tree.root.findByProps({ label: 'Schedule', value: 'School · Design' }));
  await sendMessage(chat, items.map(item => item.text).join('\n'));
  assert.equal(chat.requests.filter(Boolean).length, 1);
  assert.equal(chat.requests.at(-1).scheduleIds, undefined);
  assert.deepEqual(storage.current().drafts.map(item => item.scheduleId), ['studio', 'school', null, null]);
  assert.equal(chat.saved.length, 0);
  const pick = async (text, name) => {
    const card = chat.tree.root.findAllByType('View').find(node =>
      node.children.some(child => child.props?.value === text || child.props?.children === text)
      && node.findAllByProps({ label: name }).length);
    await act(async () => card.findByProps({ label: name }).props.onPress());
  };
  await pick('ДЗ з географії', 'Design');
  await pick('ДЗ з фізики', 'Design');
  await pick('Math homework', 'School');
  assert.deepEqual(storage.current().drafts.map(item => item.scheduleId), ['school', 'school', 'studio', 'studio']);
  await act(async () => chat.button('Save to “School”').onPress());
  assert.deepEqual(chat.saved.map(item => item.scheduleId), ['school', 'school']);
  assert.equal(chat.saved[0].task.lessonRef.scheduleId, 'school');
  assert.equal(chat.saved[0].task.subjectId, undefined);
  assert.equal(storage.current().drafts.length, 2);
  await act(async () => chat.button('Save to “Design”').onPress());
  assert.equal(chat.saved[2].task.subjectId, 'physics');
  assert.equal(storage.current().drafts, null);
  const [turn] = storage.current().turns;
  assert.deepEqual(turn.results.map(result => result.name), ['School', 'Design']);
  assert.deepEqual(turn.results.flatMap(result => result.changes.map(change => change.text)), chat.saved.map(({ task }) => task.text));
});

async function automaticReview(t, items, others) {
  const storage = sessionStorage();
  const schedule = { ...studio, id: 'studio', name: 'Design' };
  const schedules = [...others, schedule];
  const chat = await renderAssistant(t, true, undefined, { storage, confirmed: true, items, mocks: {
    '../../../../context/ScheduleProvider': {
      useScheduleData: () => ({ user: authUser, schedule, schedules }),
      useScheduleSync: () => ({ isOnline: true }),
    },
  } });
  await sendMessage(chat, items.map(item => item.text).join('\n'));
  return { ...chat, storage };
}

test('a read-only global schedule uses an editable destination and manual choices can return to automatic', async t => {
  const current = { id: 'live', name: 'Shared', liveCode: 'LIVE' };
  const schedule = { ...studio, id: 'studio', name: 'Design' };
  const schedules = [current, { id: 'deleted', isDeleted: true }, schedule, { id: 'school', name: 'School' }];
  const chat = await renderAssistant(t, true, undefined, { confirmed: true, mocks: {
    '../../../../context/ScheduleProvider': {
      useScheduleData: () => ({ user: authUser, schedule: current, schedules }),
      useScheduleSync: () => ({ isOnline: true }),
    },
  } });
  assert.equal(chat.button('Schedule').value, 'Design');
  await act(async () => chat.button('Schedule').onPress());
  const toggle = label => chat.tree.root.findByProps({ accessibilityLabel: label }).props;
  assert.equal(toggle('Automatic schedule selection').value, true);
  await act(async () => toggle('School').onValueChange(true));
  assert.equal(toggle('Automatic schedule selection').value, false);
  assert.equal(chat.button('Schedule').value, 'Design · School');
  await act(async () => toggle('Automatic schedule selection').onValueChange(true));
  assert.equal(chat.button('Schedule').value, 'Design');
  assert.deepEqual(chat.requests, [undefined]);
});

test('automatic routing prefers the current schedule, then a unique local match, without saving or sharing other subjects', async t => {
  const items = ['Math homework', 'History homework', 'Prepare notes'].map(text => ({ text, date: '2026-12-18' }));
  const subjects = [{ id: 'math2', name: 'Math' }, { id: 'history', name: 'History' }];
  const chat = await automaticReview(t, items, [
    { id: 'school', name: 'School', subjects },
    { id: 'removed', name: 'Removed', subjects, isDeleted: true },
    { id: 'shared', name: 'Shared', subjects, liveCode: 'LIVE' },
  ]);
  assert.equal(chat.requests.filter(Boolean).length, 1);
  assert.deepEqual(chat.requests.at(-1).subjects, ['Фізика', 'Math']);
  assert.deepEqual(chat.storage.current().drafts.map(item => item.scheduleId), ['studio', 'school', 'studio']);
  assert.deepEqual(chat.storage.current().drafts[1].scheduleIds, ['studio', 'school']);
  assert.deepEqual(chat.saved, []);
  assert.ok(chat.button('Save to “School”'));
  await act(async () => chat.button('Design').onPress());
  assert.deepEqual(chat.storage.current().drafts.map(item => item.scheduleId), ['studio', 'studio', 'studio']);
  assert.equal(chat.requests.filter(Boolean).length, 1);
});

test('automatic routing leaves ties for review and checks the original class time before moving it', async t => {
  const items = [
    { text: 'History homework', date: '2026-12-18' },
    { operation: 'moveClass', text: 'Фізика', fromDate: '2026-12-17', date: '2026-12-18',
      start: null, end: null, previousStart: '14:00', scope: 'once' },
    { operation: 'changeTime', text: 'Фізика', date: '2026-12-17', start: '16:00', end: '17:00', previousStart: '09:00' },
  ];
  const subjects = [{ id: 'hist', name: 'History' }, { id: 'science', name: 'Фізика' }];
  const chat = await automaticReview(t, items, [
    { id: 'campus', name: 'Campus', subjects },
    { ...studio, id: 'school', name: 'School', subjects, schedule: [{}, {}, {}, { week2: [
      { subjectId: 'science', timeMode: 'custom', startTime: '14:00', endTime: '15:15' },
    ] }] },
  ]);
  const { loadAssistantSession } = load('services/taskAssistantStorage.js', {
    '@react-native-async-storage/async-storage': chat.storage,
  });
  const [homework, move, missing] = (await loadAssistantSession('user', 'studio')).drafts;
  assert.equal(homework.scheduleId, null);
  assert.deepEqual(homework.scheduleIds, ['studio', 'campus', 'school']);
  assert.equal(move.scheduleId, 'school');
  assert.equal(move.subjectId, 'science');
  assert.ok(move.targetKey);
  assert.equal(missing.scheduleId, 'studio');
  assert.equal(missing.targetKey, null);
  await act(async () => chat.button('Campus').onPress());
  assert.equal(chat.storage.current().drafts[0].scheduleId, 'campus');
  assert.deepEqual(chat.saved, []);
});

test('offline messages keep distinct schedule selections across a restart', async t => {
  const storage = sessionStorage();
  const options = { storage, confirmed: true, isOnline: false, studio, items: [{ text: 'Math homework', date: '2026-12-18' }] };
  const chat = await renderAssistant(t, true, 'studio', options);
  await sendMessage(chat, 'First');
  await act(async () => chat.button('Schedule').onPress());
  const toggle = (label, value) => act(async () => chat.tree.root.findByProps({ accessibilityLabel: label }).props.onValueChange(value));
  await toggle('School', true);
  await toggle('Design', false);
  await sendMessage(chat, 'Second');
  assert.deepEqual(storage.current().queue.map(item => item.scheduleIds), [['studio'], ['school']]);
  await act(async () => chat.tree.unmount());
  await renderAssistant(t, true, 'studio', { ...options, isOnline: true });
  assert.equal(storage.current().drafts[0].scheduleId, 'studio');
  assert.equal(storage.current().reviews[0].drafts[0].scheduleId, 'school');
});

test('shorthand splits independent assignments while preserving numbers, ranges and course initials', () => {
  const { parseDemoLines } = require('../functions/src/taskAssistantContract.cjs');
  const { createScheduleSubjectMatcher, suggestTaskClass } = load('utils/assistantClasses.js', {});
  const lines = parseDemoLines('5дз по теорії і і лаб3-4 з ОНС');
  assert.deepEqual(lines, ['5дз по теорії', 'лаб3-4 з ОНС']);
  assert.deepEqual(parseDemoLines('HW5 for Math and lab3–4 for CS'), ['HW5 for Math', 'lab3–4 for CS']);
  const match = createScheduleSubjectMatcher({ subjects: [
    { id: 'theory', name: 'Теорія ігор' }, { id: 'ons', name: 'Основи нейронних систем' },
  ] });
  assert.deepEqual(lines.map(text => match({ text }).map(item => item.subjectId)), [['theory'], ['ons']]);
  const schedule = { ...studio, id: 'studio' };
  const suggest = (text, lang, subjectName) => suggestTaskClass(schedule,
    { text, subjectName, link: { date: '2026-12-18' } }, [], new Date(2026, 11, 17), lang).newName;
  assert.equal(suggest(lines[0], 'uk'), 'Теорія');
  assert.equal(suggest(lines[1], 'uk'), 'ОНС');
  assert.equal(suggest('Сделать ДЗ по географии', 'uk'), 'Географія');
  assert.equal(suggest('Сделать ДЗ по географии', 'en'), 'География');
  assert.equal(suggest('Finish HW5 for Geography', 'uk'), 'Geography');
  assert.equal(suggest('ДЗ з вищої математики', 'uk', 'Вища математика'), 'Вища математика');
  assert.equal(suggest('Hacer la tarea', 'uk', 'Historia del arte'), 'Historia del arte');
});

test('a translated title keeps the original course alias until its title is edited', async t => {
  const items = [{ text: 'Complete assignment 5', subjectName: 'Natural sciences', subjectMention: 'Фізика', date: '2026-12-17' }];
  const { button, tree, input, saved } = await review(t, items);
  assert.ok(tree.root.findByProps({ label: 'Фізика' }));
  await act(async () => input().onChangeText('Math homework'));
  await act(async () => button('Add 1 task').onPress());
  assert.equal(saved[0].task.subjectId, 'math');
});

test('offline messages in different app languages keep separate requests', () => {
  const { enqueueMessage } = load('services/taskAssistantQueue.js', { './taskAssistantService': {}, './taskAssistantStorage': {} });
  const first = enqueueMessage([], 'ДЗ по географии', 'live', ['studio'], 'uk');
  const second = enqueueMessage(first, 'Read chapter two', 'live', ['studio'], 'en');
  assert.deepEqual(second.map(item => item.appLanguage), ['uk', 'en']);
});

test('an empty timetable reuses an unscheduled subject, preserves the proposal and blocks conflicting edits', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 16, 14).getTime() });
  const storage = sessionStorage();
  const items = [{ text: 'ДЗ з географії', date: '2026-12-18' }];
  const empty = { ...studio, subjects: [{ id: 'geo', name: 'Географія' }], schedule: Array.from({ length: 7 }, () => ({})) };
  const options = { storage, confirmed: true, studio: empty, items };
  const chat = await renderAssistant(t, true, 'studio', options);
  await sendMessage(chat, items[0].text);
  await act(async () => chat.button('Create class and link task').onPress());
  const proposal = storage.current().drafts[0].classDraft;
  assert.equal(proposal.subjectId, 'geo');
  assert.equal(proposal.createSubject, false);
  await act(async () => chat.tree.unmount());
  const reopened = await renderAssistant(t, true, 'studio', { ...options, studio: {
    ...studio, subjects: [...studio.subjects, ...empty.subjects],
  } });
  assert.equal(reopened.button('Save').disabled, true);
  await act(async () => reopened.button('Cancel class creation').onPress());
  await act(async () => reopened.button('Create class and link task').onPress());
  const series = storage.current().drafts[0].classDraft.id;
  await act(async () => reopened.button('Save').onPress());
  assert.equal(reopened.saved[0].task.subjectId, 'geo');
  assert.equal(reopened.saved[0].task.lessonRef.seriesId, series);
});

test('homework can create a missing class in a free slot and follows the reviewed time', async t => {
  const text = 'п’яте ДЗ по географії';
  const { button, tree, saved } = await review(t, [{ text, date: '2026-12-18' }]);
  await act(async () => button('Create class and link task').onPress());
  assert.equal(saved.length, 0);
  assert.ok(tree.root.findByProps({ children: 'Географія' }));
  await act(async () => button('Cancel class creation').onPress());
  await act(async () => button('Create class and link task').onPress());
  assert.equal(button('Save').disabled, false);
  await act(async () => button('Save').onPress());
  const { task } = saved[0];
  assert.equal(task.text, text);
  assert.equal(task.lessonRef.date, '2026-12-18');
  assert.ok(task.lessonRef.start >= '09:15');
  assert.equal(task.lessonRef.seriesId, task.subjectId);
  assert.ok(task.subjectId);
});

test('college Dev tasks retain a real class after review, saving and reopening', async t => {
  const { createCollegeTestSchedule } = load('config/development/collegeSchedule.js', {});
  const { resolveOccurrenceFromLessonRef } = load('utils/taskLessonLinking.js', {});
  const college = createCollegeTestSchedule();
  college.starting_week = '2026-12-14';
  const items = [
    'Теорія ігор: домашнє завдання 5',
    'БД: лабораторна робота 6',
    'Виконати завдання 453 з теорії',
    'Здати лабораторну роботу 5',
    'Зробити тест 4 з баз даних',
  ].map(text => ({ text, date: '2026-12-16', dateIsDefault: true }));
  const { button, saved } = await review(t, items, college, new Date(2026, 11, 16, 7, 29));
  await act(async () => button('Add 5 tasks').onPress());
  const reopened = JSON.parse(JSON.stringify(saved));
  const lessons = reopened.map(({ task }) => resolveOccurrenceFromLessonRef(college, task.lessonRef));
  const [database, theory] = college.subjects;
  assert.deepEqual(lessons.map(item => item?.subjectId), [theory.id, database.id, theory.id, undefined, database.id]);
  assert.equal(reopened[0].task.lessonRef.date, '2026-12-16');
  assert.equal(reopened[0].task.lessonRef.start, '08:30');
  assert.equal(lessons[1].lessonData.type, 'практична');
  assert.equal(reopened[1].task.lessonRef.start, '10:00');
  assert.equal(reopened[1].task.lessonRef.date, '2026-12-22');
  assert.equal(reopened[4].task.lessonRef.start, '08:30');
  for (const [index, { task, scheduleId }] of reopened.entries()) {
    assert.equal(scheduleId, college.id);
    assert.equal(task.text, items[index].text);
    if (index === 3) {
      assert.deepEqual(task.lessonRef, { scheduleId: college.id, date: '2026-12-16' });
      continue;
    }
    assert.equal(task.subjectId, lessons[index].subjectId);
    assert.equal(task.lessonRef.seriesId, lessons[index].seriesId);
    assert.equal(task.lessonRef.weekKey, task.subjectId === theory.id ? 'week1' : 'week2');
    assert.deepEqual(task.links, lessons[index].subject.links);
  }
});

test('drafts link locally to the next class or the requested day without sending a timetable or changing a deadline', async t => {
  const { tree, saved, button, requests } = await review(t, [
    { text: 'Здати лабораторну з фізики', date: '2026-12-16', dateIsDefault: true },
    { text: 'Фізика на завтра', date: '2026-12-16', dateIsDefault: true },
    { text: 'Фізика', date: '2026-12-18' },
    { text: 'Math and фізика', date: null },
    { text: 'Unrelated errand', date: '2026-12-17' },
  ]);
  assert.equal(saved.length, 0);
  assert.equal(tree.root.findAll(node => node.props.desc?.endsWith('Automatic')).length, 2);
  assert.ok(tree.root.findByProps({ desc: 'No class for this subject on this date.' }));
  assert.ok(tree.root.findByProps({ desc: 'Several subjects match. Choose a class.' }));
  assert.deepEqual(Object.keys(requests.at(-1)).sort(),
    ['adult', 'appLanguage', 'consent', 'messages', 'mode', 'requestId', 'subjects', 'today']);
  assert.deepEqual(requests.at(-1).subjects, studio.subjects.map(subject => subject.name));
  await act(async () => button('Add 5 tasks').onPress());
  for (const entry of saved.slice(0, 2)) {
    assert.equal(entry.scheduleId, 'studio');
    assert.equal(entry.links, undefined);
    assert.deepEqual(entry.task.links, ['lab']);
    assert.equal(entry.task.subjectId, 'physics');
    assert.deepEqual(entry.task.lessonRef, { scheduleId: 'studio', date: '2026-12-17', dayIndex: 3, weekKey: 'week2',
      lessonIndex: 0, seriesId: 'series', subjectId: 'physics', start: '10:00', end: '11:15' });
  }
  assert.deepEqual(saved[2].task.lessonRef, { date: '2026-12-18', scheduleId: 'studio', subjectId: 'physics' });
  assert.deepEqual(saved[2].task.links, ['notes']);
  assert.deepEqual(saved[3].task.lessonRef, { date: '2026-12-16', scheduleId: 'studio' });
  assert.deepEqual(saved[4].task.lessonRef, { date: '2026-12-17', scheduleId: 'studio' });
});

test('an exact lab wins over practice unless a date or time is specified, and both kinds can be picked manually', async t => {
  const destination = {
    ...studio,
    schedule: [{}, {}, {}, { week2: [
      { ...studio.schedule[3].week2[0], type: 'практична' },
    ] }, { week2: [
      { subjectId: 'physics', type: 'лекція', timeMode: 'custom', startTime: '08:30', endTime: '09:15' },
      { subjectId: 'physics', type: 'лабораторна', timeMode: 'custom', startTime: '12:00', endTime: '13:00' },
    ] }],
  };
  const { tree, saved, button } = await review(t, [
    { text: 'Лабораторна з фізики', date: null },
    { text: 'Лабораторна з фізики', date: '2026-12-17' },
    { text: 'Лабораторна з фізики о 8:30', date: null },
    { text: 'Здати лабораторну роботу 5', date: null },
  ], destination);
  await act(async () => button('Link to a class').onPress());
  const options = tree.root.findAllByType('Choice').filter(node => node.props.label.startsWith('Фізика · '));
  assert.equal(options.length, 3);
  const lab = options.find(node => node.props.hint.includes('лабораторна'));
  await act(async () => lab.props.onPress());
  await act(async () => button('Add 4 tasks').onPress());
  assert.deepEqual(saved.map(({ task }) => [task.lessonRef.date, task.lessonRef.start]), [
    ['2026-12-18', '12:00'], ['2026-12-17', '10:00'], ['2026-12-18', '08:30'], ['2026-12-18', '12:00'],
  ]);
});

test('multiple classes offer a choice of time, manual selection survives edits and date changes drop stale times', async t => {
  const { tree, saved, input, button } = await review(t, [{ text: 'Math on Friday', date: '2026-12-18' }]);
  await act(async () => tree.root.findByProps({ desc: 'Choose the class time.' }).props.onPress());
  const math = tree.root.findAllByType('Choice').filter(node => node.props.label.startsWith('Math · '));
  assert.equal(math.length, 2);
  assert.ok(math[0].findByType('BookOpen'));
  assert.notEqual(math[0].props.label, math[1].props.label);
  await act(async () => math[1].props.onPress());
  await act(async () => input().onChangeText('New text with фізика'));
  assert.match(button('Math').desc, /12:00/);
  await act(async () => button(load('utils/taskLessonLinking.js', {}).formatOccurrenceDayLabel('2026-12-18', 'en')).onPress());
  await act(async () => tree.root.findByType('Calendar').props.onDateSelect(new Date(2026, 11, 17)));
  await act(async () => button('Add 1 task').onPress());
  assert.deepEqual(saved[0].task.lessonRef, { date: '2026-12-17', scheduleId: 'studio', subjectId: 'math' });
});

test('a draft without a subject can be linked to an upcoming class in the destination schedule', async t => {
  const { tree, saved, button } = await review(t, [{ text: 'Finish the report', date: null }]);
  await act(async () => button('Link to a class').onPress());
  const choice = tree.root.findAllByType('Choice').find(node => node.props.label.startsWith('Фізика · '));
  await act(async () => choice.props.onPress());
  await act(async () => button('Add 1 task').onPress());
  assert.equal(saved[0].task.lessonRef.date, '2026-12-17');
  assert.equal(saved[0].task.lessonRef.seriesId, 'series');
  assert.deepEqual(saved[0].task.links, ['lab']);
});

test('specific class times distinguish repeated subjects without moving the requested date', async t => {
  const { button, saved } = await review(t, [
    { text: 'Math on Friday at 12:00', date: null },
    { text: 'Math on Friday at 10:00', date: null },
  ]);
  await act(async () => button('Add 2 tasks').onPress());
  assert.equal(saved[0].task.lessonRef.lessonIndex, 1);
  assert.equal(saved[0].task.lessonRef.start, '12:00');
  assert.deepEqual(saved[1].task.lessonRef, { scheduleId: 'studio', subjectId: 'math', date: '2026-12-18' });
});

test('editing a suggestion updates its class and unlinking keeps the chosen day without links', async t => {
  const { tree, saved, input, button } = await review(t, [{ text: 'Study', date: null }]);
  assert.ok(button('Link to a class'));
  await act(async () => input().onChangeText('Фізика'));
  await act(async () => button('Фізика').onPress());
  await act(async () => tree.root.findByProps({ label: 'Keep date only' }).props.onPress());
  await act(async () => input().onChangeText('Фізика знову'));
  await act(async () => button('Add 1 task').onPress());
  assert.deepEqual(saved[0].task.lessonRef, { date: '2026-12-17', scheduleId: 'studio' });
  assert.equal(saved[0].task.subjectId, undefined);
  assert.equal(saved[0].task.links, undefined);
});

test('Hosted sandbox defaults to demo, remembers the selected service only for this schedule and sends only on demand', async t => {
  const storage = sessionStorage();
  const chat = await renderAssistant(t, true, 'studio', { storage, confirmed: true });
  assert.equal(chat.tree.root.findAllByType('Switch').length, 0);
  assert.equal(chat.button('Chat settings').label, 'Demo');
  await sendMessage(chat, 'Read chapter two');
  assert.equal(chat.requests.at(-1).mode, 'demo');
  assert.equal(chat.requests.at(-1).consent, true);
  await act(async () => chat.button('Discard').onPress());
  assert.equal(chat.input().value, '');
  await act(async () => chat.button('Chat settings').onPress());
  const live = () => chat.tree.root.findByProps({ accessibilityLabel: 'Use OpenAI for this schedule' }).props;
  assert.equal(live().value, false);
  await act(async () => live().onValueChange(true));
  assert.equal(live().value, true);
  await act(async () => chat.button('Chat settings').onPress());
  assert.equal(chat.tree.root.findAllByType('Switch').length, 0);
  await act(async () => chat.input().onChangeText('Read chapter three'));
  assert.equal(chat.requests.length, 2);
  assert.equal(chat.button('Send to OpenAI').disabled, false);
  await act(async () => chat.button('Send to OpenAI').onPress());
  assert.equal(chat.requests.at(-1).mode, 'live');
  assert.equal(chat.requests.at(-1).consent, true);
  assert.equal(chat.requests.length, 3);
  await act(async () => chat.button('Discard').onPress());
  await act(async () => chat.tree.unmount());
  const reopened = await renderAssistant(t, true, 'studio', { storage, confirmed: true });
  assert.equal(reopened.button('Chat settings').label, 'OpenAI');
  assert.equal(reopened.tree.root.findAllByType('Switch').length, 0);
  assert.deepEqual(reopened.requests, [undefined]);
  assert.equal(reopened.button('Send to OpenAI').disabled, true);
  assert.equal(reopened.tree.root.findAllByType('Text').some(n => String(n.props.children).includes('you agree to share')), false);
  const other = await renderAssistant(t, true, 'school', { storage, confirmed: true });
  assert.equal(other.button('Chat settings').label, 'Demo');
});

test('assistant requires consent after edits, reviews drafts before saving and respects quota', async t => {
  const { tree, requests, saved, button, input, confirmAge, navigation } = await renderAssistant(t);
  assert.deepEqual(requests, [undefined]);
  await act(async () => input().onChangeText('Read chapter two'));
  assert.equal(button('Send to OpenAI').disabled, true);
  const checkbox = () => tree.root.findByType('Checkbox').props;
  assert.match(checkbox().accessibilityLabel, /18 or older.*Privacy Policy.*Terms/);
  for (const link of tree.root.findAllByProps({ accessibilityRole: 'link' })) {
    await act(async () => link.props.onPress());
  }
  assert.deepEqual(navigation, ['privacy', 'terms']);
  assert.equal(checkbox().accessibilityState.checked, false);
  assert.equal(button('Confirm').disabled, true);
  await act(async () => button('Confirm').onPress());
  assert.equal(button('Send to OpenAI').disabled, true);
  await act(async () => checkbox().onPress());
  assert.equal(button('Confirm').disabled, false);
  assert.equal(button('Send to OpenAI').disabled, true);
  await act(async () => checkbox().onPress());
  assert.equal(button('Confirm').disabled, true);
  await confirmAge();
  assert.equal(tree.root.findAllByType('Checkbox').length, 0);
  await act(async () => input().onChangeText('Read chapter two and finish my lab'));
  assert.deepEqual(requests, [undefined]);
  assert.equal(tree.root.findAllByType('Switch').length, 0);
  assert.equal(button('Send to OpenAI').disabled, false);
  await act(async () => button('Send to OpenAI').onPress());
  const { requestId, today, ...command } = requests.at(-1);
  assert.match(requestId, /^[a-f0-9-]{36}$/);
  assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(command, { appLanguage: 'en', messages: ['Read chapter two and finish my lab'], adult: true, consent: true, mode: undefined });
  assert.equal(saved.length, 0);
  assert.equal(input().value, drafts[0].text);
  await act(async () => input().onChangeText('Chapter 2'));
  await act(async () => tree.root.findByProps({ accessibilityLabel: 'Remove draft 2' }).props.onPress());
  await act(async () => button(load('utils/taskLessonLinking.js', {}).formatOccurrenceDayLabel('2026-12-18', 'en')).onPress());
  await act(async () => tree.root.findByType('Calendar').props.onDateSelect(new Date(2026, 11, 20)));
  await act(async () => button('Add 1 task').onPress());
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].task.lessonRef, { date: '2026-12-20', scheduleId: 'school' });
  assert.equal(saved[0].task.text, 'Chapter 2');
  assert.equal(saved[0].scheduleId, 'school');
  assert.ok(button('Get up to 25 responses a day with Orbit'));
  assert.equal(tree.root.findAllByType('Input').length, 1);
  assert.equal(input().value, '');
});

test('college drafts can switch to a later week and retain that class and its own meeting after editing', async t => {
  const { createCollegeTestSchedule } = load('config/development/collegeSchedule.js', {});
  const { resolveOccurrenceFromLessonRef } = load('utils/taskLessonLinking.js', {});
  const college = createCollegeTestSchedule();
  college.starting_week = '2026-12-14';
  const { tree, saved, input, button } = await review(t, [{ text: 'ОНС: лекція', date: null }], college);
  const name = 'Основи національного спротиву';
  assert.match(button(name).desc, /08:30.*лекція.*Automatic/);
  await act(async () => button(name).onPress());
  const later = () => button('Later dates for “' + name + '”');
  assert.equal(later().accessibilityState.expanded, false);
  await act(async () => later().onPress());
  assert.equal(later().accessibilityState.expanded, true);
  const options = () => tree.root.findAllByType('Choice').filter(node => node.props.label !== 'Keep date only');
  assert.equal(options().length, 8);
  assert.match(options()[0].props.label, /Dec 26.*08:30.*лекція/);
  assert.match(options()[1].props.label, /Dec 26.*10:00.*лекція/);
  const page = label => tree.root.findByProps({ accessibilityLabel: label }).props;
  assert.equal(page('Previous classes').disabled, true);
  await act(async () => page('Next classes').onPress());
  assert.match(options()[0].props.label, /Jan 9.*практична/);
  await act(async () => options()[0].props.onPress());
  await act(async () => button(name).onPress());
  assert.ok(options().some(node => node.props.hint?.includes('Dec 19') && node.props.hint.includes('практична')));
  await act(async () => button(name).onPress());
  await act(async () => input().onChangeText('БД: лекція'));
  await act(async () => button('Add 1 task').onPress());
  const { lessonRef, links } = saved[0].task;
  assert.equal(lessonRef.date, '2027-01-09');
  assert.equal(lessonRef.weekKey, 'week2');
  const actual = resolveOccurrenceFromLessonRef(college, lessonRef);
  assert.equal(actual.lessonData.type, 'практична');
  assert.deepEqual(links, actual.lessonData.links);
  assert.notDeepEqual(links, actual.subject.links);
});

test('leading class icons keep the selection label, hint and action on each platform', async t => {
  for (const OS of ['ios', 'android', 'web']) {
    const Row = load('components/ui/SettingsKit/SettingsSelectionRow.jsx', {
      'react-native': { Platform: { OS }, TouchableOpacity: 'Touch', View: 'View', Text: 'Text', StyleSheet: { create: value => value } },
      'phosphor-react-native': {},
      '../../../utils/haptics': { triggerHaptic() {} },
    }).default;
    const onPress = t.mock.fn();
    let tree;
    const render = leftContent => React.createElement(Row, { themeColors: {}, label: 'Math', hint: 'Tomorrow',
      isSelected: true, leftContent, rightContent: React.createElement('Right'), onPress });
    await act(async () => { tree = create(render(React.createElement('SubjectIcon'))); });
    const row = tree.root.findByType('Touch');
    assert.ok(row.findByType('SubjectIcon'));
    assert.equal(row.props.accessibilityLabel, 'Math');
    assert.equal(row.props.accessibilityHint, 'Tomorrow');
    assert.equal(row.props.accessibilityState.selected, true);
    await act(async () => row.props.onPress());
    assert.equal(onPress.mock.callCount(), 1);
    await act(async () => tree.update(render()));
    assert.equal(tree.root.findAllByType('SubjectIcon').length, 0);
    assert.ok(tree.root.findByType('Right'));
    await act(async () => tree.unmount());
  }
});

test('the quick list distinguishes two lectures of one subject and a manual choice opens its later dates', async t => {
  const { createCollegeTestSchedule } = load('config/development/collegeSchedule.js', {});
  const college = createCollegeTestSchedule();
  college.starting_week = '2026-12-14';
  const { tree, saved, button } = await review(t, [{ text: 'Підготувати звіт', date: null }], college, new Date(2026, 11, 18, 17));
  await act(async () => button('Link to a class').onPress());
  const lectures = tree.root.findAllByType('Choice').filter(node => node.props.hint?.includes('лекція')
    && node.props.label.startsWith('Основи національного спротиву · '));
  assert.equal(lectures.length, 2);
  assert.match(lectures[1].props.label, /10:00/);
  for (const item of lectures) {
    assert.equal(item.findByType('Target').props.size, 20);
    assert.equal(item.props.leftContent.props.appearance.color, 'rgb(63, 98, 18)');
  }
  assert.equal(tree.root.findByProps({ label: 'Keep date only' }).props.leftContent, undefined);
  await act(async () => lectures[1].props.onPress());
  assert.equal(button('Основи національного спротиву').icon, 'Target');
  await act(async () => button('Основи національного спротиву').onPress());
  await act(async () => button('Later dates for “Основи національного спротиву”').onPress());
  assert.ok(tree.root.findAllByType('Target').length > 0);
  await act(async () => button('Add 1 task').onPress());
  assert.equal(saved[0].task.lessonRef.date, '2026-12-19');
  assert.equal(saved[0].task.lessonRef.start, '10:00');
  await act(async () => button('View changes').onPress());
  assert.equal(tree.root.findAllByType('Target').length, 1);
});

test('repeated lectures on a day and conflicting times or types need a choice, while a short lab request matches practice', async t => {
  const { createCollegeTestSchedule } = load('config/development/collegeSchedule.js', {});
  const college = createCollegeTestSchedule();
  college.starting_week = '2026-12-14';
  const { tree, saved, button } = await review(t, [
    { text: 'Лекція з ОНС на суботу', date: null },
    { text: 'БД о 8:30 або 10:00', date: null },
    { text: 'БД: лекція чи практика', date: null },
    { text: 'Здати лабу з БД', date: null },
    { text: 'БД 8:30–9:50', date: null },
  ], college);
  assert.equal(tree.root.findAllByProps({ desc: 'Choose the class time.' }).length, 3);
  await act(async () => button('Add 5 tasks').onPress());
  assert.deepEqual(saved.map(({ task }) => [task.lessonRef.date, task.lessonRef.start]), [
    ['2026-12-19', undefined], ['2026-12-16', undefined], ['2026-12-16', undefined], ['2026-12-22', '10:00'],
    ['2026-12-22', '08:30'],
  ]);
});

test('demo understands a paragraph, retains deadlines and estimates effort without splitting subject names', async t => {
  const { parseDemoLines } = require('../functions/src/taskAssistantContract.cjs');
  const command = 'На наступну практичну з БД потрібно здати 6 лабораторну, з теорії ігор зробити 453 завдання, а до п’ятниці підготувати презентацію з англійської.';
  const lines = parseDemoLines(command);
  assert.deepEqual(lines, [
    'На наступну практичну з БД потрібно здати 6 лабораторну',
    'з теорії ігор зробити 453 завдання',
    'до п’ятниці підготувати презентацію з англійської.',
  ]);
  assert.deepEqual(parseDemoLines('Read p. 12 and finish lab 4; write the report'), ['Read p. 12', 'finish lab 4', 'write the report']);
  assert.deepEqual(parseDemoLines('Теорія ігор та прийняття рішень: завдання 453'), ['Теорія ігор та прийняття рішень: завдання 453']);
  assert.equal(parseDemoLines('Read 1, read 2, read 3 and read 4; read 5. Read 6.'), null);
  const { createCollegeTestSchedule } = load('config/development/collegeSchedule.js', {});
  const schedule = createCollegeTestSchedule();
  schedule.starting_week = '2026-12-14';
  schedule.subjects[4].name = 'Англійська мова';
  const { saved, button } = await review(t, lines.map(text => ({ text, date: null })), schedule, new Date(2026, 11, 16, 7));
  await act(async () => button('Add 3 tasks').onPress());
  assert.deepEqual(saved.map(({ task }) => task.subjectId), [0, 1, 4].map(index => schedule.subjects[index].id));
  assert.deepEqual(saved.map(({ task }) => task.lessonRef.date), ['2026-12-22', '2026-12-16', '2026-12-18']);
  assert.equal(saved[0].task.lessonRef.start, '10:00');
  assert.deepEqual(saved.map(({ task }) => task.estimatedMinutes), [90, 45, 120]);
  assert.equal(saved[2].task.difficulty, 'hard');
  assert.equal(saved[2].task.subtasks.length, 3);
  assert.ok(saved[2].task.subtasks.every(step => step.id && step.title && !step.completed));
});

test('a remembered abbreviation resolves ambiguity only in the destination schedule', async t => {
  const { createTaskSubjectMatcher } = load('utils/taskSubjectMatching.js', {});
  const groups = [{ label: 'Бази даних', subjectId: 'db' }, { label: 'Безпека даних', subjectId: 'security' }];
  assert.equal(createTaskSubjectMatcher(groups)('Звіт з БД').length, 2);
  const aliases = [{ name: 'БД', subjectId: 'db' }, { name: 'алг', subjectId: 'unknown' }];
  assert.deepEqual(createTaskSubjectMatcher(groups, aliases)('Звіт з БД'), [groups[0]]);
  assert.deepEqual(createTaskSubjectMatcher(groups, aliases)('Звіт з алг'), []);
  const { tree, button } = await review(t, [{ text: 'Звіт з БД', date: null }]);
  assert.equal(tree.root.findAllByProps({ children: 'Which subject is this for?' }).length, 0);
  assert.equal(tree.root.findAllByProps({ children: 'Linked to classes · 0 of 1' }).length, 0);
  await act(async () => button('Link to a class').onPress());
  assert.ok(tree.root.findByProps({ children: 'Which subject is this for?' }));
  await act(async () => button('Math').onPress());
  assert.ok(button('Math').desc.includes('Automatic'));
});

test('demo handles numbered and bulleted imports without splitting titles or dependent clauses', () => {
  const { parseDemoLines } = require('../functions/src/taskAssistantContract.cjs');
  assert.deepEqual(parseDemoLines('1. Read lab 4. 2. Write about p. 12 3. Prepare slides'),
    ['Read lab 4', 'Write about p. 12', 'Prepare slides']);
  assert.deepEqual(parseDemoLines('1) Здати звіт, 2) Пояснити, як зробити звіт\n• Вивчити тему 6\n- Доробити есе'),
    ['Здати звіт', 'Пояснити, як зробити звіт', 'Вивчити тему 6', 'Доробити есе']);
  const rename = 'Перейменуй «Дані; первинні» на «Дані; підсумкові»';
  const edit = 'Rename "Read and write" to “Study, review and solve”';
  assert.deepEqual(parseDemoLines(rename + '; ' + edit), [rename, edit]);
  assert.deepEqual(parseDemoLines('1) Do 1 2) Do 2 3) Do 3 4) Do 4 5) Do 5 6) Do 6'), null);
});

test('demo splits mixed edit and move commands with quoted separators in either language', () => {
  const { parseDemoLines } = require('../functions/src/taskAssistantContract.cjs');
  const { prepareTaskDraft } = load('utils/taskDraftReview.js', {});
  const lines = parseDemoLines('Перейменуй «Тема, розділ 2» на «Вступ» і перенести есе на п’ятницю, ' +
    'відредагуй звіт на «План та результати», please reschedule Lab to Monday and change Report to Review');
  assert.deepEqual(lines.map(text => {
    const { operation, target, text: destination } = prepareTaskDraft({ text }, [], 'uk');
    return [operation, target, destination];
  }), [
    ['edit', 'Тема, розділ 2', 'Вступ'], ['move', 'есе', 'п’ятницю'], ['edit', 'звіт', 'План та результати'],
    ['move', 'Lab', 'Monday'], ['edit', 'Report', 'Review'],
  ]);
});

test('edits require one exact target and repeated edits cannot overwrite one another', () => {
  const { prepareTaskDraft, reviewTaskDrafts, findDraftTargets } = load('utils/taskDraftReview.js', {});
  const { createTaskDraftResolver } = load('utils/taskDraftLinking.js', {});
  const tasks = [{ id: '10', text: 'Lab 10', updatedAt: 10 }];
  for (const title of ['Lab 1', 'Lab', '?']) {
    assert.equal(prepareTaskDraft({ text: 'Move ' + title + ' to Friday' }, tasks, 'en').targetId, undefined);
  }
  assert.deepEqual(findDraftTargets(tasks, 'Lab'), tasks);
  assert.deepEqual(findDraftTargets(tasks, 'Lab 1'), []);
  const edits = ['Rename Lab 10 to Report', 'Move lab 10 to Friday']
    .map(text => prepareTaskDraft({ text }, tasks, 'en'));
  const rows = reviewTaskDrafts(edits, tasks, createTaskDraftResolver({ id: 'studio', tasks }, new Date()));
  assert.equal(rows[0].blocked, false);
  assert.equal(rows[1].repeatedTarget, true);
  assert.equal(rows[1].blocked, true);
});

test('all same-title targets can be selected and distinguished by subject and time', async t => {
  const tasks = Array.from({ length: 11 }, (_, index) => ({
    id: String(index), text: 'Lab', updatedAt: index,
    subjectId: index === 10 ? 'math' : 'physics',
    lessonRef: { date: '2026-12-18', start: index === 10 ? '12:00' : '08:30', end: '13:00' },
  }));
  const { tree, button } = await review(t, [{ text: 'Rename Lab to Lab report', date: null }], { ...studio, tasks });
  assert.equal(button('Save').disabled, true);
  await act(async () => button('Show more matches').onPress());
  const options = tree.root.findAllByType('Choice');
  assert.equal(options.length, tasks.length);
  assert.match(options.at(-1).props.hint, /Math.*12:00/);
  await act(async () => options.at(-1).props.onPress());
  assert.equal(button('Save').disabled, false);
  assert.match(button('Edit task').desc, /Lab.*Math.*12:00/);
});

test('exact duplicate drafts require confirmation and users can change estimates and priority', async t => {
  const { tree, button, saved } = await review(t, [{ text: 'Write report!', date: null }],
    { ...studio, tasks: [{ id: 'old', text: 'Write report' }] });
  assert.equal(button('Add 1 task').disabled, true);
  await act(async () => tree.root.findByProps({ accessibilityLabel: 'Add another copy' }).props.onValueChange(true));
  await act(async () => button('Estimated time · 1 h 30 min').onPress());
  await act(async () => button('30 min').onPress());
  await act(async () => button('High priority').onPress());
  await act(async () => button('Add 1 task').onPress());
  assert.equal(saved[0].task.estimatedMinutes, 30);
  assert.equal(saved[0].task.priority, 'high');
});

test('renaming requires confirmation for this specific copy only', async t => {
  const tasks = ['Report', 'Essay', 'Lab'].map((text, index) => ({ id: String(index), text, updatedAt: 1 }));
  const { tree, button, input } = await review(t, [{ text: 'Rename Report to Essay', date: null }], { ...studio, tasks });
  assert.equal(button('Save').disabled, true);
  const approval = () => tree.root.findByProps({ accessibilityLabel: 'Keep both tasks' }).props;
  await act(async () => approval().onValueChange(true));
  assert.equal(button('Save').disabled, false);
  await act(async () => input().onChangeText('Lab'));
  assert.equal(approval().value, false);
  assert.equal(button('Save').disabled, true);
});

test('a move without a typed destination can be resolved by picking the new class', async t => {
  const tasks = [{ id: '1', text: 'Report', updatedAt: 1 }];
  const { tree, button } = await review(t, [{ text: 'Move Report', date: null }], { ...studio, tasks });
  assert.equal(button('Save').disabled, true);
  await act(async () => button('Link to a class').onPress());
  const choice = tree.root.findAllByType('Choice').find(node => node.props.label.startsWith('Math · '));
  await act(async () => choice.props.onPress());
  assert.equal(button('Save').disabled, false);
});

test('review checks resulting assignments across moves and edits and ignores deleted or replaced originals', () => {
  const { prepareTaskDraft, reviewTaskDrafts } = load('utils/taskDraftReview.js', {});
  const { createTaskDraftResolver } = load('utils/taskDraftLinking.js', {});
  const tasks = [
    { id: '1', text: 'Report', updatedAt: 1, subjectId: 'math' },
    { id: '2', text: 'Report', updatedAt: 2, subjectId: 'physics', lessonRef: { date: '2026-12-17', start: '10:00' } },
    { id: '3', text: 'Lab', updatedAt: 3, isDeleted: true },
  ];
  const resolve = createTaskDraftResolver({ ...studio, id: 'studio', tasks }, new Date(2026, 11, 16, 8));
  const prepare = text => prepareTaskDraft({ text }, tasks, 'en');
  const move = { ...prepare('Move Report to фізику'), targetId: '1', previousUpdatedAt: 1 };
  const [conflict] = reviewTaskDrafts([move], tasks, resolve);
  assert.equal(conflict.blocked, true);
  const approvals = { [move.id]: conflict.duplicateKey };
  assert.equal(reviewTaskDrafts([move], tasks, resolve, approvals)[0].blocked, false);
  const changed = [tasks[0], { ...tasks[1], updatedAt: 4 }];
  assert.equal(reviewTaskDrafts([move], changed, resolve, approvals)[0].blocked, true);
  const rename = { ...prepare('Rename Report to Lab'), targetId: '2', previousUpdatedAt: 2 };
  assert.ok(reviewTaskDrafts([move, rename], tasks, resolve).every(row => !row.blocked));
  assert.equal(prepare('Rename Lab to Final').targetId, undefined);
  const deleted = reviewTaskDrafts([rename], [tasks[0], { ...tasks[1], isDeleted: true }], resolve)[0];
  assert.ok(deleted.stale && deleted.blocked);
});

test('assistant moves preserve completed deadlines when a manual date replaces a class', () => {
  const { prepareTaskDraft, reviewTaskDrafts, buildTaskBatch } = load('utils/taskDraftReview.js', {});
  const { createTaskDraftResolver } = load('utils/taskDraftLinking.js', {});
  const due = new Date(2026, 11, 14, 8, 30).getTime();
  const done = { id: 'a', text: 'Read', completed: true, updatedAt: 1, completedAt: due + 60000,
    lessonRef: { scheduleId: 's', date: '2026-12-14', lessonIndex: 0, subjectId: 'math', start: '07:00' } };
  const schedule = { id: 's', repeat: 1, start_time: '08:30', duration: 45,
    schedule: [{ week1: ['math'] }], subjects: [{ id: 'math', name: 'Math' }],
    tasks: [done, { ...done, id: 'b', text: 'Write', completedDeadline: due - 60000 }] };
  const manualRef = { scheduleId: schedule.id, date: '2026-12-15' };
  const drafts = schedule.tasks.map(({ text }) => ({
    ...prepareTaskDraft({ operation: 'move', target: text, text, date: manualRef.date }, schedule.tasks, 'en'),
    manualRef, relink: true,
  }));
  const rows = reviewTaskDrafts(drafts, schedule.tasks, createTaskDraftResolver(schedule, new Date(2026, 11, 14)));
  assert.ok(rows.every(row => !row.blocked));
  const { tasks, edits } = buildTaskBatch(schedule, rows, 2);
  let data = { schedules: [schedule] };
  const actions = load('hooks/useTaskActions.js', {
    react: { useCallback: callback => callback },
    '../context/ScheduleProvider': { useScheduleActions: () => ({ setData: update => { data = update(data); } }) },
    '../services/attachmentService': { normalizeAttachmentDraftList: () => [] },
  }).default();
  assert.equal(actions.addTasks(schedule.id, tasks, edits), true);
  assert.deepEqual(data.schedules[0].tasks.map(task => task.lessonRef.date), [manualRef.date, manualRef.date]);
  assert.deepEqual(data.schedules[0].tasks.map(task => task.completedDeadline), [due, due - 60000]);
});

test('create, edit and move apply together, preserve existing details and never overwrite a concurrent change', () => {
  const { prepareTaskDraft, reviewTaskDrafts, buildTaskBatch } = load('utils/taskDraftReview.js', {});
  const { createTaskDraftResolver } = load('utils/taskDraftLinking.js', {});
  const schedule = { ...studio, id: 'studio', tasks: [
    { id: '1', text: 'Есе', completed: false, updatedAt: 10, attachments: [{ fileId: 'file' }], subjectId: 'math' },
    { id: '2', text: 'Звіт', completed: false, updatedAt: 20, tags: ['test'] },
  ] };
  const drafts = ['Перенеси «Есе» на фізику', 'Перейменуй «Звіт» на «Звіт з фізики»', 'Терміново здати тест 20 хв']
    .map(text => prepareTaskDraft({ text }, schedule.tasks, 'uk'));
  const rows = reviewTaskDrafts(drafts, schedule.tasks, createTaskDraftResolver(schedule, new Date(2026, 11, 16)));
  assert.deepEqual(rows.map(row => row.operation), ['move', 'edit', 'create']);
  assert.ok(rows.every(row => !row.blocked));
  const { tasks, edits } = buildTaskBatch(schedule, rows, 30);
  assert.equal(tasks[0].estimatedMinutes, 20);
  assert.equal(tasks[0].priority, 'high');
  let data = { schedules: [schedule] };
  const actions = load('hooks/useTaskActions.js', {
    react: { useCallback: callback => callback },
    '../context/ScheduleProvider': { useScheduleActions: () => ({ setData: update => { data = update(data); } }) },
    '../services/attachmentService': { normalizeAttachmentDraftList: () => [] },
  }).default();
  assert.equal(actions.addTasks('studio', tasks, [edits[0], { ...edits[1], previousUpdatedAt: 19 }]), false);
  assert.equal(data.schedules[0], schedule);
  assert.equal(actions.addTasks('studio', tasks, edits), true);
  const [moved, renamed] = data.schedules[0].tasks;
  assert.equal(moved.subjectId, 'physics');
  assert.equal(moved.text, 'Есе');
  assert.equal(moved.lessonRef.start, '10:00');
  assert.deepEqual(moved.attachments, schedule.tasks[0].attachments);
  assert.equal(renamed.text, 'Звіт з фізики');
  assert.deepEqual(renamed.tags, ['test']);
  assert.equal(actions.undoTaskBatch('studio', [{ id: tasks[0].id, updatedAt: 29 }]), false);
  assert.equal(actions.undoTaskBatch('studio', tasks), true);
  assert.deepEqual(data.schedules[0].tasks, [moved, renamed]);
});

function sessionStorage() {
  const records = new Map();
  return {
    getItem: async key => records.get(key) || null, setItem: async (key, value) => records.set(key, value),
    getAllKeys: async () => [...records.keys()], multiRemove: async keys => keys.forEach(key => records.delete(key)),
    current: () => JSON.parse(records.get('task_assistant:user:studio')),
  };
}

async function openChat(chat, label) {
  await act(async () => chat.button('Chat history').onPress());
  await act(async () => chat.button(label).onPress());
}

async function sendLive(chat, message) {
  await act(async () => chat.tree.root.findByProps({ accessibilityLabel: 'What should change?' }).props.onChangeText(message));
  const send = chat.button('Send to OpenAI');
  assert.equal(send.disabled, false);
  await act(async () => send.onPress());
}

test('the first OpenAI send needs explicit permission, even after a legacy introduction', async t => {
  const storage = sessionStorage();
  await storage.setItem('task_assistant:user:studio', JSON.stringify({ introduced: 'task-chat-v3' }));
  const pending = Promise.withResolvers();
  const confirm = t.mock.fn(() => pending.promise);
  const alert = t.mock.fn();
  const options = { storage, confirmed: true, isOnline: false, mocks: {
    '../../../../context/AppDialogContext': { useAppDialog: () => ({ confirm, alert }) },
  } };
  const chat = await renderAssistant(t, false, 'studio', options);
  const details = 'More about privacy';
  await act(async () => chat.button(details).onPress());
  const { message } = alert.mock.calls[0].arguments[0];
  for (const part of ['8,000', 'text excerpts', '30 days', 'background', 'speech service']) assert.ok(message.includes(part));
  assert.equal(confirm.mock.callCount(), 0);
  await sendLive(chat, 'Read chapter two');
  await act(async () => chat.button('Send to OpenAI').onPress());
  assert.equal(confirm.mock.callCount(), 1);
  const prompt = confirm.mock.calls[0].arguments[0];
  assert.equal(prompt.confirmLabel, 'Agree and send');
  assert.match(prompt.message, /OpenAI.*\n\n.*background/);
  assert.deepEqual(storage.current().queue, []);
  await act(async () => pending.resolve(false));
  assert.equal(chat.input().value, 'Read chapter two');
  assert.deepEqual(storage.current().queue, []);
  assert.equal(storage.current().introduced, null);
  confirm.mock.mockImplementation(async () => true);
  await act(async () => chat.button('Send to OpenAI').onPress());
  assert.deepEqual(storage.current().queue[0].messages, ['Read chapter two']);
  assert.equal(chat.tree.root.findAllByProps({ label: details }).length, 0);
  await act(async () => chat.button('Chat settings').onPress());
  assert.ok(chat.button(details));
  await act(async () => chat.tree.unmount());
  const next = await renderAssistant(t, false, 'studio', options);
  await sendLive(next, 'Read chapter three');
  assert.equal(confirm.mock.callCount(), 2);
  await next.switchTarget('school');
  await sendLive(next, 'Review notes');
  assert.equal(confirm.mock.callCount(), 3);
});

test('declining dictation keeps the microphone off and accepting it does not authorize OpenAI', async t => {
  const dictate = t.mock.fn(async () => ({ results: ['Study math'] }));
  const confirm = t.mock.fn(async () => false);
  const storage = sessionStorage();
  const chat = await renderAssistant(t, false, 'studio', { storage, confirmed: true, os: 'android', mocks: {
    expo: nativeSpeech(dictate),
    '../../../../context/AppDialogContext': { useAppDialog: () => ({ confirm }) },
  } });
  await act(async () => chat.button('Dictate').onPress());
  assert.equal(dictate.mock.callCount(), 0);
  assert.match(confirm.mock.calls[0].arguments[0].message, /Android.*class names/);
  confirm.mock.mockImplementation(async ({ confirmLabel }) => confirmLabel === 'Dictate');
  await act(async () => chat.button('Dictate').onPress());
  assert.equal(dictate.mock.callCount(), 1);
  assert.equal(storage.current().voiceNotice, true);
  await act(async () => chat.button('Send to OpenAI').onPress());
  assert.equal(confirm.mock.calls[2].arguments[0].confirmLabel, 'Agree and send');
  assert.equal(storage.current().transcript, 'Study math');
  assert.deepEqual(chat.requests.filter(Boolean), []);
});

test('a class accepts short time and day corrections in one review without a second AI request', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 16, 14).getTime() });
  const storage = sessionStorage();
  let saved;
  const chat = await renderAssistant(t, false, 'studio', { confirmed: true, storage, os: 'android',
    studio: { ...studio, subjects: [] },
    items: [{ operation: 'addClass', text: 'Фізика', subjectName: 'Фізика', date: null, start: null, end: null }],
    onAdd: (id, tasks, edits, plan) => { saved = plan.next; },
  });
  await sendLive(chat, 'Поставь физику с 5 по 7 пожалуйста');
  assert.equal(chat.button('Save').disabled, true);
  assert.ok(chat.tree.root.findByProps({ children: 'What day is this class?' }));
  const initial = storage.current().drafts[0];
  assert.deepEqual([initial.createSubject, initial.newName, initial.start, initial.end], [true, 'Фізика', '05:00', '07:00']);
  await act(async () => chat.tree.root.findByProps({ accessibilityLabel: 'Room' }).props.onChangeText('1-13'));
  await chat.online(false);
  await sendLive(chat, 'С 5 по 7 говорю');
  await sendLive(chat, 'на понеділок');
  const session = storage.current();
  assert.deepEqual(session.turns.map(turn => turn.status), ['revised', 'revised', undefined]);
  assert.deepEqual(session.drafts, [{ ...initial, room: '1-13', date: '2026-12-21' }]);
  assert.deepEqual(session.queue, []);
  assert.deepEqual(session.reviews, []);
  assert.equal(chat.requests.filter(Boolean).length, 1);
  assert.equal(saved, undefined);
  assert.equal(chat.button('Save').disabled, false);
  await act(async () => chat.button('Save').onPress());
  assert.equal(saved.subjects[0].name, 'Фізика');
  assert.equal(saved.dateLessons[0].lessons[0].room, '1-13');
  assert.equal(storage.current().drafts, null);
});

test('a proposed timetable stays in one review until the user saves all classes', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 16, 14).getTime() });
  const names = ['Математика', 'Фізика', 'Історія', 'Хімія', 'Біологія'];
  let saved;
  const chat = await renderAssistant(t, false, 'studio', { confirmed: true,
    studio: { ...studio, subjects: [{ id: 'chemistry', name: 'Хімія' }], schedule: Array.from({ length: 7 }, () => ({})) },
    items: names.map((text, index) => ({ operation: 'addClass', text, subjectName: text, date: '2026-12-' + (21 + index),
      start: '10:00', end: '11:20', scope: 'once' })),
    onAdd: (id, tasks, edits, plan) => { saved = plan.next; },
  });
  await sendLive(chat, 'забий розклад парами, не важливо якими і коли, просто забий');
  assert.equal(saved, undefined);
  assert.equal(chat.button('Save').disabled, false);
  await act(async () => chat.button('Save').onPress());
  assert.equal(saved.subjects.length, names.length);
  assert.deepEqual(saved.dateLessons.map(day => saved.subjects.find(s => s.id === day.lessons[0].subjectId).name), names);
});

test('a language request stays in the chat, and an extra class keeps the first review', async t => {
  const storage = sessionStorage();
  const chat = await renderAssistant(t, false, 'studio', { confirmed: true, storage, studio,
    respond: async ({ requestId, context }) => ({ requestId, quota, revisesDraft: !!context, tasks: [{ operation: 'addClass', text: 'Math',
      subjectName: 'Math', date: '2026-12-21', start: null, end: null }] }),
  });
  await sendLive(chat, 'What');
  await sendLive(chat, 'English pls');
  assert.ok(chat.tree.root.findByProps({ children: 'I’ll reply in English in this chat.' }));
  assert.equal(chat.requests.filter(Boolean).length, 0);
  await sendLive(chat, 'Hey dickhead put math on Monday');
  assert.deepEqual(chat.requests.at(-1).messages, ['put math on Monday']);
  assert.equal(chat.requests.at(-1).context, undefined);
  assert.equal(chat.requests.at(-1).replyLanguage, 'en');
  assert.ok(chat.tree.root.findByProps({ children: 'What time does the class start?' }));
  const first = storage.current().requestId;
  await sendLive(chat, 'И ещё на вторник с 22 по 23');
  assert.deepEqual(chat.requests.at(-1).context, [{ text: 'put math on Monday', today: chat.requests[1].today, state: 'draft' }]);
  assert.equal(storage.current().requestId, first);
  assert.equal(storage.current().reviews[0].drafts[0].start, '22:00');
  await openChat(chat, 'New chat');
  await sendLive(chat, 'Add physics');
  assert.equal(chat.requests.at(-1).context, undefined);
  assert.equal(chat.requests.at(-1).replyLanguage, undefined);
  await openChat(chat, 'What');
  assert.equal(storage.current().replyLanguage, 'en');
});

test('a revision replaces only an untouched draft and a retry freezes its original context', async t => {
  const storage = sessionStorage();
  let attempts = 0;
  const chat = await renderAssistant(t, false, 'studio', { confirmed: true, storage, respond: async ({ requestId }) => {
    if (++attempts === 3) throw Error('unavailable');
    return { requestId, quota, tasks: [{ text: 'Read chapter two', date: attempts === 1 ? null : '2026-12-21' }],
      revisesDraft: attempts > 1 };
  } });
  await sendLive(chat, 'Read chapter two');
  await sendLive(chat, 'Make it next Monday');
  assert.equal(storage.current().turns[0].status, 'revised');
  assert.equal(storage.current().drafts[0].date, '2026-12-21');
  assert.deepEqual(storage.current().reviews, []);
  await sendLive(chat, 'Actually on Friday');
  const attempt = chat.requests.at(-1);
  assert.deepEqual(attempt.context.map(turn => turn.text), ['Read chapter two', 'Make it next Monday']);
  assert.deepEqual(storage.current().queue[0].context, attempt.context);
  await act(async () => chat.input().onChangeText('Private manual edit'));
  await act(async () => chat.button('Try again').onPress());
  assert.deepEqual(chat.requests.at(-1), attempt);
  assert.equal(storage.current().drafts[0].text, 'Private manual edit');
  assert.equal(storage.current().reviews.length, 1);
});

test('a queued follow-up takes context from its own chat after reopening, without replaying attachments or local edits', async t => {
  const storage = sessionStorage();
  const options = { confirmed: true, storage, items: [{ text: 'Read chapter two', date: null }] };
  const chat = await renderAssistant(t, false, 'studio', options);
  await sendLive(chat, 'Read chapter two');
  await act(async () => chat.input().onChangeText('Edited locally'));
  await chat.online(false);
  await sendLive(chat, 'Also chapter three');
  await sendLive(chat, 'Help');
  await sendLive(chat, 'Add a report');
  assert.equal(storage.current().queue.length, 2);
  await openChat(chat, 'New chat');
  await sendLive(chat, 'Write an essay');
  await act(async () => chat.tree.unmount());
  const resumed = await renderAssistant(t, false, 'studio', options);
  const [second, third, fresh] = resumed.requests.filter(Boolean);
  assert.deepEqual(second.context.map(item => item.text), ['Read chapter two']);
  assert.deepEqual(third.context.map(item => item.text), ['Read chapter two', 'Also chapter three']);
  assert.equal(fresh.context, undefined);
  assert.doesNotMatch(JSON.stringify(resumed.requests), /Edited locally/);
});

test('context keeps the newest complete messages by size and stops at a privacy boundary', async () => {
  const { assistantContext } = load('utils/assistantConversation.js', {});
  const item = { id: 'new', messages: ['One', 'Two', 'Three', 'Four', 'Five'], version: 'task-chat-v3', scheduleIds: ['studio'] };
  const earlier = Array.from({ length: 25 }, (_, index) => ({
    id: String(index), messages: ['Read chapter ' + index], today: '2026-12-16',
    scheduleIds: ['studio'], reply: [{ text: 'Private' }],
  }));
  const context = async (turns, patch = {}) => (await assistantContext({ turns: [...turns, item] }, { ...item, ...patch })).context;
  assert.deepEqual((await context(earlier)).map(entry => entry.text), earlier.map(entry => entry.messages[0]));
  const long = earlier.map(turn => ({ ...turn, messages: [turn.messages[0].padEnd(700, 'я')] }));
  const recent = await context(long);
  assert.deepEqual(recent.map(entry => entry.text), long.slice(-10).map(entry => entry.messages[0]));
  assert.ok(JSON.stringify(recent).length <= 8000);
  const batch = { ...long[0], messages: ['Older'.padEnd(800, 'x'), 'Keep this too'] };
  assert.deepEqual((await context([batch, ...long.slice(-10)])).map(entry => entry.text),
    ['Keep this too', ...recent.map(entry => entry.text)]);
  assert.equal(await context(earlier, { version: 'task-chat-v2' }), undefined);
  assert.equal(await context(earlier, { version: 'task-drafts-v1' }), undefined);
  assert.equal(await context(earlier, { repeat: true }), undefined);
  for (const patch of [{ status: 'discarded' }, { status: 'cancelled' }, { status: 'rejected' }, { today: undefined },
    { results: [{ undone: true }] }, { scheduleIds: ['other'] }, { files: [{ name: 'private.pdf' }] },
    { messages: ['name@example.org'] }]) assert.equal(await context([...earlier, { ...earlier[0], ...patch }]), undefined);
});

test('chat context crosses archived pages without opening them in the UI', async t => {
  const storage = sessionStorage();
  const { saveAssistantSession, loadAssistantSession } = load('services/taskAssistantStorage.js', {
    '@react-native-async-storage/async-storage': storage,
  });
  const initial = await loadAssistantSession('user', 'studio');
  const turns = Array.from({ length: 48 }, (_, i) => ({
    id: 'old' + i, messages: ['Read chapter ' + i], scheduleIds: ['studio'], today: '2026-12-15', status: 'empty',
  }));
  const saved = await saveAssistantSession('user', 'studio', { ...initial, turns, launch: 'first-launch' });
  await saveAssistantSession('user', 'studio', saved);
  assert.equal(storage.current().archive, 2);
  const chat = await renderAssistant(t, false, 'studio', { confirmed: true, storage });
  await sendLive(chat, 'Also read chapter 49');
  assert.deepEqual(chat.requests.at(-1).context.map(item => item.text), turns.map(turn => turn.messages[0]));
  assert.equal(storage.current().turns.length, 17);
});

test('a cancelled request is not put back in the queue when its history finishes loading', async () => {
  let finish;
  const page = new Promise(resolve => { finish = resolve; });
  const reads = [];
  const { deliverNext, enqueueMessage } = load('services/taskAssistantQueue.js', {
    './taskAssistantService': {},
    './taskAssistantStorage': { loadAssistantPage: (...args) => { reads.push(args); return page; } },
  });
  const queue = enqueueMessage([], 'Move it', 'live', ['studio'], 'en', undefined, undefined, 'current');
  const state = { session: { chatId: 'current', archive: 1, queue, turns: [{ id: queue[0].id }] } };
  const store = { snapshot: () => state, update: patch => Object.assign(state, patch),
    change: () => assert.fail('A cancelled request must not be saved again') };
  const job = deliverNext(store, 'user', { id: 'studio' }, 'en');
  assert.deepEqual(reads, [['user', 'studio', 1, 'current']]);
  state.session = { ...state.session, queue: [] };
  finish([{ id: 'old', today: '2026-12-16', scheduleIds: ['studio'], messages: ['Read'], status: 'empty' }]);
  await job;
  assert.equal(state.sending, null);
  assert.deepEqual(state.session.queue, []);
});

test('reopening the queue preserves frozen history and renews the old chat notice', async () => {
  const storage = sessionStorage();
  const { saveAssistantSession, loadAssistantSession } = load('services/taskAssistantStorage.js', {
    '@react-native-async-storage/async-storage': storage,
  });
  const entry = { text: 'Math on Tuesday', today: '2026-12-16', state: 'draft' };
  const old = { id: 'old', version: 'task-chat-v2', today: entry.today, messages: ['At 9'], attempts: 1, context: [entry] };
  const current = { ...old, id: 'new', version: 'task-chat-v3', context: Array(15).fill(entry) };
  await saveAssistantSession('user', 'studio', { queue: [old, current], introduced: old.version, voiceIntro: old.version });
  const session = await loadAssistantSession('user', 'studio');
  assert.deepEqual(session.queue, [old, current]);
  assert.equal(session.introduced, null);
  assert.notEqual(session.voiceIntro, current.version);
  await saveAssistantSession('user', 'studio', { queue: [{ ...old, context: current.context }] });
  await assert.rejects(loadAssistantSession('user', 'studio'), /invalid-queue/);
});

test('class requests leave names out of teacher fields and keep negations and course titles intact', () => {
  const { assistantMessageText } = load('utils/assistantConversation.js', {});
  assert.equal(assistantMessageText('Йоу, пупсик, можешь поставить на понедельник химию, с 13 по 15, преподаватель Иванов Иван. Аудитория 1-13.'),
    'можешь поставить на понедельник химию, с 13 по 15. Аудитория 1-13.');
  assert.equal(assistantMessageText('Ало хуесос дырявый, поставь физику с 5 по 7 пожалуйста'), 'поставь физику с 5 по 7 пожалуйста');
  for (const text of ['Hey do not put math on Monday', 'Write to the teacher', 'Add English on Monday',
    'Привіт, не став фізику', 'Add a teacher training class on Friday']) assert.equal(assistantMessageText(text), text);
});

test('a fresh launch starts empty and a previous reply opens as an independent offline copy', async t => {
  const storage = sessionStorage();
  const first = await renderAssistant(t, true, 'studio', { storage, confirmed: true });
  await sendMessage(first, 'First chat');
  await act(async () => first.button('Add 2 tasks').onPress());
  const firstIds = first.saved.map(entry => entry.task.id);
  await act(async () => first.input().onChangeText('Unsent draft'));
  await act(async () => first.tree.unmount());
  const options = { storage, confirmed: true, isOnline: false, mocks: { 'expo-constants': { sessionId: 'second-launch' } } };
  const chat = await renderAssistant(t, true, 'studio', options);
  assert.equal(chat.input().value, '');
  assert.equal(chat.tree.root.findAllByProps({ children: 'First chat' }).length, 0);
  await sendMessage(chat, 'Second chat');
  await chat.focus(false);
  await chat.focus(true);
  assert.ok(chat.tree.root.findByProps({ children: 'Second chat' }));
  await openChat(chat, 'First chat');
  assert.equal(chat.input().value, 'Unsent draft');
  assert.ok(chat.button('View changes'));
  await act(async () => chat.button('Open a copy of the changes').onPress());
  assert.equal(chat.input().value, 'Read chapter two');
  assert.deepEqual(chat.saved, []);
  assert.deepEqual(chat.requests, []);
  await act(async () => chat.input().onChangeText('Edited copy'));
  await act(async () => chat.button('Add 2 tasks').onPress());
  assert.equal(chat.saved[0].task.text, 'Edited copy');
  assert.ok(chat.saved.every(entry => !firstIds.includes(entry.task.id)));
  assert.equal(storage.current().turns[0].results[0].changes[0].text, 'Read chapter two');
  await openChat(chat, 'Second chat');
  assert.equal(chat.tree.root.findAllByProps({ children: 'First chat' }).length, 0);
  assert.deepEqual(storage.current().queue.map(item => item.messages), [['Second chat']]);
});

test('new chat keeps queued requests and later reviews in their original conversations', async t => {
  const storage = sessionStorage();
  const chat = await renderAssistant(t, true, 'studio', { storage, confirmed: true, isOnline: false,
    respond: async ({ requestId, messages }) => ({ requestId, quota, tasks: [{ text: messages[0], date: null }] }),
  });
  await sendMessage(chat, 'First');
  await openChat(chat, 'New chat');
  await sendMessage(chat, 'Second');
  assert.deepEqual(storage.current().queue.map(item => item.messages), [['First'], ['Second']]);
  await chat.online(true);
  assert.equal(chat.input().value, 'Second');
  assert.equal(chat.tree.root.findAllByProps({ children: 'First' }).length, 0);
  await act(async () => chat.input().onChangeText('Edit second'));
  await openChat(chat, 'First');
  assert.equal(chat.input().value, 'First');
  await act(async () => chat.button('Discard').onPress());
  await act(async () => chat.button('Open a copy of the changes').onPress());
  assert.equal(chat.input().value, 'First');
  await openChat(chat, 'Second');
  assert.equal(chat.input().value, 'Edit second');
  assert.equal(chat.requests.filter(Boolean).length, 2);
});

test('a reply that arrives during a different chat is recoverable after another cold launch', async t => {
  const storage = sessionStorage();
  const response = Promise.withResolvers();
  const chat = await renderAssistant(t, true, 'studio', { storage, confirmed: true,
    respond: async ({ requestId }) => {
      await response.promise;
      return { requestId, quota, tasks: [{ text: 'Delayed draft', date: null }] };
    },
  });
  await sendMessage(chat, 'Waiting for reply');
  await openChat(chat, 'New chat');
  await act(async () => chat.input().onChangeText('Private draft'));
  await act(async () => response.resolve());
  assert.equal(chat.input().value, 'Private draft');
  assert.equal(storage.current().drafts, null);
  assert.equal(storage.current().chats[0].drafts[0].text, 'Delayed draft');
  await act(async () => chat.tree.unmount());
  const next = await renderAssistant(t, true, 'studio', { storage, confirmed: true,
    mocks: { 'expo-constants': { sessionId: 'next-launch' } } });
  assert.equal(next.input().value, '');
  await openChat(next, 'Waiting for reply');
  assert.equal(next.input().value, 'Delayed draft');
  await act(async () => next.button('Discard').onPress());
  await openChat(next, 'Private draft');
  assert.equal(next.input().value, 'Private draft');
  const read = storage.getItem;
  storage.getItem = async key => key.endsWith(':closed') ? null : read(key);
  await openChat(next, 'Waiting for reply');
  assert.match(next.tree.root.findByProps({ accessibilityRole: 'alert' }).props.children, /Couldn’t open/);
  storage.getItem = read;
  await act(async () => next.button('Waiting for reply').onPress());
  assert.ok(next.button('Open a copy of the changes'));
  assert.deepEqual(next.requests, [undefined]);
});

test('saved replies survive a restart, copy and repeat the original text without replacing another draft', async t => {
  const storage = sessionStorage();
  const clipboard = t.mock.fn(async () => true);
  const options = { storage, confirmed: true, mocks: { 'expo-clipboard': { setStringAsync: clipboard } } };
  const first = await renderAssistant(t, true, 'studio', options);
  await sendMessage(first, 'My first request');
  await act(async () => first.input().onChangeText('Edited before saving'));
  await act(async () => first.button('Add 2 tasks').onPress());
  await act(async () => first.input().onChangeText('Still typing'));
  assert.ok(first.button('View changes'));
  await act(async () => first.tree.unmount());
  const chat = await renderAssistant(t, true, 'studio', options);
  assert.deepEqual(chat.requests, [undefined]);
  assert.ok(chat.tree.root.findByProps({ children: '2 tasks added' }));
  await act(async () => chat.button('View changes').onPress());
  const lines = chat.tree.root.findAllByType('Text').map(node => React.Children.toArray(node.props.children).join(''));
  assert.ok(lines.includes('Edited before saving'));
  assert.ok(lines.includes('Finish lab'));
  await act(async () => chat.button('Hide changes').onPress());
  await act(async () => chat.button('Copy message').onPress());
  assert.deepEqual(clipboard.mock.calls[0].arguments, ['My first request']);
  assert.ok(chat.tree.root.findByProps({ children: 'Copied' }));
  await act(async () => chat.button('Send again in demo mode').onPress());
  assert.equal(storage.current().text, 'Still typing');
  assert.deepEqual(chat.requests[1].messages, ['My first request']);
  assert.notEqual(chat.requests[1].requestId, first.requests[1].requestId);
  assert.equal(chat.tree.root.findAllByProps({ children: 'My first request' }).length, 2);
  assert.ok(chat.button('View changes'));
  assert.equal(chat.saved.length, 0);
});

test('cancelling delivery keeps the message offline and clipboard failures leave it selectable', async t => {
  const storage = sessionStorage();
  const chat = await renderAssistant(t, true, 'studio', { storage, confirmed: true, isOnline: false,
    mocks: { 'expo-clipboard': { setStringAsync: async () => false } },
  });
  await sendMessage(chat, 'Study maths');
  await act(async () => chat.button('Chat settings').onPress());
  await act(async () => chat.button('Remove these messages from the queue').onPress());
  await act(async () => chat.button('Chat settings').onPress());
  assert.ok(chat.tree.root.findByProps({ children: 'Sending cancelled.' }));
  await act(async () => chat.button('Copy message').onPress());
  assert.ok(chat.tree.root.findByProps({ children: 'Couldn’t copy. Select the text and copy it manually.' }));
  assert.ok(chat.tree.root.findByProps({ children: 'Study maths', selectable: true }));
  assert.deepEqual(storage.current().queue, []);
  assert.deepEqual(storage.current().turns[0].messages, ['Study maths']);
  await chat.online(true);
  assert.deepEqual(chat.requests, [undefined]);
});

test('legacy prompts, including duplicates, migrate once and history pages survive a failed write', async t => {
  const storage = sessionStorage();
  const service = load('services/taskAssistantStorage.js', { '@react-native-async-storage/async-storage': storage });
  const key = 'task_assistant:user:studio';
  const requestId = randomUUID();
  const draft = { id: '1', text: 'Read', operation: 'create', estimatedMinutes: 10, difficulty: 'easy',
    priority: 'normal', subtasks: [] };
  await storage.setItem(key, JSON.stringify({ history: ['Read', 'Read', 'First'], requestId, prompts: ['Read'], drafts: [draft] }));
  const session = await service.loadAssistantSession('user', 'studio');
  assert.deepEqual(session.turns.map(turn => turn.messages), [['First'], ['Read'], ['Read']]);
  assert.equal(session.turns.at(-1).id, requestId);
  const turns = Array.from({ length: 40 }, (_, i) => ({ id: randomUUID(), messages: ['Message ' + i], status: 'discarded' }));
  const next = { ...session, turns: [...turns, ...session.turns] };
  const persist = storage.setItem;
  storage.setItem = async (name, value) => {
    if (name === key) throw Error('full');
    return persist(name, value);
  };
  await assert.rejects(service.saveAssistantSession('user', 'studio', next), /full/);
  assert.deepEqual((await service.loadAssistantSession('user', 'studio')).turns, session.turns);
  storage.setItem = persist;
  await service.saveAssistantSession('user', 'studio', next);
  const chat = await renderAssistant(t, true, 'studio', { storage, confirmed: true });
  assert.equal(chat.tree.root.findAllByProps({ children: 'Message 39' }).length, 0);
  await openChat(chat, 'Message 0');
  assert.ok(chat.tree.root.findByProps({ children: 'Message 39' }));
  assert.equal(chat.tree.root.findAllByProps({ children: 'Message 0' }).length, 0);
  await act(async () => chat.button('Show earlier messages').onPress());
  assert.ok(chat.tree.root.findByProps({ children: 'Message 0' }));
  assert.equal(chat.tree.root.findAllByProps({ children: 'Read' }).length, 2);
  assert.deepEqual(chat.requests, [undefined]);
  await act(async () => chat.tree.unmount());
  await service.clearAccountAssistant('user');
  assert.deepEqual(await storage.getAllKeys(), []);
});

test('a later reply can be reviewed first without replacing the earlier edit', async t => {
  const storage = sessionStorage();
  const chat = await renderAssistant(t, true, 'studio', { storage, confirmed: true,
    respond: async ({ messages, requestId }) => ({ quota, requestId, tasks: [{ text: messages[0], date: null }] }),
  });
  await sendMessage(chat, 'First');
  await act(async () => chat.input().onChangeText('Updated first'));
  await sendMessage(chat, 'Second');
  await act(async () => chat.button('Review changes').onPress());
  assert.equal(chat.input().value, 'Second');
  await act(async () => chat.button('Add 1 task').onPress());
  assert.equal(chat.input().value, 'Updated first');
  await act(async () => chat.button('Add 1 task').onPress());
  assert.deepEqual(storage.current().turns.map(turn => turn.results[0].changes[0].text), ['Updated first', 'Second']);
});

test('an unfinished review survives leaving, undo keeps the request and does not overwrite typed text', async t => {
  const storage = sessionStorage();
  const first = await renderAssistant(t, true, 'studio', { storage });
  await act(async () => first.input().onChangeText('Test message'));
  await first.confirmAge();
  await act(async () => first.button('Send to Firebase').onPress());
  await act(async () => first.input().onChangeText('Draft edit'));
  await act(async () => first.tree.unmount());
  const onUndo = t.mock.fn(() => true);
  const next = await renderAssistant(t, true, 'studio', { storage, onUndo });
  assert.equal(next.input().value, 'Draft edit');
  assert.deepEqual(next.requests, [undefined]);
  await act(async () => next.button('Add 2 tasks').onPress());
  assert.equal(next.saved[0].task.text, 'Draft edit');
  await act(async () => next.input().onChangeText('Unsent message'));
  await act(async () => next.button('Undo creation of 2 tasks').onPress());
  assert.deepEqual(onUndo.mock.calls[0].arguments, ['studio', next.saved.map(({ task }) => ({ id: task.id, updatedAt: task.updatedAt }))]);
  assert.ok(next.tree.root.findByProps({ children: 'Test message' }));
  assert.ok(next.tree.root.findByProps({ children: 'Task creation undone.' }));
  assert.equal(next.button('Send again in demo mode').disabled, true);
  assert.equal(next.input().value, 'Unsent message');
  assert.equal(next.button('Send to Firebase').disabled, true);
  await act(async () => next.tree.unmount());
  const service = load('services/taskAssistantStorage.js', { '@react-native-async-storage/async-storage': storage });
  assert.equal((await service.loadAssistantSession('other', 'studio')).text, '');
  assert.equal((await service.loadAssistantSession('user', 'other')).text, '');
  await service.saveAssistantSession('user2', 'studio', { text: 'other' });
  await service.clearAccountAssistant('user');
  assert.equal((await service.loadAssistantSession('user', 'studio')).text, '');
  assert.equal((await service.loadAssistantSession('user2', 'studio')).text, 'other');
});

test('leaving or backgrounding in the same event flushes the latest changes without consent or task details', async t => {
  const storage = sessionStorage();
  let state;
  const first = await renderAssistant(t, true, 'studio', { storage, onStateChange: listener => { state = listener; } });
  await first.confirmAge();
  await act(async () => { first.input().onChangeText('Unsent'); state('background'); });
  assert.equal(storage.current().text, 'Unsent');
  assert.equal(storage.current().adult, undefined);
  assert.equal(storage.current().consent, undefined);
  await act(async () => { first.input().onChangeText('Updated'); first.tree.unmount(); });
  const second = await renderAssistant(t, true, 'studio', { storage });
  assert.equal(second.input().value, 'Updated');
  assert.equal(second.button('Send to Firebase').disabled, true);
  await second.confirmAge();
  await act(async () => second.button('Send to Firebase').onPress());
  await act(async () => { second.input().onChangeText('Final edit'); second.tree.unmount(); });
  const third = await renderAssistant(t, true, 'studio', { storage });
  assert.equal(third.input().value, 'Final edit');
  await act(async () => { third.button('Add 2 tasks').onPress(); third.tree.unmount(); });
  const batch = third.saved.map(({ task }) => ({ id: task.id, updatedAt: task.updatedAt }));
  assert.deepEqual(storage.current().batch, batch);
  assert.equal(storage.current().requestId, null);
  assert.equal(storage.current().drafts, null);
  const onUndo = t.mock.fn(() => false);
  const offline = await renderAssistant(t, true, 'studio', { storage, onUndo, isOnline: false });
  await act(async () => offline.button('Undo creation of 2 tasks').onPress());
  assert.deepEqual(onUndo.mock.calls[0].arguments, ['studio', batch]);
  assert.ok(offline.tree.root.findByProps({ children: 'A task changed. Check the group in Tasks.' }));
  assert.equal(storage.current().batch, null);
  assert.deepEqual(offline.requests, []);
});

test('failed storage reads preserve the original session and clearing unsent text preserves discarded turns', async t => {
  const setItem = t.mock.fn(async () => {});
  const failed = await renderAssistant(t, true, 'studio', { storage: { getItem: async () => { throw Error(); }, setItem } });
  assert.match(failed.tree.root.findByProps({ accessibilityRole: 'alert' }).props.children, /Copy your text/);
  await act(async () => { failed.input().onChangeText('temporary'); failed.tree.unmount(); });
  assert.equal(setItem.mock.callCount(), 0);
  const storage = sessionStorage();
  const form = await renderAssistant(t, false, 'studio', { storage });
  await act(async () => form.input().onChangeText('Remove me'));
  await form.confirmAge();
  await act(async () => form.button('Send to OpenAI').onPress());
  await act(async () => form.button('Discard').onPress());
  assert.equal(storage.current().requestId, null);
  assert.equal(form.tree.root.findAllByType('Input').length, 1);
  assert.equal(form.input().value, '', 'discard must not copy a sent message back into the composer');
  await act(async () => form.input().onChangeText('Another unsent message'));
  await act(async () => form.button('Chat settings').onPress());
  assert.equal(form.tree.root.findAllByProps({ label: 'Clear request history' }).length, 0);
  await act(async () => form.button('Clear unsent message').onPress());
  assert.deepEqual(storage.current().turns[0].messages, ['Remove me']);
  assert.equal(storage.current().turns[0].status, 'discarded');
  assert.equal(storage.current().text, '');
});

test('retrying a failed read restores the offline queue and keeps text entered in the meantime', async t => {
  const storage = sessionStorage();
  const first = await renderAssistant(t, true, 'studio', { storage, confirmed: true, isOnline: false });
  await sendMessage(first, 'Finish lab');
  await act(async () => { first.input().onChangeText('Read'); first.tree.unmount(); });
  const { queue } = storage.current();
  const read = storage.getItem;
  storage.getItem = async () => { throw Error('locked'); };
  const next = await renderAssistant(t, true, 'studio', { storage, confirmed: true, isOnline: false });
  await act(async () => next.input().onChangeText('Prepare slides'));
  assert.deepEqual(storage.current().queue, queue);
  storage.getItem = read;
  await act(async () => next.button('Try again').onPress());
  assert.equal(next.input().value, 'Read\nPrepare slides');
  assert.equal(storage.current().text, next.input().value);
  assert.deepEqual(storage.current().queue, queue);
  assert.equal(next.button('Send to Firebase').disabled, false);
});

test('account cleanup waits for pending edits and rejects late writes without clearing similar account or schedule keys', async () => {
  const storage = sessionStorage();
  const pending = Promise.withResolvers();
  const persist = storage.setItem;
  storage.setItem = async (key, value) => {
    await pending.promise;
    return persist(key, value);
  };
  const { saveAssistantSession, loadAssistantSession, clearAccountAssistant } = load('services/taskAssistantStorage.js', {
    '@react-native-async-storage/async-storage': storage,
  });
  const edits = [
    saveAssistantSession('user', 'a:b', { text: 'One' }),
    saveAssistantSession('user', 'a:b', { text: 'Two' }),
    saveAssistantSession('user:a', 'b', { text: 'Keep' }),
  ];
  const cleanup = clearAccountAssistant('user');
  await assert.rejects(saveAssistantSession('user', 'a:b', { text: 'Late' }), /account-deleted/);
  pending.resolve();
  await Promise.all([...edits, cleanup]);
  assert.equal((await loadAssistantSession('user', 'a:b')).text, '');
  assert.equal((await loadAssistantSession('user:a', 'b')).text, 'Keep');
});

function fileMocks(t, drafts, { analyze = async () => ({ kind: 'pdf', pages: 3, excerpt: 'Lab 3. Measure the pendulum.' }), pick } = {}) {
  const released = t.mock.fn(async () => {});
  const library = files => files.map(({ id, name, mimeType, size, imagePreview }) => ({
    id, fileId: id, name, mimeType, size, storageMode: 'local', ...(imagePreview && { imagePreview }),
  }));
  const attachments = {
    pickAttachmentFiles: pick || (async () => ({ attachments: drafts, errors: [] })),
    pickAttachmentPhotos: async () => ({ attachments: [], errors: [] }), captureAttachmentPhoto: async () => ({ attachments: [], errors: [] }),
    storeAttachmentDrafts: async items => items.map(item => ({ ...item, storageMode: 'local', localUri: 'file:///' + item.id })),
    normalizeAttachmentLibrary: library, deleteLocalAttachmentCaches: released,
    formatAttachmentError: error => error.message, formatFileSize: size => size + ' B',
  };
  const reader = { analyzeAssistantFile: t.mock.fn(analyze), toRecognitionSource: async file => ({ uri: 'copy:' + file.id, photo: true }) };
  return { released, mocks: {
    '../../../../services/attachmentService': attachments, './attachmentService': attachments,
    '../../../../services/assistantFileReader': reader,
  } };
}

test('attached files are read on the device, can be checked and sent with or without text', async t => {
  const storage = sessionStorage();
  const lab = { id: 'lab', name: 'lab3.pdf', mimeType: 'application/pdf', size: 1200 };
  const { released, mocks } = fileMocks(t, [lab, { id: 'scan', name: 'scan.png', mimeType: 'image/png', size: 900 }]);
  const confirm = t.mock.fn(async () => false);
  mocks['../../../../context/AppDialogContext'] = { useAppDialog: () => ({ confirm }) };
  const chat = await renderAssistant(t, false, 'studio', { storage, confirmed: true, mocks });
  const { button, tree } = chat;
  assert.equal(button('Send to OpenAI').disabled, true);
  await act(async () => button('Attach files').onPress());
  await act(async () => button('Files').onPress());
  assert.deepEqual(storage.current().attached.map(file => [file.name, file.kind, file.file.id]),
    [['lab3.pdf', 'pdf', 'lab'], ['scan.png', 'pdf', 'scan']]);
  assert.equal(button('Send to OpenAI').disabled, false, 'files alone are a message');
  await act(async () => button('scan.png').onPress());
  const excerpt = () => tree.root.findByProps({ accessibilityLabel: 'Text for OpenAI' }).props;
  assert.equal(excerpt().value, 'Lab 3. Measure the pendulum.');
  await act(async () => excerpt().onChangeText('Scanned timetable'));
  await act(async () => button('Remove “scan.png”').onPress());
  assert.deepEqual(released.mock.calls[0].arguments[0].map(file => file.id), ['scan']);
  await act(async () => button('lab3.pdf').onPress());
  await act(async () => excerpt().onChangeText('Lab 3 instructions'));
  await act(async () => button('Send to OpenAI').onPress());
  assert.equal(confirm.mock.callCount(), 1);
  assert.equal(storage.current().attached[0].excerpt, 'Lab 3 instructions');
  assert.deepEqual(storage.current().queue, []);
  assert.deepEqual(chat.requests.filter(Boolean), []);
  confirm.mock.mockImplementation(async () => true);
  await act(async () => button('Send to OpenAI').onPress());
  const sent = chat.requests.at(-1);
  assert.deepEqual(sent.messages, ['']);
  assert.deepEqual(sent.files.map(({ message, name, excerpt, pages }) => ({ message, name, excerpt, pages })),
    [{ message: 0, name: 'lab3.pdf', excerpt: 'Lab 3 instructions', pages: 3 }]);
  assert.deepEqual(storage.current().attached, []);
  assert.deepEqual(storage.current().turns[0].files, [{ message: 0, name: 'lab3.pdf', mimeType: 'application/pdf' }]);
  assert.equal(released.mock.callCount(), 1, 'a sent file stays until the reply is reviewed');
});

test('a photo without text keeps a local thumbnail and offers schedule import after the task and class actions', async t => {
  const storage = sessionStorage();
  const uri = 'data:image/jpeg;base64,/9j/2Q==';
  const photo = { id: 'pic', name: 'pic.webp', mimeType: 'image/webp', size: 900, imagePreview: { uri } };
  const { mocks } = fileMocks(t, [photo], { analyze: async () => ({ kind: 'image' }) });
  let modal;
  const { tree, button, requests } = await renderAssistant(t, false, 'studio', {
    storage, confirmed: true,
    respond: async ({ requestId }) => ({ requestId, quota, tasks: [], files: [{ ref: 'f1', summary: 'Unknown.' }] }),
    mocks: { ...mocks, '../../../../config/scheduleRecognition': { showScheduleRecognition: true },
      '../../../../components/modals/ImportScheduleModal': { default: props => { modal = props; return null; } } },
  });
  await act(async () => button('Attach files').onPress());
  await act(async () => button('Files').onPress());
  assert.equal(tree.root.findByType('Thumbnail').props.source.uri, uri);
  await act(async () => button('pic.webp').onPress());
  assert.ok(tree.root.findByProps({ children: 'No text was found in this photo.' }));
  assert.ok(tree.root.findByProps({ children: 'For this photo, OpenAI will only receive the file name, type and size.' }));
  await act(async () => tree.root.findByType('Thumbnail').props.onError());
  assert.equal(tree.root.findAllByType('Thumbnail').length, 0);
  assert.ok(tree.root.findByType('Image'));
  await act(async () => button('Send to OpenAI').onPress());
  const { describeFiles } = load('utils/assistantFiles.js', {});
  assert.deepEqual(describeFiles(requests.at(-1).files), [{ ref: 'f1', message: 0, kind: 'image', name: 'pic.webp', size: 900 }]);
  assert.deepEqual(storage.current().turns[0].files, [{ message: 0, name: 'pic.webp', mimeType: 'image/webp' }]);
  assert.equal(tree.root.findByType('Thumbnail').props.source.uri, uri);
  assert.ok(tree.root.findByProps({ children: 'No text was found in this photo.' }));
  assert.equal(tree.root.findAllByProps({ children: 'Unknown.' }).length, 0);
  const actions = tree.root.findAllByType('Button').map(node => node.props.label);
  assert.deepEqual(actions.slice(actions.indexOf('New task'), actions.indexOf('Create schedule') + 1),
    ['New task', 'Add to a class', 'Create schedule']);
  assert.equal(button('Create schedule').variant, 'ghost');
  await act(async () => button('Create schedule').onPress());
  assert.deepEqual(modal.initialSources, [{ uri: 'copy:pic', photo: true }]);
});

test('demo mode and a full message keep files out, and a cancelled read keeps earlier files only', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const demo = await renderAssistant(t, true, 'studio', { confirmed: true });
  assert.equal(demo.tree.root.findAllByProps({ accessibilityLabel: 'Attach files' }).length, 0);
  const storage = sessionStorage();
  const reading = Promise.withResolvers();
  const drafts = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => ({ id, name: id + '.txt', mimeType: 'text/plain', size: 10 }));
  let calls = 0;
  const { released, mocks } = fileMocks(t, drafts, { analyze: async () => {
    if (++calls === 3) await reading.promise;
    return { kind: 'text', excerpt: 'Notes' };
  } });
  const chat = await renderAssistant(t, false, 'studio', { storage, confirmed: true, mocks });
  await act(async () => chat.button('Attach files').onPress());
  let pending;
  await act(async () => { pending = chat.button('Files').onPress(); });
  assert.ok(chat.tree.root.findByProps({ children: 'Reading “c.txt”…' }));
  assert.equal(chat.button('Send to OpenAI').disabled, true);
  await act(async () => chat.button('Cancel').onPress());
  await act(async () => { reading.resolve(); await pending; });
  assert.deepEqual(storage.current().attached.map(file => file.id), ['a', 'b']);
  assert.deepEqual(released.mock.calls.at(-1).arguments[0].map(file => file.id), ['c'], 'a file read after cancelling is removed');
  await act(async () => chat.button('Files').onPress());
  assert.equal(storage.current().attached.length, 5);
  assert.ok(chat.tree.root.findByProps({ accessibilityRole: 'alert' }).props.children.includes('Only 5 files can be attached.'));
  assert.deepEqual(chat.requests, [undefined]);
});

test('a reply places files on tasks and classes, suggests a schedule and leaves the rest to the user', async t => {
  const storage = sessionStorage();
  const drafts = [
    { id: 'lab', name: 'lab3.pdf', mimeType: 'application/pdf', size: 1200 },
    { id: 'manual', name: 'manual.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 3000 },
    { id: 'week', name: 'week.jpg', mimeType: 'image/jpeg', size: 900 },
    { id: 'notes', name: 'notes.txt', mimeType: 'text/plain', size: 90 },
  ];
  const { released, mocks } = fileMocks(t, drafts, { analyze: async draft => ({ kind: draft.id === 'week' ? 'image' : 'text' }) });
  let modal;
  let added;
  const task = { text: 'Lab 3', date: '2026-12-18', dateIsDefault: false, operation: 'create', target: null, priority: 'normal',
    difficulty: 'normal', estimatedMinutes: 60, subtasks: [], files: ['f1'] };
  const chat = await renderAssistant(t, false, 'studio', {
    storage, confirmed: true, studio: { subjects: [{ id: 'physics', name: 'Physics', attachments: [] }] },
    onAdd: (...args) => { added = args; },
    respond: async ({ requestId }) => ({ requestId, quota, tasks: [task, { operation: 'attachToClass', text: 'Physics', files: ['f2'] },
      { operation: 'importSchedule', text: 'Week', files: ['f3'] }],
    files: [{ ref: 'f1', summary: 'Lab 3 instructions.' }, { ref: 'f3', summary: 'A weekly timetable.' }] }),
    mocks: { ...mocks, '../../../../config/scheduleRecognition': { showScheduleRecognition: true },
      '../../../../components/modals/ImportScheduleModal': { default: props => { modal = props; return null; } } },
  });
  const { button, tree } = chat;
  await act(async () => button('Attach files').onPress());
  await act(async () => button('Files').onPress());
  await act(async () => chat.input().onChangeText('Lab by Friday, manual for physics'));
  await act(async () => button('Send to OpenAI').onPress());
  const files = storage.current().files;
  assert.deepEqual(files.map(file => [file.id, file.summary, file.schedule]),
    [['lab', 'Lab 3 instructions.', undefined], ['manual', undefined, undefined], ['week', 'A weekly timetable.', true],
      ['notes', undefined, undefined]]);
  assert.deepEqual(storage.current().drafts.map(draft => [draft.operation, draft.files]),
    [['create', ['lab']], ['attachToClass', ['manual']]]);
  assert.equal(storage.current().drafts[1].subjectId, 'physics');
  assert.ok(tree.root.findByProps({ children: 'Files appear in every “Physics” class.' }));
  assert.ok(tree.root.findByProps({ children: 'Looks like a timetable. Create a new schedule from it?' }));
  assert.equal(button('Create schedule').variant, 'primary');
  assert.ok(tree.root.findByProps({ children: 'Couldn’t tell what’s in this file.' }));

  await act(async () => button('Attach “notes.txt”').onPress());
  assert.deepEqual(storage.current().drafts[0].files, ['lab', 'notes']);
  await act(async () => button('Detach “notes.txt”').onPress());
  await act(async () => tree.root.findAllByProps({ label: 'Don’t keep' })[1].props.onPress());
  assert.deepEqual(released.mock.calls.at(-1).arguments[0].map(file => file.id), ['notes']);

  await act(async () => button('Save').onPress());
  const [target, tasks, edits, plan, library] = added;
  assert.equal(target, 'studio');
  assert.deepEqual(edits, []);
  assert.deepEqual(tasks[0].attachments.map(item => item.fileId), ['lab']);
  assert.deepEqual(plan.next.subjects[0].attachments.map(item => item.fileId), ['manual']);
  assert.deepEqual(library.map(file => file.id), ['lab', 'manual']);
  assert.equal(storage.current().batch, null, 'tasks with files are not offered for undo');
  assert.deepEqual(storage.current().files.map(file => file.id), ['week'], 'the review stays open for the timetable');

  await act(async () => button('Create schedule').onPress());
  assert.equal(modal.visible, true);
  assert.deepEqual(modal.initialSources, [{ uri: 'copy:week', photo: true }]);
  await act(async () => modal.onImported());
  await act(async () => modal.onClose());
  assert.equal(modal.visible, false);
  assert.deepEqual(released.mock.calls.at(-1).arguments[0].map(file => file.id), ['week']);
  assert.equal(storage.current().requestId, null);
  assert.equal(storage.current().files, null);
  assert.deepEqual(storage.current().turns[0].results[0].changes.map(change => [change.operation, change.files]),
    [['attachToClass', ['manual.docx']], ['create', ['lab3.pdf']]]);
  await act(async () => button('Open a copy of the changes').onPress());
  assert.deepEqual(storage.current().drafts.map(item => [item.text, item.files]), [['Lab 3', undefined]]);
  assert.ok(tree.root.findByProps({ children: 'Copy of a previous reply without attachments' }));
  assert.equal(chat.requests.filter(Boolean).length, 1);
});

test('a file the reply could not place becomes a task named after it or material for a chosen class', async t => {
  const storage = sessionStorage();
  const { mocks } = fileMocks(t, [{ id: 'notes', name: 'Week 2 notes.txt', mimeType: 'text/plain', size: 90 },
    { id: 'slides', name: 'slides.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', size: 90 }]);
  let added;
  const chat = await renderAssistant(t, false, 'studio', {
    storage, confirmed: true, studio: { subjects: [{ id: 'physics', name: 'Physics' }, { id: 'art', name: 'Art' }] },
    onAdd: (...args) => { added = args; },
    respond: async ({ requestId }) => ({ requestId, quota, tasks: [], files: [{ ref: 'f1', summary: 'Lecture notes.' }] }),
    mocks,
  });
  const { button } = chat;
  await act(async () => button('Attach files').onPress());
  await act(async () => button('Files').onPress());
  await act(async () => button('Send to OpenAI').onPress());
  assert.deepEqual(storage.current().drafts, []);
  assert.equal(chat.tree.root.findAllByProps({ label: 'Create schedule' }).length, 0, 'only photos, PDF and DOCX become schedules');
  await act(async () => chat.tree.root.findAllByProps({ label: 'New task' })[0].props.onPress());
  await act(async () => chat.tree.root.findAllByProps({ label: 'Add to a class' })[0].props.onPress());
  const [created, material] = storage.current().drafts;
  assert.deepEqual([created.operation, created.text, created.files, created.dateIsDefault], ['create', 'Week 2 notes', ['notes'], true]);
  assert.deepEqual([material.operation, material.files, material.subjectId], ['attachToClass', ['slides'], null]);
  assert.ok(chat.tree.root.findByProps({ children: 'Choose a class for these files.' }));
  assert.equal(button('Save').disabled, true);
  await act(async () => chat.tree.root.findByProps({ label: 'Art' }).props.onPress());
  assert.equal(button('Save').disabled, false);
  await act(async () => button('Save').onPress());
  assert.deepEqual(added[1][0].attachments.map(item => item.fileId), ['notes']);
  assert.deepEqual(added[3].next.subjects.find(item => item.id === 'art').attachments.map(item => item.fileId), ['slides']);
  assert.equal(storage.current().requestId, null);
});

test('stored files survive a restart, while malformed files or orphan file messages are dropped', async () => {
  const storage = sessionStorage();
  const { saveAssistantSession, loadAssistantSession } = load('services/taskAssistantStorage.js', {
    '@react-native-async-storage/async-storage': storage,
  });
  const file = { id: 'lab', kind: 'pdf', name: 'lab3.pdf', size: 1200, pages: 3, excerpt: 'Lab 3',
    file: { id: 'lab', name: 'lab3.pdf', mimeType: 'application/pdf', size: 1200, storageMode: 'local' } };
  const request = { id: 'r1', version: 'task-drafts-v1', today: '2026-12-16', messages: ['', 'Read'], attempts: 0,
    files: [{ ...file, message: 0 }] };
  await saveAssistantSession('user', 'studio', {
    attached: [file], queue: [request], requestId: 'r0', drafts: [], files: [{ ...file, message: 0, summary: 'Lab 3 instructions.' }],
    prompts: [''], turns: [{ id: 'r1', messages: ['', 'Read'], files: [{ message: 0, name: 'lab3.pdf', mimeType: 'application/pdf' }] }],
    reviews: [],
  });
  const restored = await loadAssistantSession('user', 'studio');
  assert.deepEqual(restored.attached, [file]);
  assert.deepEqual(restored.queue, [request]);
  assert.deepEqual(restored.drafts, []);
  assert.equal(restored.files[0].summary, 'Lab 3 instructions.');
  assert.deepEqual(restored.prompts, ['']);
  await saveAssistantSession('user', 'studio', { attached: [{ ...file, kind: 'binary' }], drafts: [], files: [] });
  const cleaned = await loadAssistantSession('user', 'studio');
  assert.deepEqual([cleaned.attached, cleaned.drafts, cleaned.files], [[], null, null]);
  await saveAssistantSession('user', 'studio', { queue: [{ ...request, files: undefined }] });
  await assert.rejects(loadAssistantSession('user', 'studio'), /invalid-queue/, 'a message without text needs its file');
});

for (const os of ['ios', 'android']) test(`${os} builds without native speech offer keyboard dictation without sending a request`, async t => {
  const form = await renderAssistant(t, true, 'studio', {
    os, mocks: { expo: { requireOptionalNativeModule: () => null } },
  });
  await act(async () => form.button('Dictate').onPress());
  assert.ok(form.tree.root.findByProps({ children: 'Tap the microphone on your keyboard to dictate.' }));
  assert.deepEqual(form.requests, [undefined]);
});

test('older native tabs offer dictation from the microphone without advertising a long press', async t => {
  const form = await renderAssistant(t, true, 'studio', { os: 'ios', mocks: {
    '../../../../navigation/navigationMetrics': { usesNativeTabBar: () => true },
    '../../../../services/assistantDictation': {
      hasDictation: () => true, voiceLocales: [], deviceVoiceLocale: () => 'en-US',
      dictate: async () => ({ text: 'Study' }),
    },
  } });
  const copy = () => form.tree.root.findAllByType('Text').map(node => node.props.children).join(' ');
  assert.doesNotMatch(copy(), /Hold AI/);
  await act(async () => form.button('Dictate').onPress());
  assert.equal(form.input().value, 'Study');
  assert.match(copy(), /tapping the microphone also sends what you dictate/);
  assert.doesNotMatch(copy(), /long press on AI/);
  assert.deepEqual(form.requests, [undefined]);
});

test('the native AI gesture only listens while the tab is mounted', t => {
  const remove = t.mock.fn();
  const callback = t.mock.fn();
  const speech = { setAssistantTab: t.mock.fn(), addListener: t.mock.fn(() => ({ remove })) };
  const { watchAssistantTab, supportsNativeAssistantHold } = load('services/assistantDictation.js', {
    'expo-localization': {}, 'react-native': { Platform: { OS: 'ios' } },
    expo: { requireOptionalNativeModule: () => speech },
  });
  assert.equal(supportsNativeAssistantHold, true);
  const cleanup = watchAssistantTab(2, callback);
  assert.deepEqual(speech.addListener.mock.calls[0].arguments, ['onAssistantHold', callback]);
  cleanup();
  assert.equal(remove.mock.callCount(), 1);
  assert.deepEqual(speech.setAssistantTab.mock.calls.map(call => call.arguments), [[2], [null]]);
});

test('Android shows the first dictation in the only composer and discards cancelled results', async t => {
  const recognize = t.mock.fn(async () => ({ results: ['Draft essay'] }));
  const { requests, input, button } = await renderAssistant(t, true, 'studio', {
    os: 'android', mocks: { expo: nativeSpeech(recognize) },
  });
  await act(async () => button('Dictate').onPress());
  assert.equal(recognize.mock.calls[0].arguments[0], 'en-US');
  assert.equal(input().value, 'Draft essay');
  assert.equal(button('Send to Firebase').disabled, true);
  await act(async () => input().onChangeText('Draft essay tomorrow'));
  assert.equal(input().value, 'Draft essay tomorrow');
  await act(async () => button('Cancel').onPress());
  const late = Promise.withResolvers();
  recognize.mock.mockImplementation(() => late.promise);
  let capture;
  await act(async () => { capture = button('Dictate').onPress(); });
  await act(async () => button('Cancel').onPress());
  await act(async () => { late.resolve({ results: ['Cancelled words'] }); await capture; });
  assert.equal(input().value, '');
  assert.deepEqual(requests, [undefined]);
});

test('Android streams into the composer and keeps recognition failures in PlanIt', async t => {
  const withSequence = t.mock.fn(voiceMotion.withSequence);
  const logs = [];
  const listeners = {};
  let pending;
  const speech = {
    addListener: (name, callback) => {
      listeners[name] = callback;
      return { remove: () => { delete listeners[name]; } };
    },
    dictateWithContext: t.mock.fn(() => new Promise((resolve, reject) => { pending = { resolve, reject }; })),
    stop: () => pending.resolve({ results: ['Read chapter 3'], partial: false }),
    cancel: t.mock.fn(),
  };
  const startActivityAsync = t.mock.fn();
  const form = await renderAssistant(t, true, 'studio', { os: 'android', mocks: {
    '../../../../utils/appLog': { recordLog: (...args) => logs.push(args) },
    'react-native-reanimated': { ...voiceMotion, withSequence },
    expo: { requireOptionalNativeModule: () => speech }, 'expo-intent-launcher': { startActivityAsync },
  } });
  let capture;
  await act(async () => { capture = form.button('Dictate').onPress(); });
  await act(async () => listeners.onPartial({ text: 'Read chapter', finished: false }));
  assert.ok(form.tree.root.findByProps({ accessibilityLabel: 'Read chapter' }));
  assert.deepEqual(form.tree.root.findAllByType('AnimatedText').map(span => span.props.children), ['Read', ' chapter']);
  assert.equal(form.tree.root.findAllByType('Input').length, 0);
  const wave = () => form.tree.root.find(node => node.props['aria-hidden'] && node.props.onLayout);
  await act(async () => wave().props.onLayout({ nativeEvent: { layout: { width: 42 } } }));
  const bars = wave().findAllByType('AnimatedView');
  assert.equal(bars.length, 5);
  assert.ok(bars.every(bar => bar.props.style.at(-1).transform[0].scaleY === 1), 'a finite pulse settles to dots');
  const pulses = () => withSequence.mock.calls.map(call => call.arguments).filter(steps => steps.at(-1) === 0);
  const [[short, trough, long, rest]] = pulses();
  assert.ok(short > trough && long > short && rest === 0);
  await act(async () => listeners.onPartial({ text: 'Read Chapter!', finished: false }));
  await act(async () => listeners.onPartial({ text: 'Read chapters', finished: false }));
  assert.equal(pulses().length, 1, 'case, punctuation and corrections do not sound like new words');
  await act(async () => listeners.onPartial({ text: 'Read chapter 3', finished: false }));
  assert.equal(pulses().length, 2);
  assert.equal(pulses()[1].length, 2, 'only one new word');
  await act(async () => { form.button('Finish dictation').onPress(); await capture; });
  assert.deepEqual(Object.keys(listeners), []);
  assert.equal(form.input().value, 'Read chapter 3');
  assert.equal(startActivityAsync.mock.callCount(), 0);
  await act(async () => form.button('Cancel').onPress());
  await act(async () => form.input().onChangeText('Unsent'));
  for (const [code, message] of [
    ['ERR_DICTATION_UNAVAILABLE', 'Dictation didn’t start. Check microphone access or use the keyboard.'],
    ['ERR_DICTATION_PERMISSION', 'Allow PlanIt to use the microphone in your device settings.'],
    ['ERR_DICTATION_LANGUAGE', 'This language is unavailable. Choose another dictation language in chat settings.'],
  ]) {
    await act(async () => { capture = form.button('Dictate').onPress(); });
    await act(async () => { pending.reject(Object.assign(Error('voice'), { code })); await capture; });
    assert.ok(form.tree.root.findByProps({ children: message }));
    assert.deepEqual(Object.keys(listeners), []);
    assert.equal(form.input().value, 'Unsent');
    assert.equal(startActivityAsync.mock.callCount(), 0);
  }
  assert.deepEqual(logs, ['voice_unavailable', 'voice_permission', 'voice_language_unavailable']
    .map(code => ['error', 'AI assistant dictation failed', { code }]));
  assert.deepEqual(form.requests, [undefined]);
});

test('dictation follows the device, supports an independent language per chat and offers a matching alternative', async t => {
  const storage = sessionStorage();
  let results = ['Prepare report'];
  const recognize = t.mock.fn(async () => ({ results }));
  const options = { os: 'android', studio, storage, confirmed: true, isOnline: false, mocks: {
    expo: nativeSpeech(recognize),
    'expo-localization': { getLocales: () => [{ languageTag: 'pt-BR' }] },
  } };
  const first = await renderAssistant(t, true, 'studio', options);
  await act(async () => first.button('Dictate').onPress());
  assert.deepEqual(recognize.mock.calls[0].arguments, ['pt-BR', ['Фізика', 'Math']]);
  await act(async () => first.button('Cancel').onPress());
  await act(async () => first.button('Chat settings').onPress());
  await act(async () => first.button('Dictation language').onPress());
  const search = first.tree.root.findByProps({ placeholder: 'Find a language' });
  await act(async () => search.props.onChangeText('ukr'));
  assert.deepEqual(first.tree.root.findAllByType('Choice').map(node => node.props.label), ['Ukrainian']);
  await act(async () => first.button('Ukrainian').onPress());
  assert.equal(storage.current().voiceLocale, 'uk-UA');
  await act(async () => first.tree.unmount());

  const next = await renderAssistant(t, true, 'studio', options);
  await act(async () => next.button('Dictate').onPress());
  assert.equal(recognize.mock.calls[1].arguments[0], 'uk-UA');
  await act(async () => next.button('Send to Firebase').onPress());
  results = ['Звіт з лірики на завтра', 'Звіт з фізики на завтра'];
  await act(async () => next.button('Dictate and send').onPress());
  assert.equal(next.input().value, results[0]);
  assert.deepEqual(storage.current().queue[0].messages, ['Prepare report']);
  await act(async () => next.button('Use “Звіт з фізики на завтра”').onPress());
  assert.equal(next.input().value, results[1]);
  assert.deepEqual(storage.current().queue[0].messages, ['Prepare report']);
  const other = await renderAssistant(t, true, 'school', options);
  await act(async () => other.button('Dictate').onPress());
  assert.equal(recognize.mock.calls.at(-1).arguments[0], 'pt-BR');
  assert.equal(other.tree.root.findAllByProps({ label: 'Use “Звіт з фізики на завтра”' }).length, 0);
});

test('spoken initials offer a correction only for a unique subject and keep surrounding numbers', async () => {
  let phrase;
  const { dictate, voiceLocales } = load('services/assistantDictation.js', {
    'expo-localization': {}, 'react-native': { Platform: { OS: 'android' } },
    expo: nativeSpeech(async () => ({ results: [phrase] })),
  });
  for (const lang of ['en', 'uk']) {
    const labels = load('locales/' + lang + '.js', {}).default.task_assistant.voice_locales;
    assert.deepEqual(Object.keys(labels).sort(), [...voiceLocales].sort());
  }
  const subjects = [{ id: 'db', name: 'Бази даних' }, { id: 'ons', name: 'ОНС' }, { id: 'cs', name: 'Computer Science' }];
  const recognize = text => {
    phrase = text;
    return dictate({ locale: 'uk-UA', groups: [{ entry: { subjects }, aliases: [] }], signal: new AbortController().signal,
      onStopReady() {} });
  };
  assert.equal((await recognize('Здати лабу 3 з бе де до 14:20')).suggestion, 'Здати лабу 3 з БД до 14:20');
  assert.equal((await recognize('Вправа 4 з о ен ес')).suggestion, 'Вправа 4 з ОНС');
  assert.equal((await recognize('Read C S chapter 3')).suggestion, 'Read CS chapter 3');
  assert.equal((await recognize('Read C S A chapter 3')).suggestion, undefined);
  subjects.push({ id: 'other', name: 'БД' });
  assert.equal((await recognize('Здати лабу 3 з бе де')).suggestion, undefined);
});

test('iOS streams only to the composer, scopes hints to selected schedules and reviews an incomplete result', async t => {
  const withSequence = t.mock.fn((...steps) => steps.at(-1) === 0 ? steps[0] : steps.at(-1));
  const cancelAnimation = t.mock.fn();
  const storage = sessionStorage();
  const listeners = {};
  let pending;
  const speech = {
    addListener(name, callback) {
      assert.equal(name, 'onPartial', 'raw microphone levels never drive the waveform');
      listeners[name] = callback;
      return { remove: () => { delete listeners[name]; } };
    },
    dictateWithContext: t.mock.fn(() => {
      pending = Promise.withResolvers();
      return pending.promise;
    }),
    stop: () => pending.resolve({ results: ['Read chapter 3'], partial: true }),
    cancel: t.mock.fn(),
  };
  await storage.setItem('task_assistant:user:studio', JSON.stringify({
    launch: 'first-launch', voiceIntro: 'task-drafts-v1', voiceNotice: true, text: 'Unsent',
    aliases: [{ subjectId: 'math', name: 'Algebra' }],
  }));
  const form = await renderAssistant(t, true, 'studio', {
    os: 'ios', studio, storage, confirmed: true, schoolSubjects: [{ name: 'Private subject' }],
    mocks: { expo: { requireOptionalNativeModule: () => speech },
      'react-native-reanimated': { ...voiceMotion, withSequence, cancelAnimation } },
  });
  let capture;
  await act(async () => { capture = form.button('Dictate and send').onPress(); });
  assert.deepEqual(speech.dictateWithContext.mock.calls[0].arguments, ['en-US', ['Фізика', 'Math', 'Algebra']]);
  await act(async () => listeners.onPartial({ text: '' }));
  await act(async () => listeners.onPartial({ text: '…' }));
  assert.equal(withSequence.mock.callCount(), 0, 'silence and punctuation keep the bars still');
  await act(async () => listeners.onPartial({ text: 'Read chapter' }));
  assert.ok(form.tree.root.findByProps({ accessibilityLabel: 'Read chapter' }));
  assert.equal(form.tree.root.findAllByProps({ children: 'Unsent' }).length, 0);
  const wave = () => form.tree.root.find(node => node.props['aria-hidden'] && node.props.onLayout);
  await act(async () => wave().props.onLayout({ nativeEvent: { layout: { width: 42 } } }));
  const scales = wave().findAllByType('AnimatedView').map(bar => bar.props.style.at(-1).transform[0].scaleY);
  assert.equal(scales.length, 5);
  assert.ok(scales.every(scale => scale > 1 && scale <= 7));
  assert.deepEqual(scales, [...scales].reverse());
  assert.ok(new Set(scales).size > 1, 'the wave varies across the row');
  assert.equal(storage.current().text, 'Unsent');
  assert.equal(storage.current().transcript, undefined);
  await act(async () => { form.button('Finish dictation').onPress(); await capture; });
  assert.ok(cancelAnimation.mock.calls.some(call => call.arguments[0].value > 0 && call.arguments[0].value < 1),
    'ending cancels an active pulse');
  assert.deepEqual(Object.keys(listeners), []);
  assert.equal(form.input().value, 'Read chapter 3');
  assert.deepEqual(form.requests, [undefined]);
  await act(async () => form.button('Cancel').onPress());
  assert.equal(form.input().value, 'Unsent');

  await act(async () => { capture = form.button('Dictate and send').onPress(); });
  await act(async () => listeners.onPartial({ text: 'Read chapter' }));
  await act(async () => { form.button('Send to Firebase').onPress(); await capture; });
  assert.deepEqual(form.requests.filter(Boolean).map(request => request.messages), [['Read chapter 3']]);
  assert.equal(storage.current().text, 'Unsent');
  assert.equal(storage.current().transcript, null);
});

for (const os of ['ios', 'android']) test(`${os} fades new speech independently and keeps the prefix on revisions`, async t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const themeColors = load('config/themes.js', {}).default.getColors(os === 'ios' ? 'dark' : 'light', 'blue');
  const listeners = {};
  const captureResult = Promise.withResolvers();
  const speech = {
    addListener(name, callback) {
      listeners[name] = callback;
      return { remove: () => { delete listeners[name]; } };
    },
    dictateWithContext: () => captureResult.promise,
    cancel: () => captureResult.resolve({ results: [] }),
  };
  const form = await renderAssistant(t, true, 'studio', { os, themeColors, mocks: {
    expo: { requireOptionalNativeModule: () => speech },
    'expo-localization': { getLocales: () => [{ languageTag: 'uk-UA' }] },
  } });
  const speak = text => act(async () => listeners.onPartial({ text, finished: false }));
  const spans = () => form.tree.root.findAllByType('AnimatedText');
  let capture;
  await act(async () => { capture = form.button('Dictate').onPress(); });
  await speak('додай');
  const [first] = spans();
  assert.equal(first.props.style.color, themeColors.accentTextColor);
  t.mock.timers.tick(300);
  await speak('Додай пару');
  assert.equal(spans()[0], first);
  assert.equal(first.props.style.color, themeColors.textColor);
  assert.equal(spans()[1].props.style.color, themeColors.accentTextColor);
  assert.equal(spans().map(span => span.props.children).join(''), 'Додай пару');
  const second = spans()[1];
  await speak('Додай пару');
  assert.equal(spans()[1], second);
  t.mock.timers.tick(700);
  await speak('Додай пару завтра');
  assert.equal(spans()[0], second);
  assert.deepEqual(spans().map(span => span.props.children), [' пару', ' завтра']);
  const transcript = form.tree.root.findByProps({ accessibilityLabel: 'Додай пару завтра' });
  assert.equal(transcript.props.style.at(-1).color, themeColors.textColor);
  await speak('Додай пару');
  assert.equal(spans().length, 1);
  assert.equal(spans()[0], second);
  await speak('Додай пару сьогодні');
  assert.equal(spans()[0], second);
  assert.equal(spans()[1].props.children, ' сьогодні');
  await speak('Додай пару сьогодні о 10');
  const number = spans().at(-1);
  await speak('Додай пару сьогодні о 12');
  assert.equal(spans().at(-1), number);
  assert.deepEqual(spans().map(span => span.props.children), [' пару', ' сьогодні', ' о', ' 12']);
  await act(async () => { form.button('Cancel').onPress(); await capture; });
  assert.equal(spans().length, 0);
  assert.deepEqual(Object.keys(listeners), []);
});

test('reduced motion keeps dictation readable without moving bars or flashing words', async t => {
  let recognize;
  const withTiming = t.mock.fn(voiceMotion.withTiming);
  const pending = Promise.withResolvers();
  const speech = {
    addListener(name, callback) {
      assert.equal(name, 'onPartial');
      recognize = text => callback({ text });
      return { remove: () => { recognize = null; } };
    },
    dictateWithContext: () => pending.promise,
    cancel: () => pending.resolve({ results: [] }),
  };
  const form = await renderAssistant(t, true, 'studio', { os: 'ios', mocks: {
    expo: { requireOptionalNativeModule: () => speech },
    '../../../../hooks/useReducedMotionPreference': () => true,
    'react-native-reanimated': { ...voiceMotion, withTiming },
  } });
  let capture;
  await act(async () => { capture = form.button('Dictate').onPress(); });
  const phrase = 'Заплануй проєкт на п’ятницю о 10:30';
  await act(async () => recognize(phrase));
  const wave = form.tree.root.find(node => node.props['aria-hidden'] && node.props.onLayout);
  await act(async () => wave.props.onLayout({ nativeEvent: { layout: { width: 700 } } }));
  assert.ok(form.tree.root.findByProps({ children: phrase, accessibilityLabel: phrase }));
  assert.equal(form.tree.root.findAllByType('AnimatedText').length, 0);
  assert.equal(withTiming.mock.callCount(), 0);
  await act(async () => { form.button('Cancel').onPress(); await capture; });
  assert.equal(recognize, null);
});

test('web combines final segments with revised interim speech and discards cancelled results', async t => {
  const previous = global.SpeechRecognition;
  t.after(() => {
    if (previous) global.SpeechRecognition = previous;
    else delete global.SpeechRecognition;
  });
  let recognition;
  global.SpeechRecognition = class {
    start() { recognition = this; }
    stop() { this.onend(); }
    abort() { this.aborted = true; }
  };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const form = await renderAssistant(t, true, 'studio');
  const part = (transcript, isFinal) => Object.assign([{ transcript }], { isFinal });
  await act(async () => form.input().onChangeText('Unsent'));
  let capture;
  await act(async () => { capture = form.button('Dictate').onPress(); });
  assert.ok(form.tree.root.findByProps({ children: 'Starting microphone…' }));
  assert.equal(form.tree.root.findAllByProps({ children: 'Unsent' }).length, 0);
  await act(async () => recognition.onstart());
  assert.ok(form.tree.root.findByProps({ children: 'Listening…' }));
  assert.equal(recognition.continuous, true);
  assert.equal(recognition.interimResults, true);
  await act(async () => recognition.onresult({ results: [part('Read', true), part('part', false)] }));
  assert.deepEqual(form.tree.root.findAllByType('AnimatedText').map(span => span.props.children), ['Read', ' part']);
  await act(async () => t.mock.timers.tick(2000));
  await act(async () => recognition.onresult({ results: [part('Read', true), part('page 4', true)] }));
  await act(async () => recognition.onaudioend());
  assert.ok(form.tree.root.findByProps({ children: 'Finishing dictation…' }));
  await act(async () => { t.mock.timers.tick(3500); await capture; });
  assert.equal(form.input().value, 'Read page 4');
  await act(async () => form.button('Cancel').onPress());
  await act(async () => { capture = form.button('Dictate').onPress(); });
  await act(async () => recognition.onresult({ results: [part('Private draft', false)] }));
  await act(async () => { form.button('Cancel').onPress(); await capture; });
  assert.equal(recognition.aborted, true);
  assert.equal(recognition.onresult, null);
  assert.equal(form.input().value, 'Unsent');
  assert.deepEqual(form.requests, [undefined]);
});

test('moving to the next class skips the current target and unknown subjects require clarification', () => {
  const { prepareTaskDraft, reviewTaskDrafts } = load('utils/taskDraftReview.js', {});
  const { createTaskDraftResolver } = load('utils/taskDraftLinking.js', {});
  const now = new Date(2026, 11, 16, 8);
  const schedule = { ...studio, id: 'studio' };
  const first = createTaskDraftResolver(schedule, now)({ text: 'Math' });
  schedule.tasks = [{ ...first.fields, id: 'report', text: 'Report' }];
  const drafts = ['Move Report to next class', 'Move Report to Biology']
    .map(text => prepareTaskDraft({ text }, schedule.tasks, 'en'));
  const resolve = createTaskDraftResolver(schedule, now);
  assert.equal(first.fields.lessonRef.start, '08:30');
  const [next] = reviewTaskDrafts([drafts[0]], schedule.tasks, resolve);
  assert.equal(next.link.fields.lessonRef.start, '12:00');
  assert.equal(next.blocked, false);
  const [unknown] = reviewTaskDrafts([drafts[1]], schedule.tasks, resolve);
  assert.equal(unknown.link.group, null);
  assert.equal(unknown.blocked, true);
  const [ambiguous] = reviewTaskDrafts(
    [prepareTaskDraft({ text: 'Move Report to Biology Friday' }, schedule.tasks, 'en')], schedule.tasks, resolve);
  assert.equal(ambiguous.link.group, null);
  assert.equal(ambiguous.blocked, true);
  const [same] = reviewTaskDrafts(
    [prepareTaskDraft({ text: 'Move Report to Friday at 12:00' }, schedule.tasks, 'en')], schedule.tasks, resolve);
  assert.equal(same.link.fields.subjectId, 'math');
  assert.equal(same.blocked, false);
  const empty = createTaskDraftResolver({ id: 'studio', tasks: schedule.tasks }, now);
  const [noClass] = reviewTaskDrafts([drafts[1]], schedule.tasks, empty);
  assert.equal(noClass.link.hint, 'check_date');
  assert.equal(noClass.blocked, true);
});

test('a move by class type or start time keeps the original subject without guessing a different type', () => {
  const { prepareTaskDraft, reviewTaskDrafts } = load('utils/taskDraftReview.js', {});
  const { createTaskDraftResolver } = load('utils/taskDraftLinking.js', {});
  const now = new Date(2026, 11, 16, 8);
  const schedule = structuredClone({ ...studio, id: 'studio' });
  const [first, second] = schedule.schedule[4].week2;
  first.type = 'Лекція';
  second.type = 'Практична';
  const target = createTaskDraftResolver(schedule, now)({ text: 'Math' });
  schedule.tasks = [{ ...target.fields, id: 'essay', text: 'Есе' }];
  const resolve = createTaskDraftResolver(schedule, now);
  const move = destination => reviewTaskDrafts(
    [prepareTaskDraft({ text: 'Перенеси Есе на ' + destination }, schedule.tasks, 'uk')], schedule.tasks, resolve)[0];
  for (const destination of ['практичну', 'next practical', 'практичну в п’ятницю', '12:00']) {
    const row = move(destination);
    assert.equal(row.blocked, false, destination);
    assert.equal(row.link.fields.subjectId, 'math');
    assert.equal(row.link.fields.lessonRef.start, '12:00');
  }
  assert.equal(move('наступну лекцію').link.date, '2027-01-01');
  assert.equal(move('семінар').blocked, true);
  assert.equal(move('лекцію о 12:00').blocked, true);
  assert.equal(move('практичну з біології').blocked, true);
});

test('spoken homework keeps the page and exercise together and recognizes Ukrainian subject forms', () => {
  const { parseDemoLines } = require('../functions/src/taskAssistantContract.cjs');
  const { createTaskSubjectMatcher } = load('utils/taskSubjectMatching.js', {});
  const match = createTaskSubjectMatcher([{ label: 'Українська мова' }, { label: 'Теорія ігор' }]);
  for (const [text, name] of [
    ['Домашнє завдання з укрмови, сторінка 5, вправа 24', 'Українська мова'],
    ['Добав завдання для теорії ігор, лабораторна робота 24', 'Теорія ігор'],
  ]) {
    assert.deepEqual(parseDemoLines(text), [text]);
    assert.deepEqual(match(text), [{ label: name }]);
  }
});

test('class review resolves only the named cycle week and keeps the other weeks and class details', () => {
  const { prepareClassDraft, reviewClassDrafts, getChangedClassRef } = load('utils/assistantClasses.js', {});
  const original = { subjectId: 'math', timeMode: 'slot', slotNumber: 1, room: '301',
    links: ['notes'], recurrence: { id: 'r', mode: 'all', weeks: [1, 2] } };
  const schedule = { ...studio, id: 'studio', start_time: '09:00', duration: 50,
    schedule: [{}, {}, {}, { week1: [original], week2: [original] }] };
  const draft = { ...prepareClassDraft({ text: 'Change the time of Math tomorrow from 09:00 to 12:30', date: '2026-12-16' },
    schedule), scope: 'regular' };
  assert.equal(draft.operation, 'changeTime');
  assert.equal(draft.date, '2026-12-17');
  const plan = reviewClassDrafts(schedule, [draft]);
  assert.equal(getChangedClassRef(plan).start, '12:30');
  assert.equal(getChangedClassRef(plan).date, '2026-12-17');
  assert.equal(plan.rows[0].week, 2);
  assert.equal(plan.rows[0].end, '13:20');
  assert.equal(plan.rows[0].blocked, undefined);
  const { week1, week2 } = plan.next.schedule[3];
  assert.equal(week1[0].slotNumber, 1);
  assert.deepEqual(week1[0].recurrence.weeks, [1]);
  assert.equal(week2[0].startTime, '12:30');
  assert.equal(week2[0].slotNumber, undefined);
  assert.equal(week2[0].room, '301');
  assert.deepEqual(week2[0].links, ['notes']);
  assert.deepEqual(week2[0].recurrence.weeks, [2]);
  assert.equal(reviewClassDrafts(plan.next, [draft]).rows[0].hint, 'class_changed');
  assert.equal(original.slotNumber, 1);
});

test('a resolved class move shows the old and new time with one save and optional editing', async t => {
  const input = { text: 'Завтра пара з фізики переноситься на післязавтра', date: '2026-12-16' };
  const { tree, button, requests } = await review(t, [input]);
  const texts = tree.root.findAllByType('Text').map(({ props }) => React.Children.toArray(props.children).join(''));
  assert.ok(texts.includes('Фізика'));
  assert.ok(texts.includes('Tomorrow · 10:00 – 11:15'));
  assert.ok(texts.some(text => text.startsWith('→ ') && text.includes('18') && text.endsWith('10:00 – 11:15')));
  assert.equal(button('Once').accessibilityState.checked, true);
  assert.equal(button('Week 2 of each cycle').accessibilityState.checked, false);
  assert.equal(tree.root.findAllByProps({ accessibilityLabel: 'Start (HH:MM)' }).length, 0);
  assert.equal(button('Save').disabled, false);
  await act(async () => button('Edit class').onPress());
  assert.equal(tree.root.findByProps({ accessibilityLabel: 'Start (HH:MM)' }).props.value, '10:00');
  assert.equal(tree.root.findAllByProps({ label: '10:00 – 11:15' }).length, 0);
  await act(async () => button('Save').onPress());
  assert.ok(tree.root.findByProps({ children: 'Class moved' }));
  await act(async () => button('View changes').onPress());
  const details = tree.root.findAllByType('Text').map(({ props }) => React.Children.toArray(props.children).join(''));
  assert.ok(details.some(line => line.includes('17') && line.includes('10:00 – 11:15 → ') && line.includes('18')));
  assert.ok(details.includes('Once'));
  assert.ok(button('View class'));
  assert.equal(requests.filter(Boolean).length, 1);
});

test('room changes preserve slots, linked series and other weeks, and never edit through a one-time day', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 16).getTime() });
  const { prepareClassDraft, reviewClassDrafts } = load('utils/assistantClasses.js', {});
  const original = { subjectId: 'physics', timeMode: 'slot', slotNumber: 2, room: '301',
    recurrence: { id: 'series', mode: 'all', weeks: [1, 2] }, links: ['notes'] };
  const schedule = { ...studio, id: 'studio', start_time: '08:30', slotDurations: [45, 75], breaks: [15],
    schedule: [{}, {}, {}, { week1: [original], week2: [original] }] };
  const change = prepareClassDraft({ text: 'Зміни аудиторію для фізики завтра на 204', date: '2026-12-16' }, schedule);
  assert.equal(change.operation, 'changeRoom');
  const plan = reviewClassDrafts(schedule, [change]);
  assert.deepEqual([plan.rows[0].start, plan.rows[0].end], ['09:30', '10:45']);
  assert.deepEqual(plan.next.dateLessons[0].lessons, [{ ...original, room: '204' }]);
  assert.equal(plan.next.schedule, schedule.schedule);
  const regular = { ...change, scope: 'regular' };
  const week = reviewClassDrafts(schedule, [regular]).next.schedule[3];
  assert.deepEqual(week.week2, [{ ...original, room: '204' }]);
  assert.equal(week.week1[0], original);
  assert.equal(reviewClassDrafts(plan.next, [regular]).rows[0].hint, 'regular_override');
  assert.equal(reviewClassDrafts(plan.next, [change]).rows[0].hint, 'same_room');
  assert.equal(reviewClassDrafts(schedule, [{ ...change, room: ' ' }]).rows[0].hint, 'class_room');
  const english = { ...schedule, subjects: [{ id: 'physics', name: 'Physics' }] };
  const draft = prepareClassDraft({ text: 'Change physics tomorrow to room 204', date: '2026-12-16' }, english);
  assert.equal(draft.operation, 'changeRoom');
  assert.equal(draft.room, '204');
  assert.equal(draft.targetKey, change.targetKey);
});

test('class shifts use the selected occurrence, keep duration and task links, and reject overlaps and day changes', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 16).getTime() });
  const { prepareClassDraft, reviewClassDrafts } = load('utils/assistantClasses.js', {});
  const schedule = { ...studio, id: 'studio', tasks: [{ id: 'task', text: 'Report', lessonRef: {
    scheduleId: 'studio', subjectId: 'physics', date: '2026-12-17', dayIndex: 3, weekKey: 'week2',
    lessonIndex: 0, seriesId: 'series', start: '10:00', end: '11:15',
  } }] };
  const shift = prepareClassDraft({ text: 'Зсунь фізику завтра на 15 хв пізніше', date: '2026-12-16' }, schedule);
  assert.equal(shift.operation, 'shiftClass');
  assert.equal(shift.shiftMinutes, 15);
  const once = reviewClassDrafts(schedule, [shift]);
  assert.deepEqual([once.rows[0].start, once.rows[0].end], ['10:15', '11:30']);
  assert.equal(once.next.tasks[0].lessonRef.start, '10:15');
  assert.equal(once.next.schedule, schedule.schedule);
  const regular = reviewClassDrafts(schedule, [{ ...shift, scope: 'regular', shiftMinutes: '-15' }]);
  assert.equal(regular.next.schedule[3].week2[0].startTime, '09:45');
  assert.equal(regular.next.tasks[0].lessonRef.end, '11:00');
  const again = prepareClassDraft({ text: 'Зсунь фізику завтра на 15 хв пізніше щотижня', date: '2026-12-16' }, once.next);
  assert.equal(again.scope, 'regular');
  assert.equal(reviewClassDrafts(once.next, [again]).rows[0].hint, 'regular_override');
  const hint = shiftMinutes => reviewClassDrafts(schedule, [{ ...shift, shiftMinutes }]).rows[0].hint;
  for (const value of ['-', '1e2', 0, 721]) assert.equal(hint(value), 'invalid_shift');
  assert.equal(hint(-720), 'class_time');
  const edit = prepareClassDraft({ text: 'Move Math Friday at 12:00 15 minutes earlier', date: '2026-12-16' }, schedule);
  assert.equal(edit.shiftMinutes, -15);
  assert.equal(reviewClassDrafts(schedule, [{ ...edit, shiftMinutes: -180 }]).rows[0].hint, 'class_conflict');
  assert.equal(reviewClassDrafts(schedule, [{ ...edit, shiftMinutes: 720 }]).rows[0].hint, 'class_time');
  assert.equal(prepareClassDraft({ text: 'Move task Math tomorrow 15 minutes earlier', date: '2026-12-16' }, schedule), null);
});

test('demo suggestions understand known subjects without the word class and keep homework as tasks', async t => {
  const { prepareClassDraft } = load('utils/assistantClasses.js', {});
  const subjects = ['Physics', 'Math', 'Фізика', 'Математика'].map(name => ({ name, id: name }));
  const parse = text => prepareClassDraft({ text, date: '2026-12-16' }, { subjects });
  for (const text of ['Add physics tomorrow at 10:00', 'Додай фізику завтра о 10:00']) {
    const draft = parse(text);
    assert.deepEqual([draft.operation, draft.date, draft.start], ['addClass', '2026-12-17', '10:00']);
  }
  for (const text of ['Move tomorrow’s math to Friday', 'Перенеси завтрашню математику на п’ятницю']) {
    const draft = parse(text);
    assert.deepEqual([draft.operation, draft.fromDate, draft.date], ['moveClass', '2026-12-17', '2026-12-18']);
  }
  for (const text of ['From now on, physics on Friday starts at 12:00', 'Відтепер фізика в п’ятницю о 12:00']) {
    const draft = parse(text);
    assert.deepEqual([draft.operation, draft.scope, draft.start], ['changeTime', 'regular', '12:00']);
  }
  for (const text of ['Add physics report tomorrow at 10:00', 'Move “Math” to Friday at 10:00', 'Додай вправу з фізики завтра о 10:00']) {
    assert.equal(parse(text), null);
  }
  const storage = sessionStorage();
  const items = ['Rename Math to Calculus', 'Перейменуй завдання «Фізика» на «Звіт»'].map(text => ({ text, date: '2026-12-16' }));
  const chat = await renderAssistant(t, true, 'studio', { studio, items, storage, confirmed: true,
    mocks: { '../../../../components/ClassPicture': {}, '../../../../components/ui/GradientBackground': 'GradientPreview' },
  });
  await sendMessage(chat, items.map(item => item.text).join('\n'));
  assert.deepEqual(storage.current().drafts.map(item => item.operation), ['renameClass', 'edit']);
});

test('a room and a shift can be edited together without losing an unfinished shift or requesting a new reply', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 16).getTime() });
  const storage = sessionStorage();
  const items = [
    { operation: 'shiftClass', text: 'Фізика', date: '2026-12-17', shiftMinutes: 15 },
    { operation: 'changeRoom', text: 'Фізика', date: '2026-12-17', room: '204' },
  ];
  let saved;
  const chat = await renderAssistant(t, true, 'studio', { studio, storage, items, confirmed: true,
    onAdd: (id, tasks, edits, plan) => { saved = plan.next; },
  });
  await sendMessage(chat, 'Change the physics classroom and move the class 15 minutes later');
  const editors = chat.tree.root.findAllByProps({ accessibilityLabel: 'Edit class' });
  await act(async () => editors.forEach(editor => editor.props.onPress()));
  const type = (accessibilityLabel, value) => act(async () =>
    chat.tree.root.findByProps({ accessibilityLabel }).props.onChangeText(value));
  assert.equal(chat.tree.root.findAllByProps({ accessibilityLabel: 'Start (HH:MM)' }).length, 0);
  await type('Room', '302');
  const shift = 'Minutes earlier (−) or later (+)';
  await type(shift, '-');
  assert.equal(chat.button('Save').disabled, true);
  const { loadAssistantSession } = load('services/taskAssistantStorage.js', {
    '@react-native-async-storage/async-storage': storage,
  });
  assert.equal((await loadAssistantSession('user', 'studio')).drafts[0].shiftMinutes, '-');
  await type(shift, '−20');
  assert.equal(chat.button('Save').disabled, false);
  await act(async () => chat.button('Save').onPress());
  const [lesson] = saved.dateLessons[0].lessons;
  assert.deepEqual([lesson.room, lesson.startTime, lesson.endTime], ['302', '09:40', '10:55']);
  assert.equal(chat.requests.filter(Boolean).length, 1);
});

test('class time ranges preserve literal hours and exclude dates, slots, assignments and ambiguous times', () => {
  const { classTimeRange } = load('utils/assistantClasses.js', {});
  for (const text of ['Поставь физику с 5 по 7 пожалуйста', 'Додай фізику з 5 до 7', 'Put math from 5 to 7 on Monday']) {
    assert.deepEqual(classTimeRange(text), { start: '05:00', end: '07:00' });
  }
  assert.deepEqual(classTimeRange('Поставь на понедельник химию, с 13 по 15, преподаватель Иванов. Аудитория 1-13.'),
    { start: '13:00', end: '15:00' });
  assert.deepEqual(classTimeRange('Math 9:15–11:05'), { start: '09:15', end: '11:05' });
  for (const text of ['з 5 до 7 січня', 'с 5 по 7 мая', 'from 5 to 7 pm', 'from 5 to 7:60', 'from 5 to 24',
    'з 7 до 7', 'з 7 до 5', 'с 5 по 7 вечера', 'вечером с 5 до 7', 'сторінки з 5 до 7', 'Math slots from 5 to 7',
    'Read pages from 5 to 7', 'с 5 по 7 пару', 'не з 5 до 7', 'not from 5 to 7', 'from 5 to 7 or 8 to 10',
    'з 5 до 7 і з 9 до 11', 'from 5 to 7.05', '5-7', 'at 13:30']) {
    assert.equal(classTimeRange(text), null, text);
  }
});

test('class draft clarifications apply only standalone dates and complete time ranges', () => {
  const { classDraftClarification } = load('utils/assistantClasses.js', {});
  const parse = text => classDraftClarification(text, '2026-12-16');
  assert.deepEqual(parse('С 5 по 7 говорю'), { start: '05:00', end: '07:00' });
  assert.deepEqual(parse('з 5 до 7, будь ласка!'), { start: '05:00', end: '07:00' });
  assert.deepEqual(parse('на понеділок'), { date: '2026-12-21' });
  assert.deepEqual(parse('на вторник'), { date: '2026-12-22' });
  assert.deepEqual(parse('во вторник с 22 по 23'), { date: '2026-12-22', start: '22:00', end: '23:00' });
  assert.equal(parse('И ещё на вторник с 22 по 23'), null);
  assert.equal(parse('на следующий вторник'), null);
  assert.deepEqual(parse('19 грудня'), { date: '2026-12-19' });
  assert.deepEqual(parse('tomorrow'), { date: '2026-12-17' });
  assert.deepEqual(parse('о 9:15'), { start: '09:15' });
  assert.deepEqual(parse('at 13:30'), { start: '13:30' });
  assert.deepEqual(parse('завтра з 9:30 до 11'), { date: '2026-12-17', start: '09:30', end: '11:00' });
  assert.deepEqual(parse('from 5 to 7 on Monday'), { date: '2026-12-21', start: '05:00', end: '07:00' });
  for (const text of ['Поставь физику с 5 по 7', 'add math tomorrow', 'from 5 to 7, room 201', 'завтра чи післязавтра',
    'завтра о 5', 'tomorrow 11:99', 'tomorrow?', 'from 6 to 5', '5-7', 'з 5 до 7 числа', '31.02.2027']) {
    assert.equal(parse(text), null, text);
  }
});

test('class drafts propose a new subject only for an explicit unmatched subject on addClass', () => {
  const { prepareClassDraft, reviewClassDrafts } = load('utils/assistantClasses.js', {});
  const schedule = { ...studio, subjects: [], schedule: Array.from({ length: 7 }, () => ({})) };
  const input = { operation: 'addClass', text: 'Фізика', subjectName: 'Фізика', subjectMention: 'физику',
    date: null, start: '05:00', end: '07:00' };
  const draft = prepareClassDraft(input, schedule);
  assert.equal(draft.createSubject, true);
  assert.equal(draft.newName, 'Фізика');
  assert.equal(reviewClassDrafts(schedule, [draft]).rows[0].hint, 'check_date');
  const review = reviewClassDrafts(schedule, [{ ...draft, date: '2026-12-17' }]);
  assert.equal(review.next.subjects[0].name, 'Фізика');
  assert.equal(schedule.subjects.length, 0);
  const known = prepareClassDraft(input, studio);
  assert.equal(known.subjectId, 'physics');
  assert.ok(!known.createSubject);
  const duplicate = prepareClassDraft(input, { subjects: [...studio.subjects, { id: 'more', name: 'Фізика' }] });
  assert.equal(duplicate.subjectId, null);
  assert.ok(!duplicate.createSubject);
  for (const patch of [{ operation: 'changeTime' }, { subjectName: null }, { subjectName: ' ' }, { subjectName: 'a'.repeat(81) }]) {
    assert.ok(!prepareClassDraft({ ...input, ...patch }, schedule).createSubject);
  }
});

test('missing dates, ambiguous classes and overlapping proposals require clarification', async t => {
  const { prepareClassDraft, reviewClassDrafts } = load('utils/assistantClasses.js', {});
  const schedule = { ...studio, id: 'studio' };
  const input = { text: 'Math', date: '2026-12-18', operation: 'changeTime',
    start: '14:30', end: null, previousStart: null, room: null };
  const draft = prepareClassDraft(input, schedule);
  assert.equal(reviewClassDrafts(schedule, [draft]).rows[0].hint, 'choose_time');
  const add = prepareClassDraft({ ...input, date: null, operation: 'addClass' }, schedule);
  const hint = patch => reviewClassDrafts(schedule, [{ ...add, ...patch }]).rows[0].hint;
  assert.equal(hint({}), 'check_date');
  assert.equal(hint({ date: input.date, start: '12:05' }), 'class_conflict');
  assert.equal(hint({ date: input.date, start: '23:55' }), 'class_time');
  assert.equal(hint({ date: input.date, start: null }), 'class_time');
  assert.equal(hint({ date: input.date, start: '15:00', end: '14:59' }), 'class_time');
  const form = await review(t, [input]);
  assert.equal(form.button('Save').disabled, true);
  assert.ok(form.tree.root.findByProps({ children: 'Choose the class time.' }));
  await act(async () => form.button('08:30 – 09:15').onPress());
  assert.equal(form.button('Save').disabled, false);
  assert.equal(form.requests.filter(Boolean).length, 1);
});

test('a confirmed mixed batch links to the new class and never overwrites a newer schedule', () => {
  const { prepareClassDraft, reviewClassDrafts } = load('utils/assistantClasses.js', {});
  const { prepareTaskDraft, reviewTaskDrafts, buildTaskBatch } = load('utils/taskDraftReview.js', {});
  const { createTaskDraftResolver } = load('utils/taskDraftLinking.js', {});
  const schedule = { ...studio, id: 'studio' };
  const add = prepareClassDraft({ text: 'Додай на завтрашній день пару з фізики о 13:00 в аудиторії 301', date: '2026-12-16' }, schedule);
  const plan = reviewClassDrafts(schedule, [add]);
  assert.equal(plan.next.schedule[3].week2.length, 1);
  assert.deepEqual(plan.next.dateLessons.map(entry => entry.date), ['2026-12-17']);
  assert.equal(plan.next.dateLessons[0].lessons[1].room, '301');
  assert.equal(reviewClassDrafts(schedule, [add, { ...add, id: 'more' }]).rows[1].hint, 'class_conflict');
  const task = prepareTaskDraft({ text: 'Вправа з фізики о 13:00', date: '2026-12-17' }, [], 'uk');
  const resolve = createTaskDraftResolver(plan.next, new Date(2026, 11, 16));
  const { tasks } = buildTaskBatch(plan.next, reviewTaskDrafts([task], [], resolve), 1234);
  assert.equal(tasks[0].lessonRef.date, '2026-12-17');
  assert.equal(tasks[0].lessonRef.lessonIndex, 1);
  const regular = reviewClassDrafts(schedule, [{ ...add, scope: 'regular' }]).next;
  assert.equal(regular.schedule[3].week2[1].room, '301');
  assert.equal(regular.dateLessons, undefined);
  let data = { schedules: [{ ...schedule, schedule: [] }] };
  const actions = load('hooks/useTaskActions.js', {
    react: { useCallback: callback => callback },
    '../context/ScheduleProvider': { useScheduleActions: () => ({ setData: update => { data = update(data); } }) },
    '../services/attachmentService': { normalizeAttachmentDraftList: () => [] },
  }).default();
  assert.equal(actions.addTasks(schedule.id, tasks, [], plan), false);
  assert.equal(data.schedules[0].tasks, undefined);
  data = { schedules: [schedule] };
  assert.equal(actions.addTasks(schedule.id, tasks, [], plan), true);
  assert.equal(data.schedules[0].tasks[0].lessonRef.start, '13:00');
  assert.equal(data.schedules[0].dateLessons[0].lessons.length, 2);
  assert.equal(actions.addTasks(schedule.id, [], [], plan), false);
});

test('voice previews and pending questions return only for their own account and schedule, without resending', async t => {
  const storage = sessionStorage();
  const service = load('services/taskAssistantStorage.js', { '@react-native-async-storage/async-storage': storage });
  const options = { storage, os: 'android', studio, mocks: {
    expo: nativeSpeech(async () => ({ results: ['Add a Math class tomorrow'] })),
  }, items: [{ operation: 'addClass', text: 'Math', date: '2026-12-17', start: null, end: null, room: null, previousStart: null }] };
  const first = await renderAssistant(t, true, 'studio', options);
  await act(async () => first.button('Dictate').onPress());
  await act(async () => first.tree.unmount());
  assert.equal((await service.loadAssistantSession('user', 'studio')).transcript, 'Add a Math class tomorrow');
  assert.equal((await service.loadAssistantSession('other', 'studio')).transcript, null);
  assert.equal((await service.loadAssistantSession('user', 'school')).transcript, null);
  const next = await renderAssistant(t, true, 'studio', options);
  assert.deepEqual(next.requests, [undefined]);
  assert.equal(next.tree.root.findAllByType('Input').length, 1);
  assert.equal(next.tree.root.findAllByProps({ accessibilityLabel: 'Send to Firebase' }).length, 1);
  assert.equal(next.tree.root.findAllByProps({ label: 'Insert text' }).length, 0);
  assert.equal(next.input().value, 'Add a Math class tomorrow');
  await next.confirmAge();
  await act(async () => next.button('Send to Firebase').onPress());
  assert.equal(next.button('Save').disabled, true);
  await act(async () => next.tree.unmount());
  const saved = await service.loadAssistantSession('user', 'studio');
  assert.equal(saved.transcript, null);
  assert.equal(saved.drafts[0].start, null);
  const last = await renderAssistant(t, true, 'studio', options);
  assert.equal(last.button('Save').disabled, true);
  await act(async () => last.tree.root.findByProps({ accessibilityLabel: 'Start (HH:MM)' }).props.onChangeText('13:30'));
  assert.equal(last.button('Save').disabled, false);
  await act(async () => last.button('Save').onPress());
  assert.deepEqual(last.requests, [undefined]);
  assert.equal((await service.loadAssistantSession('user', 'studio')).drafts, null);
});

test('pending work updates the badge without opening dialogs on refresh or on a draft keystroke', async t => {
  const calls = [];
  const onPending = (...args) => calls.push(args);
  const session = { text: 'typing', queue: [], reviews: [] };
  const Notice = load('pages/Settings/components/Premium/AssistantNotice.jsx', {
    'react-native': { Platform: { OS: 'web' } },
    '../../AccountAccessContext': { useAccountAccess: () => ({ adult: true }) },
    '../../../../context/ScheduleProvider': {
      useScheduleData: () => ({ global: {}, isLoading: false }),
      useScheduleSync: () => ({ isOnline: true }),
    },
    './useAssistantSession': () => ({ session }),
  }).default;
  const screen = () => React.createElement(Notice, {
    uid: 'user', schedules: [{ id: 'school' }, { id: 'deleted', isDeleted: true }], lang: 'en', onPending,
  });
  let tree;
  await act(async () => { tree = create(screen()); });
  assert.deepEqual(calls, []);
  session.drafts = [{ text: 'Math' }];
  session.reviews = [{ requestId: 'second' }];
  session.queue = [{ error: 'unavailable', retryAt: Date.now() + 5000 }, { error: 'empty' }];
  await act(async () => tree.update(screen()));
  await act(async () => tree.update(screen()));
  assert.deepEqual(calls, [['user', 'school', 1]]);
  session.chats = [{ chatId: 'other', drafts: [{ text: 'Physics' }] }];
  session.queue.push({ chatId: 'other', error: 'invalid' });
  await act(async () => tree.update(screen()));
  assert.deepEqual(calls, [['user', 'school', 1], ['user', 'school', 0], ['user', 'school', 2]]);
  await act(async () => tree.unmount());
  assert.deepEqual(calls.at(-1), ['user', 'school', 0]);
});

async function sendMessage(chat, text) {
  const composer = () => chat.tree.root.findByProps({ accessibilityLabel: 'What should change?' }).props;
  await act(async () => composer().onChangeText(text));
  const button = chat.button('Send to Firebase');
  assert.equal(button.disabled, false);
  await act(async () => button.onPress());
}

test('the same assistant planet reacts to failure, retry and a successful reply', async t => {
  const first = Promise.withResolvers();
  const retry = Promise.withResolvers();
  let attempts = 0;
  const chat = await renderAssistant(t, true, 'studio', { confirmed: true,
    respond: async ({ requestId }) => {
      await (++attempts === 1 ? first : retry).promise;
      return { requestId, quota, tasks: drafts };
    },
  });
  await sendMessage(chat, 'Read chapter two');
  const planet = chat.tree.root.findByType('AssistantMark');
  assert.equal(planet.props.state, 'thinking');
  await act(async () => first.reject(Error('invalid')));
  assert.equal(planet.props.state, 'error');
  await act(async () => chat.button('Try again').onPress());
  assert.equal(planet.props.state, 'thinking');
  await act(async () => retry.resolve());
  assert.equal(planet.props.state, 'idle');
  assert.equal(chat.tree.root.findByType('AssistantMark'), planet);
});

test('two previously failed messages retry independently and retain their request IDs and original day', async t => {
  const storage = sessionStorage();
  const queue = ['Read chapter two', 'Study maths'].map(text => ({
    id: randomUUID(), version: 'task-drafts-v1', today: '2026-12-16', mode: 'demo', messages: [text],
    attempts: 6, error: 'unavailable', retryAt: null,
  }));
  await storage.setItem('task_assistant:user:studio', JSON.stringify({ launch: 'first-launch', queue }));
  const chat = await renderAssistant(t, true, 'studio', { storage, confirmed: true,
    respond: async ({ messages, requestId }) => ({ requestId, quota, tasks: [{ text: messages[0], date: null }] }),
  });
  assert.deepEqual(chat.requests, [undefined]);
  assert.equal(chat.tree.root.findAllByType('Switch').length, 0);
  assert.equal(chat.tree.root.findAllByType('Text').filter(node =>
    node.props.children === 'Couldn’t reach the assistant. Your messages are saved on this device.').length, 2);
  const retries = chat.tree.root.findAllByProps({ label: 'Try again' });
  assert.equal(retries.length, 2);
  await act(async () => retries[0].props.onPress());
  assert.deepEqual(chat.requests.filter(Boolean).map(item => item.requestId), [queue[0].id]);
  await act(async () => chat.button('Try again').onPress());
  assert.deepEqual(chat.requests.filter(Boolean), queue.map(({ messages, id, today, mode }) => ({
    messages, requestId: id, today, mode, adult: true, consent: true,
  })));
  const session = storage.current();
  assert.deepEqual(session.queue, []);
  assert.deepEqual([session.prompts, ...session.reviews.map(item => item.prompts)], queue.map(item => item.messages));
  assert.equal(chat.saved.length, 0);
  assert.equal(chat.tree.root.findAllByProps({ label: 'Try again' }).length, 0);
  assert.equal(chat.tree.root.findAllByProps({ children: queue[0].messages[0] }).length, 1);
});

test('offline messages survive restarts and reconnect as one request with the local date of capture', async t => {
  const beforeMidnight = new Date(2026, 11, 16, 23, 30).getTime();
  t.mock.timers.enable({ apis: ['Date'], now: beforeMidnight });
  const storage = sessionStorage();
  const options = { storage, isOnline: false, confirmed: true };
  const first = await renderAssistant(t, true, 'studio', options);
  await sendMessage(first, 'Move Math class tomorrow to Friday');
  await act(async () => first.tree.unmount());
  const second = await renderAssistant(t, true, 'studio', options);
  await sendMessage(second, 'Read chapter two tomorrow');
  const [pending] = storage.current().queue;
  assert.deepEqual(pending.messages, ['Move Math class tomorrow to Friday', 'Read chapter two tomorrow']);
  assert.equal(storage.current().text, '');
  assert.deepEqual(second.requests, []);
  await act(async () => second.tree.unmount());
  t.mock.timers.setTime(beforeMidnight + 3600000);
  const other = await renderAssistant(t, true, 'school', { ...options, isOnline: true });
  assert.deepEqual(other.requests, [undefined]);
  const resumed = await renderAssistant(t, true, 'studio', options);
  await resumed.online(true);
  const commands = resumed.requests.filter(Boolean);
  assert.equal(commands.length, 1);
  assert.equal(commands[0].today, '2026-12-16');
  assert.equal(commands[0].requestId, pending.id);
  assert.deepEqual(commands[0].messages, pending.messages);
  assert.deepEqual(storage.current().queue, []);
  assert.deepEqual(storage.current().prompts, pending.messages);
  assert.equal(storage.current().drafts.length, 2);
  assert.equal(resumed.saved.length, 0);
  await resumed.online(false);
  await resumed.online(true);
  assert.equal(resumed.requests.filter(Boolean).length, 1);
});

test('typing in iPhone history starts a chat without losing focus or changing the previous draft', async t => {
  const Layout = ({ menu, children, composer }) => React.createElement('Layout', {}, menu, children, composer?.(300));
  const storage = sessionStorage();
  const chat = await renderAssistant(t, false, 'studio', { confirmed: true, os: 'ios', Layout, storage, mocks: {
    '../../../../navigation/navigationMetrics': { usesNativeTabBar: () => true },
  } });
  const history = async () => {
    await act(async () => chat.button('Chat history').onPress());
    assert.equal(chat.tree.root.findAllByProps({ label: 'New chat' }).length, 0);
    assert.equal(chat.input().value, '');
    assert.equal(chat.button('Close').accessibilityState.expanded, true);
  };
  await history();
  const field = chat.tree.root.findByType('Input');
  await act(async () => chat.input().onChangeText('U'));
  assert.equal(chat.tree.root.findByType('Input'), field);
  assert.equal(chat.input().value, 'U');
  assert.ok(chat.button('Chat history'));
  await act(async () => chat.input().onChangeText('Unsent draft'));
  await act(async () => chat.input().onBlur());
  const first = storage.current().chatId;
  await history();
  assert.equal(storage.current().chatId, first);
  const type = chat.input().onChangeText;
  await act(async () => { type('Pasted'); type('Pasted text'); });
  assert.equal(chat.input().value, 'Pasted text');
  assert.notEqual(storage.current().chatId, first);
  assert.equal(storage.current().chats.length, 1);
  await openChat(chat, 'Unsent draft');
  assert.equal(chat.input().value, 'Unsent draft');
  assert.deepEqual(chat.requests, [undefined]);
});

test('the plus action opens a fresh chat once from a conversation, history or chat settings', async t => {
  const storage = sessionStorage();
  const onCreateHandled = t.mock.fn();
  const Layout = ({ menu, children, composer }) => React.createElement('Layout', {}, menu, children, composer?.(300));
  const chat = await renderAssistant(t, false, 'studio', { confirmed: true, storage, Layout, onCreateHandled });
  assert.equal(chat.input().autoFocus, false);
  await act(async () => chat.input().onChangeText('First draft'));
  await chat.createChat(1);
  assert.equal(chat.input().value, '');
  assert.equal(chat.input().autoFocus, true);
  await act(async () => chat.input().onChangeText('Second draft'));
  await act(async () => chat.input().onBlur());
  await chat.createChat(1);
  assert.equal(chat.input().value, 'Second draft');
  assert.equal(chat.input().autoFocus, false);
  await act(async () => chat.button('Chat history').onPress());
  assert.equal(chat.input().autoFocus, false);
  await chat.createChat(2);
  assert.ok(chat.button('Chat history'));
  assert.equal(chat.input().value, '');
  assert.equal(chat.input().autoFocus, true);
  await act(async () => chat.button('Chat settings').onPress());
  await chat.createChat(3);
  assert.equal(chat.button('Chat settings').accessibilityState.expanded, false);
  assert.equal(chat.input().autoFocus, true);
  assert.equal(onCreateHandled.mock.callCount(), 3);
  assert.deepEqual(storage.current().chats.map(chat => chat.text), ['Second draft', 'First draft']);
  await openChat(chat, 'First draft');
  assert.equal(chat.input().autoFocus, false);
  assert.deepEqual(chat.requests, [undefined]);
});

test('the iPhone plus opens the keyboard directly from the chat and history', async t => {
  const Layout = ({ menu, composer }) => React.createElement('Layout', {}, menu, composer?.(300));
  const chat = await renderAssistant(t, false, 'studio', {
    confirmed: true, os: 'ios', Layout, onCreateHandled: t.mock.fn(), mocks: {
      '../../../../navigation/navigationMetrics': { usesNativeTabBar: () => true },
    },
  });
  for (const request of [1, 2]) {
    if (request === 2) await act(async () => chat.button('Chat history').onPress());
    assert.equal(chat.input().autoFocus, false);
    await chat.createChat(request);
    assert.equal(chat.input().autoFocus, true);
    assert.equal(chat.input().value, '');
    await act(async () => chat.input().onChangeText('Draft'));
    assert.equal(chat.input().value, 'Draft');
    await act(async () => chat.input().onBlur());
  }
});

test('above native tabs the composer stays in the screen instead of the animated system accessory', async t => {
  const setOptions = t.mock.fn();
  const Layout = ({ composer }) => composer?.(300, React.createElement('Glass')) ?? null;
  const chat = await renderAssistant(t, false, 'studio', { confirmed: true, os: 'ios', Layout, mocks: {
    '@react-navigation/native': { useIsFocused: () => true, useNavigation: () => ({ setOptions }) },
    '../../../../navigation/navigationMetrics': { usesNativeTabBar: () => true },
    '../../../../services/assistantDictation': {
      hasDictation: () => true, voiceLocales: [], deviceVoiceLocale: () => 'en-US',
      dictate: async () => ({ text: 'Read' }),
    },
  } });
  const field = chat.tree.root.findByType('Input');
  const check = value => {
    assert.equal(chat.tree.root.findAllByType('Glass').length, 1);
    assert.equal(chat.tree.root.findByType('Input'), field, 'the field is not remounted');
    assert.equal(chat.input().value, value);
  };
  check('');
  assert.equal(chat.input().autoFocus, false);
  await act(async () => chat.input().onChangeText('Read chapter two'));
  await act(async () => chat.input().onBlur());
  check('Read chapter two');
  assert.equal(chat.button('Send to OpenAI').disabled, false);
  await act(async () => chat.button('Attach files').onPress());
  check('Read chapter two');
  await act(async () => chat.button('Attach files').onPress());
  await act(async () => chat.button('Dictate').onPress());
  assert.equal(chat.input().value, 'Read');
  await act(async () => chat.button('Cancel').onPress());
  assert.equal(chat.input().value, 'Read chapter two');
  assert.deepEqual(chat.requests, [undefined]);
  await act(async () => chat.tree.unmount());
  assert.equal(setOptions.mock.callCount(), 0);
});

async function loadChatLayout(t, os, insets, usesNativeTabBar) {
  const keyboard = {};
  const Platform = { OS: os };
  const scheduleLayoutAnimation = t.mock.fn();
  const { getFloatingBarLayout } = load('navigation/navigationMetrics.js', {
    'expo-constants': { ExecutionEnvironment: {} }, 'react-native': { Platform },
  });
  const glassLayout = load('components/ui/GlassHeaderLayout.jsx', { 'react-native': { View: 'View' } });
  const Chat = load('pages/Assistant/Assistant.jsx', {
    'react-native': {
      Platform, Dimensions: { get: () => ({ width: 390, height: 844 }) }, Pressable: 'Pressable', ScrollView: 'Scroll', View: 'View', Text: 'Text',
      Animated: { ...require('react-native-web').Animated, ScrollView: 'Scroll' },
      Keyboard: { isVisible: () => false, metrics: () => keyboard.metrics, scheduleLayoutAnimation, addListener: (key, fn) => {
        keyboard[key] = fn;
        return { remove() { delete keyboard[key]; } };
      } },
      StyleSheet: { create: styles => styles },
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => insets },
    'phosphor-react-native': { CalendarBlank: 'Calendar', CaretDown: 'Caret' },
    'expo-blur': {},
    '../../components/ui/AppBlur': 'Blur',
    '../../components/ui/GlassHeaderLayout': glassLayout,
    '../../components/ui/AppGlass': props => React.createElement('Glass', {
      ...props, onLayout: glassLayout.useHeaderGlass(props.borderRadius),
    }),
    '../../components/ui/EdgeGradientScrim': props => React.createElement('Scrim', {
      headerGlass: React.useContext(glassLayout.HeaderCutouts), ...props,
    }),
    '../../components/ui/GradientBackground': 'Gradient',
    '../../context/StudyBackgroundContext': require('../src/context/StudyBackgroundContext.js'),
    '../../context/ScheduleProvider': {
      useScheduleLayout: () => ({ tabBarHeight: 98 }), useScheduleData: () => ({ lang: 'en' }),
    },
    '../../hooks/useAppTheme': () => ({ colors: { backgroundColor: '#121214' } }),
    '../../navigation/navigationMetrics': { usesNativeTabBar, getFloatingBarLayout },
    '../Settings/AccountAccessContext': { useAccountAccess: () => ({ isPremium: false }) },
    '../Settings/components/Premium/TaskAssistant': 'Chat',
  }).default;
  let wrapper;
  await act(async () => { wrapper = create(React.createElement(Chat, { route: {} })); });
  const { Layout } = wrapper.root.findByType('Chat').props;
  await act(async () => wrapper.unmount());
  return { Layout, keyboard, scheduleLayoutAnimation };
}

test('the assistant lets the shared tab backdrop show through and restores its own background when disabled', async t => {
  const { StudyBackgroundContext } = require('../src/context/StudyBackgroundContext.js');
  for (const os of ['ios', 'android', 'web']) {
    const { Layout } = await loadChatLayout(t, os, { top: 0, bottom: 0, left: 0, right: 0 }, () => false);
    if (os === 'web' && !global.window) {
      global.window = {};
      t.after(() => { delete global.window; });
    }
    const render = value => React.createElement(StudyBackgroundContext.Provider, { value }, React.createElement(Layout));
    let tree;
    await act(async () => { tree = create(render(false)); });
    t.after(() => act(async () => tree.unmount()));
    const page = () => Object.assign({}, ...tree.root.findAllByType('View')[0].props.style).backgroundColor;
    const gradients = () => tree.root.findAllByType('Gradient').length;
    assert.equal(page(), '#121214', os);
    assert.equal(gradients(), os === 'ios' ? 0 : 1, os);
    await act(async () => tree.update(render(true)));
    assert.equal(page(), undefined, os);
    assert.equal(gradients(), 0, os);
    await act(async () => tree.update(render(false)));
    assert.equal(page(), '#121214', os);
    assert.equal(gradients(), os === 'ios' ? 0 : 1, os);
  }
});

test('Android keeps the composer above the keyboard without double insets when the window resizes', async t => {
  const { Layout, keyboard } = await loadChatLayout(t, 'android', { top: 0, bottom: 32, left: 0, right: 0 }, () => false);
  let bottom = 844;
  let tree;
  await act(async () => {
    tree = create(React.createElement(Layout, { composer: () => React.createElement('Input') }), {
      createNodeMock: () => ({ getBoundingClientRect: () => ({ bottom }) }),
    });
  });
  const page = () => tree.root.findAllByType('View')[0].props;
  const padding = () => page().style.at(-1).paddingBottom;
  assert.equal(padding(), 0);
  keyboard.metrics = { screenY: 508, height: 304 };
  await act(async () => keyboard.keyboardDidShow({ endCoordinates: keyboard.metrics }));
  assert.equal(padding(), 336);
  bottom = 508;
  await act(async () => page().onLayout());
  assert.equal(padding(), 0);
  keyboard.metrics = { screenY: 450, height: 362 };
  await act(async () => keyboard.keyboardDidShow({ endCoordinates: keyboard.metrics }));
  assert.equal(padding(), 58);
  keyboard.metrics = null;
  await act(async () => keyboard.keyboardDidHide());
  assert.equal(padding(), 0);
  await act(async () => tree.unmount());
});

test('the iPhone reserves the same quota and menu space during session restore, offline, error and refresh', async t => {
  const { Layout } = await loadChatLayout(t, 'ios', { top: 47, bottom: 34, left: 0, right: 0 }, () => true);
  const restore = Promise.withResolvers();
  const check = Promise.withResolvers();
  const retry = Promise.withResolvers();
  let calls = 0;
  const chat = await renderAssistant(t, false, undefined, {
    os: 'ios', confirmed: true, Layout, storage: { ...sessionStorage(), getItem: () => restore.promise },
    loadQuota: () => (++calls === 1 ? check : retry).promise,
  });
  const root = chat.tree.root;
  const fixedHeader = () => {
    const meter = root.findAllByType('View').find(view => view.props.style?.width === 84);
    assert.equal(meter.props.style.height, 44);
    assert.equal(root.findAllByType('Scroll')[0].props.scrollIndicatorInsets.top, 99);
    assert.equal(root.findByProps({ edge: 'top' }).props.height, 99);
    assert.ok(root.findByProps({ children: 'School' }));
    assert.ok(chat.button('Chat history'));
    assert.ok(chat.button('Chat settings'));
  };
  fixedHeader();
  assert.equal(chat.button('Chat settings').disabled, true);
  await act(async () => restore.resolve(null));
  fixedHeader();
  assert.equal(chat.button('Chat settings').disabled, false);
  assert.equal(root.findAllByProps({ accessibilityRole: 'progressbar' }).length, 0);
  await act(async () => check.reject(Error('unavailable')));
  fixedHeader();
  assert.ok(chat.button('Refresh AI usage'));
  await chat.online(false);
  fixedHeader();
  assert.ok(root.findByProps({ children: '—' }));
  await chat.online(true);
  fixedHeader();
  await act(async () => retry.resolve({ quota: { ...quota, used: 2 } }));
  fixedHeader();
  assert.ok(root.findByProps({ children: '1/3' }));
  assert.equal(calls, 2);
});

test('the iPhone chat keeps glass inside the safe area and shows each repeated request with its own reply', async t => {
  let nativeTabs = false;
  const { Layout, keyboard, scheduleLayoutAnimation } = await loadChatLayout(t, 'ios',
    { top: 47, bottom: 34, left: 0, right: 0 }, () => nativeTabs);
  global.requestAnimationFrame = setImmediate;
  global.cancelAnimationFrame = clearImmediate;
  t.after(() => { delete global.requestAnimationFrame; delete global.cancelAnimationFrame; });
  const storage = sessionStorage();
  const selectedIds = ['school', 'studio'];
  const queue = ['invalid', 'exhausted'].map(error => ({
    id: randomUUID(), version: 'task-drafts-v1', today: '2026-12-16', mode: 'live', messages: ['Read chapter two'],
    attempts: 1, error, retryAt: null, scheduleIds: selectedIds,
  }));
  await storage.setItem('task_assistant:user:studio', JSON.stringify({ launch: 'first-launch', queue, selectedIds, devLive: true }));
  const chat = await renderAssistant(t, true, 'studio', { storage, Layout, confirmed: true, os: 'ios',
    createNodeMock: node => node.type === 'View' ? { offsetHeight: 99 } : null,
    mocks: { expo: { requireOptionalNativeModule: () => null } } });
  const root = chat.tree.root;
  const content = () => root.findAllByType('Text').map(node => node.props.children);
  const stage = () => root.findByType('Scroll').parent.parent;
  const page = () => stage().parent.props.style.at(-1);
  const header = () => stage().children.at(-2).findAllByType('View')[1].props;
  const dock = () => stage().children.at(-1).props;
  const scroll = () => root.findByType('Scroll').props;
  const edge = side => root.findAllByType('Scrim').find(node => node.props.edge === side).props;
  const checkBottom = (dockOffset, reserved) => {
    assert.equal(Object.assign({}, ...stage().props.style).marginBottom, undefined);
    assert.equal(dock().style.at(-1).bottom, dockOffset);
    assert.equal(scroll().scrollIndicatorInsets.bottom, reserved);
    assert.equal(scroll().contentContainerStyle.at(-1).paddingBottom, reserved + 8);
    assert.equal(edge('bottom').height, reserved);
    assert.equal(edge('bottom').barHeight, reserved);
    assert.equal(edge('bottom').navigation.showTabs, dockOffset > 8);
  };
  assert.equal(root.findAllByType('Gradient').length, 0);
  assert.equal(root.findAllByType('Glass').length, 3);
  assert.equal(page().paddingTop, undefined);
  assert.equal(header().style.at(-1).marginTop, 47 + 8);
  const lenses = root.findAllByType('Glass');
  const measure = (x, width) => ({ currentTarget: { measureLayout: (_, report) => report(x, 55, width, 44) } });
  await act(async () => {
    lenses[0].props.onLayout(measure(12, 125));
    lenses[1].props.onLayout(measure(206, 172));
  });
  assert.equal(lenses[2].props.onLayout, undefined, 'the composer never cuts a hole in the header');
  assert.deepEqual(edge('top').headerGlass, [
    { x: 12, y: 55, width: 125, height: 44, radius: 22 },
    { x: 206, y: 55, width: 172, height: 44, radius: 22 },
  ]);
  assert.equal(edge('top').headerTop, header().style.at(-1).marginTop);
  assert.equal(scroll().scrollIndicatorInsets.top, 47 + 8 + 44);
  assert.equal(scroll().contentContainerStyle.at(-1).paddingTop, 47 + 8 + 44 + 8);
  assert.equal(edge('top').height, scroll().scrollIndicatorInsets.top);
  assert.equal(edge('top').barHeight, scroll().scrollIndicatorInsets.top);
  const opacity = () => ['top', 'bottom'].map(side => edge(side).blurOpacity?.__getValue());
  await act(async () => {
    scroll().onLayout({ nativeEvent: { layout: { height: 800 } } });
    scroll().onContentSizeChange(390, 800);
  });
  assert.deepEqual(opacity(), [0, 0]);
  await act(async () => scroll().onContentSizeChange(390, 1200));
  assert.deepEqual(opacity(), [0, 1]);
  const move = y => scroll().onScroll({ nativeEvent: { contentOffset: { y } } });
  move(200);
  assert.deepEqual(opacity(), [1, 1]);
  move(376);
  assert.deepEqual(opacity(), [1, 0.5]);
  move(400);
  assert.deepEqual(opacity(), [1, 0], 'the empty area behind the input has no material tint');
  await act(async () => scroll().onContentSizeChange(390, 700));
  assert.deepEqual(opacity(), [0, 0]);
  move(-40);
  assert.deepEqual(opacity(), [0, 0]);
  checkBottom(114, 174);
  nativeTabs = true;
  await act(async () => dock().onLayout({ nativeEvent: { layout: { height: 61 } } }));
  checkBottom(91, 152);
  assert.deepEqual(edge('bottom').navigation.composer, { bottom: 91, height: 61, inset: 21, maxWidth: 720, radius: 30 });
  assert.equal(dock().style.at(-1).paddingHorizontal, 21 - 12, 'the input lines up with the native tab bar');
  assert.ok(content().includes('2 schedules'));
  assert.ok(content().includes('3/3'));
  assert.deepEqual(root.findByProps({ accessibilityRole: 'progressbar' }).props.accessibilityValue,
    { min: 0, max: 3, now: 3, text: 'Responses left · 3 of 3' });
  assert.equal(content().filter(line => line === 'School · Design').length, 2);
  assert.equal(content().filter(line => line === 'Read chapter two').length, 2);
  assert.equal(root.findAllByProps({ accessibilityLabel: 'Copy message' }).length, 2);
  assert.equal(root.findAllByProps({ accessibilityLabel: 'Send again to OpenAI' }).length, 2);
  assert.ok(content().includes('The service couldn’t read this request. Try sending it again.'));
  assert.ok(chat.button('Try again'));
  assert.ok(content().includes('Response limit reached'));
  assert.equal(root.findAllByProps({ accessibilityLabel: 'Send to OpenAI' }).length, 0);
  await act(async () => {
    keyboard.keyboardWillShow({ duration: 250, easing: 'keyboard', endCoordinates: { screenY: 508, height: 336 } });
    dock().onLayout({ nativeEvent: { layout: { height: 60 } } });
    chat.input().onChangeText('New request');
  });
  checkBottom(8, 68);
  assert.equal(page().paddingBottom, 336, 'the page clears the keyboard even when an ad banner shortens it');
  assert.equal(scheduleLayoutAnimation.mock.callCount(), 1);
  assert.equal(edge('bottom').navigation.composer.bottom, 8);
  assert.equal(edge('bottom').navigation.composer.height, 60);
  assert.equal(edge('top').height, 47 + 8 + 44);
  await act(async () => stage().props.onLayout({ nativeEvent: { layout: { height: 210 } } }));
  assert.equal(edge('top').height, 47);
  assert.equal(edge('top').headerTop, undefined);
  assert.deepEqual(edge('top').headerGlass, []);
  await act(async () => stage().props.onLayout({ nativeEvent: { layout: { height: 800 } } }));
  assert.equal(edge('top').headerTop, 55);
  assert.ok(chat.button('Send to OpenAI'));
  await act(async () => { keyboard.keyboardWillHide({ duration: 250, easing: 'keyboard' }); chat.button('Chat settings').onPress(); });
  assert.equal(page().paddingBottom, 0);
  checkBottom(91, 151);
  assert.equal(root.findAllByProps({ accessibilityLabel: 'Remove these messages from the queue' }).length, 2);
  await act(async () => chat.button('Chat history').onPress());
  checkBottom(91, 151);
  assert.equal(root.findAllByProps({ label: 'New chat' }).length, 0);
  const historyDock = stage().children.at(-1);
  assert.ok(historyDock.findByType('Glass'));
  const field = historyDock.findByType('Input');
  assert.equal(field.props.value, '');
  assert.equal(field.props.placeholder, 'Message');
  await act(async () => field.props.onChangeText('Fresh request'));
  assert.equal(chat.input().value, 'Fresh request');
  assert.equal(storage.current().chats[0].text, 'New request');
  assert.deepEqual(storage.current().queue, queue);
  assert.deepEqual(chat.requests, [undefined]);
  await act(async () => chat.tree.unmount());
});

test('the chat tab respects native taps and widget schedules but ignores voice commands in a link', async t => {
  const Chat = load('pages/Assistant/Assistant.jsx', {
    'react-native': { StyleSheet: { create: value => value } },
    'react-native-safe-area-context': {},
    'phosphor-react-native': {},
    '../../config/layoutMetrics': {},
    'expo-blur': {},
    '../../components/ui/AppBlur': 'Blur',
    '../../components/ui/AppGlass': 'Glass',
    '../../components/ui/EdgeGradientScrim': 'Scrim',
    '../../components/ui/GradientBackground': 'Gradient',
    '../../config/uiTokens': { SPACE: {}, TYPE: {}, RADIUS: {} },
    '../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'uk' }) },
    '../../hooks/useAppTheme': () => ({ colors: {} }),
    '../Settings/AccountAccessContext': { useAccountAccess: () => ({ isPremium: false }) },
    '../Settings/components/Premium/TaskAssistant': 'Chat',
  }).default;
  const navigation = { setParams: t.mock.fn(), navigate: t.mock.fn() };
  const render = (voiceRequest, tabParams, createRequest) => React.createElement(Chat, {
    navigation, tabParams, route: { params: { scheduleId: 'studio', voiceRequest, createRequest } },
  });
  let tree;
  await act(async () => { tree = create(render('123', null, '456')); });
  t.after(() => act(async () => tree.unmount()));
  const chat = () => tree.root.findByType('Chat').props;
  assert.equal(chat().scheduleId, 'studio');
  assert.equal(chat().voiceRequest, undefined);
  assert.equal(chat().createRequest, undefined);
  await act(async () => tree.update(render(123)));
  assert.equal(chat().voiceRequest, 123);
  chat().onVoiceHandled();
  assert.deepEqual(navigation.setParams.mock.calls[0].arguments, [{ voiceRequest: undefined }]);
  await act(async () => tree.update(render(undefined, null, 456)));
  assert.equal(chat().createRequest, 456);
  chat().onCreateHandled();
  assert.deepEqual(navigation.setParams.mock.calls[1].arguments, [{ createRequest: undefined }]);
  await act(async () => tree.update(render(123, { scheduleId: 'school' })));
  assert.equal(chat().scheduleId, 'school');
  assert.equal(chat().voiceRequest, undefined);
  await act(async () => tree.update(render(123, { scheduleId: undefined })));
  assert.equal(chat().scheduleId, undefined);
  await act(async () => tree.update(render(undefined, null)));
  assert.equal(chat().scheduleId, 'studio');
});

test('long press dictates once and later voice sends preserve unrelated typed text during offline capture', async t => {
  const storage = sessionStorage();
  const onVoiceHandled = t.mock.fn();
  let phrase = 'Prepare report';
  const dictate = t.mock.fn(async () => phrase);
  const options = { storage, confirmed: true, isOnline: false, os: 'ios', onVoiceHandled,
    mocks: { expo: { requireOptionalNativeModule: name => {
      assert.equal(name, 'PlanItSpeech');
      return { dictate, cancel() {} };
    } } } };
  const first = await renderAssistant(t, true, 'studio', { ...options, voiceRequest: 1 });
  assert.equal(dictate.mock.calls[0].arguments[0], 'en-US');
  assert.equal(storage.current().transcript, phrase);
  assert.deepEqual(storage.current().queue, []);
  await act(async () => first.button('Send to Firebase').onPress());
  await act(async () => first.input().onChangeText('My unsent edit'));
  await act(async () => first.tree.unmount());
  phrase = 'Read the book';
  const next = await renderAssistant(t, true, 'studio', { ...options, voiceRequest: 2 });
  assert.equal(onVoiceHandled.mock.callCount(), 2);
  assert.equal(dictate.mock.callCount(), 2);
  assert.equal(next.button('Dictate and send').disabled, false);
  assert.equal(next.input().value, 'My unsent edit');
  assert.deepEqual(storage.current().queue[0].messages, ['Prepare report', 'Read the book']);
  assert.equal(storage.current().transcript, null);
  await next.online(true);
  assert.equal(next.requests.filter(Boolean).length, 1);
  assert.equal(storage.current().text, 'My unsent edit');
});

test('a second hold adds to an unsent dictation for review, even when quick send is enabled', async t => {
  const storage = sessionStorage();
  await storage.setItem('task_assistant:user:studio', JSON.stringify({
    launch: 'first-launch', voiceIntro: 'task-drafts-v1', text: 'Typed draft', transcript: 'Earlier words',
  }));
  const recognize = t.mock.fn(async () => ({ results: ['More words'] }));
  const chat = await renderAssistant(t, true, 'studio', {
    storage, confirmed: true, os: 'android', voiceRequest: 3, onVoiceHandled() {},
    mocks: { expo: nativeSpeech(recognize) },
  });
  assert.equal(recognize.mock.callCount(), 1);
  assert.equal(chat.input().value, 'Earlier words More words');
  assert.deepEqual(chat.requests, [undefined]);
  await act(async () => chat.button('Cancel').onPress());
  assert.equal(chat.input().value, 'Typed draft');
});

test('reconnecting resumes an interrupted request without waiting for its previous retry timer', async t => {
  const storage = sessionStorage();
  let interrupted = true;
  const chat = await renderAssistant(t, true, 'studio', {
    storage, confirmed: true, respond: async command => {
      if (interrupted) throw Error('unavailable');
      return { quota, requestId: command.requestId, tasks: drafts };
    },
  });
  await sendMessage(chat, 'Read notes');
  const [failed] = storage.current().queue;
  assert.ok(failed.retryAt > Date.now());
  await chat.online(false);
  interrupted = false;
  await chat.online(true);
  assert.deepEqual(chat.requests.filter(Boolean).map(item => item.requestId), [failed.id, failed.id]);
  assert.deepEqual(storage.current().queue, []);
});

test('new requests do not mutate a sent batch or overwrite a review in progress', async t => {
  const storage = sessionStorage();
  const first = Promise.withResolvers();
  const chat = await renderAssistant(t, true, 'studio', {
    storage, confirmed: true,
    respond: async command => {
      if (command.messages[0] === 'First') await first.promise;
      return { quota, requestId: command.requestId, tasks: [{ text: command.messages[0], date: command.today }] };
    },
  });
  await sendMessage(chat, 'First');
  await sendMessage(chat, 'Second');
  assert.deepEqual(storage.current().queue.map(item => item.messages), [['First'], ['Second']]);
  assert.equal(chat.tree.root.findByType('AssistantMark').props.state, 'thinking');
  await act(async () => first.resolve());
  assert.deepEqual(chat.requests.filter(Boolean).map(item => item.messages), [['First'], ['Second']]);
  assert.equal(chat.input().value, 'First');
  await act(async () => chat.input().onChangeText('Edited first'));
  await sendMessage(chat, 'Third');
  assert.equal(chat.input().value, 'Edited first');
  assert.equal(storage.current().reviews.length, 2);
  await act(async () => chat.tree.unmount());
  const restored = await renderAssistant(t, true, 'studio', { storage });
  await act(async () => restored.button('Add 1 task').onPress());
  assert.equal(restored.saved[0].task.text, 'Edited first');
  assert.equal(restored.input().value, 'Second');
  assert.equal(storage.current().reviews[0].drafts[0].text, 'Third');
});

test('retry uses the persisted request ID and a failed storage write cannot submit a message', async t => {
  const storage = sessionStorage();
  const persist = storage.setItem;
  let offlineStorage = true;
  storage.setItem = (...args) => offlineStorage ? Promise.reject(Error('full')) : persist(...args);
  let failed = false;
  const chat = await renderAssistant(t, true, 'studio', { storage, confirmed: true,
    respond: async command => {
      assert.equal(storage.current().queue[0].id, command.requestId);
      if (!failed) { failed = true; throw Error('unavailable'); }
      return { quota, requestId: command.requestId, tasks: drafts };
    },
  });
  await act(async () => chat.input().onChangeText('Read notes'));
  assert.equal(chat.button('Send to Firebase').disabled, true);
  assert.deepEqual(chat.requests, [undefined]);
  offlineStorage = false;
  await act(async () => chat.button('Try again').onPress());
  await sendMessage(chat, 'Read notes');
  assert.equal(storage.current().queue[0].error, 'unavailable');
  await act(async () => chat.button('Try again').onPress());
  assert.deepEqual(chat.requests[1], chat.requests[2]);
  assert.deepEqual(storage.current().queue, []);
  assert.equal(storage.current().drafts.length, 2);
});

test('moving a class across dates preserves the time and its tasks and blocks occupied destinations', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 16).getTime() });
  const { prepareClassDraft, reviewClassDrafts, getChangedClassRef } = load('utils/assistantClasses.js', {});
  const schedule = structuredClone({ ...studio, id: 'studio' });
  schedule.tasks = [{ id: 'task', text: 'Report', lessonRef: { scheduleId: 'studio', subjectId: 'physics',
    date: '2026-12-17', dayIndex: 3, weekKey: 'week2', lessonIndex: 0, seriesId: 'series', start: '10:00', end: '11:15' } }];
  const draft = prepareClassDraft({ text: 'Завтра пара з фізики переноситься на післязавтра', date: '2026-12-16' }, schedule);
  assert.equal(draft.operation, 'moveClass');
  assert.equal(draft.fromDate, '2026-12-17');
  assert.equal(draft.date, '2026-12-18');
  const plan = reviewClassDrafts(schedule, [draft]);
  assert.equal(plan.rows[0].hint, undefined);
  assert.equal(getChangedClassRef(plan).start, '10:00');
  assert.equal(getChangedClassRef(plan).date, '2026-12-18');
  assert.equal(plan.next.schedule[3].week2.length, 1);
  assert.deepEqual(plan.next.dateLessons.map(entry => [entry.date, entry.lessons.map(item => item?.subjectId ?? null)]),
    [['2026-12-17', [null]], ['2026-12-18', ['math', 'math', 'physics']]]);
  assert.equal(plan.next.tasks[0].lessonRef.date, '2026-12-18');
  const regular = reviewClassDrafts(schedule, [{ ...draft, scope: 'regular' }]).next;
  assert.equal(regular.schedule[3].week2.length, 0);
  assert.equal(regular.tasks[0].lessonRef.date, '2026-12-18');
  assert.equal(schedule.tasks[0].lessonRef.date, '2026-12-17');
  assert.equal(reviewClassDrafts(schedule, [{ ...draft, start: '12:00' }]).rows[0].hint, 'class_conflict');
  const unknown = prepareClassDraft({ text: 'Завтра пара переноситься на післязавтра', date: '2026-12-16' }, schedule);
  assert.equal(reviewClassDrafts(schedule, [unknown]).rows[0].hint, 'class_subject');
});

test('one-time days replace only their date, keep class positions and can be restored', t => {
  const { planOneTimeClass, restoreRegularDay, hasOneTimeDay, setOneTimeDay } = load('utils/oneTimeClasses.js', {});
  const { getScheduleDayLessons, prepareScheduleDays } = load('utils/scheduleTime.js', {});
  const schedule = structuredClone({ ...studio, id: 'studio' });
  const now = new Date(2026, 11, 16);
  t.mock.timers.enable({ apis: ['Date'], now: now.getTime() });
  const change = { operation: 'addClass', date: '2026-12-17', lesson: { subjectId: 'math' }, start: '12:00', end: '13:00' };
  const added = planOneTimeClass(schedule, change, now);
  assert.equal(hasOneTimeDay(added, '2026-12-17'), true);
  assert.equal(added.schedule, schedule.schedule);
  assert.deepEqual(getScheduleDayLessons(added, new Date(2026, 11, 17)).map(item => item.subjectId), ['physics', 'math']);
  assert.deepEqual(getScheduleDayLessons(added, new Date(2026, 11, 31)).map(item => item.subjectId), ['physics']);
  assert.equal(prepareScheduleDays(added)(new Date(2026, 11, 17)).oneTime, true);
  assert.equal(prepareScheduleDays(added)(new Date(2026, 11, 31)).oneTime, undefined);
  assert.equal(planOneTimeClass(added, { ...change, start: '10:30', end: '11:00' }, now), null);

  const moved = planOneTimeClass(added, { operation: 'moveClass', fromDate: '2026-12-17', date: '2026-12-18', lessonIndex: 0,
    start: '14:00', end: '15:15' }, now);
  const thursday = getScheduleDayLessons(moved, new Date(2026, 11, 17));
  assert.equal(thursday[0], null);
  assert.equal(thursday[1].subjectId, 'math');
  assert.deepEqual(getScheduleDayLessons(moved, new Date(2026, 11, 18)).at(-1),
    { ...studio.schedule[3].week2[0], startTime: '14:00', endTime: '15:15' });

  const restored = restoreRegularDay(moved, '2026-12-17');
  assert.equal(hasOneTimeDay(restored, '2026-12-17'), false);
  assert.equal(hasOneTimeDay(restored, '2026-12-18'), true);
  const emptied = setOneTimeDay(restored, '2026-12-18', [], now);
  assert.deepEqual(getScheduleDayLessons(emptied, new Date(2026, 11, 18)), []);
  const later = setOneTimeDay(emptied, '2027-01-04', [], new Date(2027, 0, 4));
  assert.deepEqual(later.dateLessons.map(entry => entry.date), ['2027-01-04'], 'days older than a week are dropped');
});

test('one-time edits skip a vanished spring interval and never move a linked task into it', t => {
  setTestTimeZone(t, 'Europe/Kyiv');
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 2, 27).getTime() });
  const { prepareClassDraft, reviewClassDrafts } = load('utils/assistantClasses.js', {});
  const { buildLessonOccurrences } = load('utils/scheduleTime.js', {});
  const original = { ...structuredClone(studio), id: 'school', repeat: 1,
    schedule: Array.from({ length: 7 }, () => ({ week1: [] })) };
  original.schedule[5].week1.push({ subjectId: 'math', timeMode: 'custom', startTime: '03:10', endTime: '03:40' });
  original.tasks = [{ id: 'task', lessonRef: { scheduleId: 'school', subjectId: 'math', date: '2026-03-28', lessonIndex: 0 } }];
  const change = { text: 'Math', operation: 'addClass', date: '2026-03-29', start: '03:10', end: '03:40' };
  for (const input of [change, { ...change, operation: 'moveClass', fromDate: '2026-03-28' }]) {
    const draft = prepareClassDraft(input, original);
    const review = reviewClassDrafts(original, [draft]);
    assert.equal(review.rows[0].hint, 'class_time_skipped');
    assert.equal(review.next, original);
    assert.equal(review.next.tasks[0].lessonRef.date, '2026-03-28');
  }
  for (const [start, end] of [['02:45', '04:15'], ['04:00', '04:30']]) {
    const draft = prepareClassDraft({ ...change, start, end }, original);
    const updated = reviewClassDrafts(original, [draft]).next;
    assert.equal(buildLessonOccurrences(updated, { from: change.date, horizonDays: 1 }).length, 1);
  }
});

test('a late one-time class cannot overlap the start of a legacy overnight class', () => {
  const { planOneTimeClass } = load('utils/oneTimeClasses.js', {});
  const schedule = structuredClone(studio);
  schedule.schedule[3].week2 = [{ subjectId: 'physics', timeMode: 'custom', startTime: '23:10', endTime: '00:15' }];
  const add = { operation: 'addClass', date: '2026-12-17', lesson: { subjectId: 'math' }, start: '23:20', end: '23:45' };
  const now = new Date(2026, 11, 16);
  assert.equal(planOneTimeClass(schedule, add, now), null);
  assert.equal(planOneTimeClass(schedule, { ...add, start: '22:25', end: '23:10' }, now).dateLessons.length, 1);
});

test('a move reserves both one-time dates without evicting another change or moving a task alone', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 16).getTime() });
  const { prepareClassDraft, reviewClassDrafts } = load('utils/assistantClasses.js', {});
  const { MAX_ONE_TIME_DAYS, restoreRegularDay } = load('utils/oneTimeClasses.js', {});
  const { formatLocalDateKey } = load('utils/scheduleTime.js', {});
  const schedule = {
    ...structuredClone(studio), id: 'studio',
    tasks: [{ id: 'task', lessonRef: { scheduleId: 'studio', subjectId: 'physics', date: '2026-12-17',
      dayIndex: 3, weekKey: 'week2', lessonIndex: 0, seriesId: 'series', start: '10:00', end: '11:15' } }],
    dateLessons: Array.from({ length: MAX_ONE_TIME_DAYS - 1 }, (_, index) => ({
      date: formatLocalDateKey(new Date(2027, 0, index + 1)), lessons: [],
    })),
  };
  const move = prepareClassDraft({ text: 'Завтра пара з фізики переноситься на післязавтра', date: '2026-12-16' }, schedule);
  const blocked = reviewClassDrafts(schedule, [move]);
  assert.equal(blocked.rows[0].hint, 'one_time_limit');
  assert.equal(blocked.rows[0].blocked, true);
  assert.equal(blocked.next, schedule);
  assert.equal(schedule.tasks[0].lessonRef.date, '2026-12-17');

  const free = restoreRegularDay(schedule, schedule.dateLessons[0].date);
  const moved = reviewClassDrafts(free, [move]).next;
  assert.equal(moved.dateLessons.length, MAX_ONE_TIME_DAYS);
  assert.deepEqual(moved.dateLessons[0].lessons, [null]);
  assert.equal(moved.dateLessons[1].lessons.at(-1).subjectId, 'physics');
  assert.equal(moved.tasks[0].lessonRef.date, '2026-12-18');
  assert.deepEqual(moved.dateLessons.slice(2), schedule.dateLessons.slice(1));
});

test('full one-time schedules allow existing dates to change and expired dates to be reclaimed', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 16).getTime() });
  const { prepareClassDraft, reviewClassDrafts } = load('utils/assistantClasses.js', {});
  const { MAX_ONE_TIME_DAYS, setOneTimeDay } = load('utils/oneTimeClasses.js', {});
  const { formatLocalDateKey } = load('utils/scheduleTime.js', {});
  const schedule = { ...structuredClone(studio), dateLessons: Array.from({ length: MAX_ONE_TIME_DAYS }, (_, index) => ({
    date: formatLocalDateKey(new Date(2027, 0, index + 1)), lessons: [],
  })) };
  const change = prepareClassDraft({ text: 'Зміни аудиторію для фізики завтра на 204', date: '2026-12-16' }, schedule);
  assert.equal(change.operation, 'changeRoom');
  const blocked = reviewClassDrafts(schedule, [change]);
  assert.equal(blocked.rows[0].hint, 'one_time_limit');
  assert.equal(blocked.next, schedule);
  const lessons = [{ subjectId: 'physics' }];
  const modified = setOneTimeDay(schedule, '2027-01-01', lessons);
  assert.equal(modified.dateLessons[0].lessons, lessons);
  const available = { ...schedule, dateLessons: [{ date: '2026-12-01', lessons: [] }, ...schedule.dateLessons.slice(1)] };
  const changed = reviewClassDrafts(available, [change]).next;
  assert.equal(changed.dateLessons.length, MAX_ONE_TIME_DAYS);
  assert.equal(changed.dateLessons[0].date, '2026-12-17');
  assert.equal(changed.dateLessons[0].lessons[0].room, '204');
});

test('live copies keep one-time days with known subjects only', () => {
  const { projectLiveSchedule } = load('utils/scheduleValidation.js', {});
  const source = { ...structuredClone(studio), name: 'Design', dateLessons: [
    { date: '2026-12-17', lessons: [null, { subjectId: 'math', timeMode: 'custom', startTime: '12:00', endTime: '13:00' }] },
    { date: '2026-12-18', lessons: [{ subjectId: 'unknown', timeMode: 'custom', startTime: '12:00', endTime: '13:00' }] },
  ] };
  const live = projectLiveSchedule(source, 'live', false);
  assert.equal(live.dateLessons[0].lessons[0], null);
  assert.equal(live.dateLessons[0].lessons[1].subjectId, 'math');
  assert.ok(!live.dateLessons.some(entry => entry.lessons.some(item => item?.subjectId === 'unknown')));
});

test('a bare styling command asks locally, then sends one command and previews the chosen background', async t => {
  let plan;
  const options = {
    confirmed: true, studio, storage: sessionStorage(),
    mocks: { '../../../../components/ClassPicture': {}, '../../../../components/ui/GradientBackground': 'GradientPreview' },
    onAdd: (id, tasks, edits, changes) => { plan = changes; },
    items: [{ operation: 'styleClasses', text: '', mix: { color: 100, gradient: 0, picture: 0, icons: 0 },
      styles: studio.subjects.map(({ name }) => ({ subject: name, icon: 'book', tone: 'blue', picture: null })) }],
  };
  const chat = await renderAssistant(t, false, 'studio', options);
  await act(async () => chat.input().onChangeText('Прикрась мій розклад'));
  await act(async () => chat.button('Send to OpenAI').onPress());
  assert.deepEqual(chat.requests, [undefined]);
  assert.ok(chat.tree.root.findByProps({ children: 'How should I style your schedule?' }));
  for (const label of ['Colors only', 'Gradients only', 'Pictures only', 'Custom reply']) assert.ok(chat.button(label).onPress);
  await act(async () => chat.tree.unmount());
  const reopened = await renderAssistant(t, false, 'studio', options);
  await act(async () => reopened.button('Colors only').onPress());
  assert.deepEqual(reopened.requests[1].messages, ['Прикрась мій розклад\nColors only']);
  assert.deepEqual(reopened.requests[1].subjects, ['Фізика', 'Math']);
  assert.equal(reopened.tree.root.findAllByProps({ children: 'Solid color' }).length, 2);
  assert.equal(plan, undefined);
  await act(async () => reopened.tree.root.findByProps({ accessibilityLabel: 'Math' }).props.onValueChange(false));
  await act(async () => reopened.button('Save').onPress());
  assert.equal(plan.next.subjects[0].typeColor, 'color');
  assert.deepEqual(plan.next.subjects[1], studio.subjects[1]);
});

test('custom styling replies keep the request, and explicit styling skips the question', async t => {
  const { needsStyleChoice } = load('utils/assistantClasses.js', {});
  for (const message of ['УКРАСЬ мій розклад!', 'Прикрась, будь ласка, розклад', 'Style my schedule', 'Make my schedule look better']) {
    assert.equal(needsStyleChoice(message), true, message);
  }
  for (const message of ['Прикрась розклад, тільки іконки', 'Make my schedule blue', 'Add a class', 'Don’t decorate my schedule']) {
    assert.equal(needsStyleChoice(message), false, message);
  }
  const chat = await renderAssistant(t, false, 'studio', { confirmed: true, studio });
  const send = async text => {
    await act(async () => chat.input().onChangeText(text));
    await act(async () => chat.button('Send to OpenAI').onPress());
  };
  await send('Make my schedule look better');
  await act(async () => chat.button('Cancel').onPress());
  assert.deepEqual(chat.requests, [undefined]);
  await send('Прикрась розклад');
  await act(async () => chat.button('Custom reply').onPress());
  await send('Іконки та 70% градієнтів, 30% кольорів');
  assert.deepEqual(chat.requests[1].messages, ['Прикрась розклад\nІконки та 70% градієнтів, 30% кольорів']);
});

test('style percentages count subjects, keep icons independent and preserve unrelated appearance fields', () => {
  const { prepareSubjectDraft, reviewClassDrafts } = load('utils/assistantClasses.js', {});
  const names = ['Бази даних', 'Computer Science', 'Мережі', 'Statistics', 'Physics', 'Music', 'Geometry'];
  const subjects = names.map((name, index) => ({ id: String(index), name, icon: 'star', picture: 'fox',
    color: 'red', typeColor: 'gradient', colorGradient: 'shared' }));
  const schedule = { subjects, gradients: [{ id: 'shared', colors: [{ color: '#123456', position: 0 }] }] };
  const styles = names.map(subject => ({ subject, icon: 'book', tone: 'green', picture: 'vinyl' }));
  const review = (color, gradient, picture, icons) => reviewClassDrafts(schedule, [prepareSubjectDraft({
    operation: 'styleClasses', text: '', styles, mix: { color, gradient, picture, icons },
  }, schedule)]);
  const onlyIcons = review(0, 0, 0, 100);
  assert.deepEqual(onlyIcons.next.subjects.map(item => item.icon), ['data', 'code', 'network', 'graph', 'physics', 'music', 'angle']);
  assert.deepEqual(onlyIcons.next.subjects.map(item => ({ ...item, icon: 'star' })), subjects);
  assert.deepEqual(onlyIcons.next.gradients, schedule.gradients);
  assert.equal(onlyIcons.rows[0].styles[0].preview.picture, 'fox');
  const pictures = review(0, 0, 100, 0).next;
  assert.equal(new Set(pictures.subjects.map(item => item.picture)).size, names.length);
  assert.ok(pictures.subjects.every(item => item.picture && item.picture !== 'vinyl'));
  assert.deepEqual(pictures.subjects.map(item => ({ ...item, picture: 'fox' })), subjects);
  const backgrounds = review(30, 70, 0, 0).next;
  assert.ok(backgrounds.subjects.every(item => item.icon === 'star' && !item.picture));
  assert.equal(backgrounds.subjects.filter(item => item.typeColor === 'color' && !item.colorGradient).length, 2);
  assert.equal(backgrounds.subjects.filter(item => item.typeColor === 'gradient').length, 5);
  assert.equal(backgrounds.gradients.length, 6);
  assert.deepEqual(backgrounds.gradients[0], schedule.gradients[0]);
  const mixed = review(0, 70, 30, 100).next;
  assert.equal(mixed.subjects.filter(item => item.picture).length, 2);
  assert.equal(mixed.gradients.length, 6);
  assert.ok(mixed.subjects.every(item => item.icon !== 'star'));
  const full = { subjects, gradients: Array.from({ length: 100 }, (_, index) => ({ id: 'g' + index })) };
  const draft = prepareSubjectDraft({ operation: 'styleClasses', text: '', styles,
    mix: { color: 0, gradient: 100, picture: 0, icons: 100 } }, full);
  const blocked = reviewClassDrafts(full, [draft]);
  assert.equal(blocked.rows[0].hint, 'style_gradient_limit');
  assert.equal(blocked.next, full);
  const premium = reviewClassDrafts(full, [{ ...draft, mix: { color: 0, gradient: 0, picture: 100, icons: 0 } }],
    { premiumAppearance: true });
  assert.equal(premium.next.subjects[0].picture, 'vinyl');
});

test('style review preserves every eligible picture and rechecks Orbit for saved drafts', () => {
  const { prepareSubjectDraft, reviewClassDrafts } = load('utils/assistantClasses.js', {});
  const { CLASS_PICTURES, getClassPicture } = load('config/classPictures.js', {});
  const { CLASS_PICTURE_HINTS, PREMIUM_PICTURE_HINTS, MAX_SUBJECTS } = require('../functions/src/taskAssistantContract.cjs');
  assert.deepEqual(Object.keys(CLASS_PICTURE_HINTS).sort(), CLASS_PICTURES.map(item => item.id).sort());
  assert.deepEqual(Object.keys(PREMIUM_PICTURE_HINTS).sort(), CLASS_PICTURES.filter(item => item.premium).map(item => item.id).sort());
  for (let i = 0; i < CLASS_PICTURES.length; i += MAX_SUBJECTS) {
    const pictures = CLASS_PICTURES.slice(i, i + MAX_SUBJECTS);
    const schedule = { subjects: pictures.map(({ id }, index) => ({ id, name: 'Class ' + index })) };
    const styles = schedule.subjects.map(({ name, id }) => ({ subject: name, icon: 'book', tone: 'teal', picture: id }));
    const draft = prepareSubjectDraft({ operation: 'styleClasses', text: '', styles,
      mix: { picture: 100, color: 0, gradient: 0, icons: 0 } }, schedule);
    for (const premiumAppearance of [true, false]) {
      const result = reviewClassDrafts(schedule, [draft], { premiumAppearance });
      const saved = result.next.subjects.map(item => item.picture);
      assert.deepEqual(result.rows[0].styles.map(item => item.preview.picture), saved);
      assert.equal(new Set(saved).size, pictures.length);
      pictures.forEach(({ id, premium }, index) => {
        assert.ok(getClassPicture(saved[index], premiumAppearance));
        if (!premium || premiumAppearance) assert.equal(saved[index], id);
      });
    }
  }
});

test('picture fallbacks vary between drafts without taking a later suggestion', () => {
  const { prepareSubjectDraft, reviewClassDrafts } = load('utils/assistantClasses.js', {});
  const schedule = { subjects: [{ id: 'a', name: 'Class A' }, { id: 'b', name: 'Class B' }] };
  const styles = schedule.subjects.map(({ name, id }) => ({ subject: name, icon: 'book', tone: 'teal', picture: id }));
  const review = (styles, id = 'a') => reviewClassDrafts(schedule, [{ ...prepareSubjectDraft({
    operation: 'styleClasses', text: '', styles, mix: { picture: 100, color: 0, gradient: 0, icons: 0 },
  }, schedule), id }]);
  assert.equal(review([{ ...styles[0], icon: 'chemistry', picture: null }]).next.subjects[0].picture, 'labPartners');
  assert.equal(review([{ ...styles[0], icon: 'code', picture: null }]).next.subjects[0].picture, 'tinyRobot');
  const requests = [{ ...styles[0], icon: 'code', picture: null }, { ...styles[1], picture: 'tinyRobot' }];
  const result = review(requests).next;
  assert.equal(result.subjects[1].picture, 'tinyRobot');
  assert.notEqual(result.subjects[0].picture, 'tinyRobot');
  assert.deepEqual(review(requests).next, result);
  assert.notEqual(review(requests, 'b').next.subjects[0].picture, result.subjects[0].picture);
});

test('renaming and styling classes change only the reviewed classes', () => {
  const { prepareSubjectDraft, reviewClassDrafts } = load('utils/assistantClasses.js', {});

  const schedule = structuredClone({ ...studio, id: 'studio' });
  const rename = prepareSubjectDraft({ operation: 'renameClass', target: 'math', text: 'Algebra' }, schedule);
  const renamed = reviewClassDrafts(schedule, [rename]);
  assert.equal(renamed.rows[0].blocked, undefined);
  assert.deepEqual(renamed.next.subjects.map(item => item.name), ['Фізика', 'Algebra']);
  const hint = text => reviewClassDrafts(schedule, [{ ...rename, newName: text }]).rows[0].hint;
  assert.equal(hint('Math'), 'same_name');
  assert.equal(hint('фізика'), 'existing_subject');
  assert.equal(hint(' '), 'class_name');

  const style = prepareSubjectDraft({ operation: 'styleClasses', text: '', styles: [
    { subject: 'Фізика', icon: 'atom', tone: 'blue', picture: 'rocket' },
    { subject: 'Math', icon: 'calculator', tone: 'green', picture: 'rocket' },
    { subject: 'History', icon: 'book', tone: 'amber', picture: null },
  ] }, schedule);
  const styled = reviewClassDrafts(schedule, [style]);
  const [physics, math] = styled.next.subjects;
  assert.equal(physics.picture, 'rocket');
  assert.equal(math.picture, undefined, 'a picture is used once');
  assert.equal(physics.typeColor, 'gradient');
  assert.ok(styled.next.gradients.some(item => item.id === math.colorGradient));
  assert.equal(styled.rows[0].styles[2].subject, undefined);
  const again = reviewClassDrafts(styled.next, [style]).next;
  assert.equal(again.gradients.length, styled.next.gradients.length, 'styling again reuses the class’s own gradients');
  const premium = reviewClassDrafts(schedule, [{ ...style, styles: [{ ...style.styles[0], picture: 'vinyl' }] }]);
  assert.equal(premium.next.subjects[0].picture, undefined);
  assert.equal(reviewClassDrafts(schedule, [{ ...style, styles: [{ ...style.styles[0], picture: 'vinyl' }] }],
    { premiumAppearance: true }).next.subjects[0].picture, 'vinyl');
  const off = reviewClassDrafts(schedule, [{ ...style, styles: style.styles.map(item => ({ ...item, enabled: false })) }]);
  assert.equal(off.rows[0].hint, 'style_none');
  assert.equal(off.next, schedule);
});

test('a request that fits another schedule says where the class is and moves there on request', async t => {
  const items = [{ operation: 'moveClass', text: 'Biology', fromDate: '2026-12-17', date: '2026-12-18', start: null, end: null,
    room: null, previousStart: null, scope: 'once' }];
  const { tree, button } = await renderAssistant(t, true, 'studio', {
    confirmed: true, items, schoolSubjects: [{ id: 'bio', name: 'Biology' }],
  });
  await act(async () => tree.root.findAllByType('Input')[0].props.onChangeText('Move tomorrow’s biology to Friday'));
  await act(async () => button('Send to Firebase').onPress());
  assert.ok(tree.root.findByProps({ children: 'Found in “School”.' }));
  await act(async () => button('Move to “School”').onPress());
  assert.equal(tree.root.findAllByProps({ children: 'Found in “School”.' }).length, 0);
});

test('background delivery restores the verified account and does not need a mounted chat', async t => {
  const storage = sessionStorage();
  const first = await renderAssistant(t, true, 'studio', { storage, isOnline: false, confirmed: true });
  await sendMessage(first, 'Read chapter two tomorrow');
  await sendMessage(first, 'Prepare for the test');
  await act(async () => first.tree.unmount());
  const requests = [];
  const jobs = new Map();
  const register = t.mock.fn();
  const unregister = t.mock.fn();
  const background = load('services/taskAssistantBackground.js', {
    expo: { requireOptionalNativeModule: () => ({}) },
    'react-native': { AppState: { currentState: 'background' } },
    '../config/scheduleRecognition': { taskAssistantEnabled: true },
    'expo-task-manager': { defineTask: (name, fn) => jobs.set(name, fn) },
    'expo-background-task': { registerTaskAsync: register, unregisterTaskAsync: unregister,
      BackgroundTaskResult: { Success: 1, Failed: 2 } },
    '../config/firebase': { auth: { currentUser: authUser, authStateReady: async () => {} } },
    '../utils/storage': {
      getLocalSchedule: async () => ({ schedules: [{ id: 'school' }, { id: 'studio' }], global: {} }),
      getDevicePrefs: async () => ({ language: 'en' }),
    },
    '@react-native-async-storage/async-storage': storage,
    './taskAssistantService': { assistantQuota: load('services/aiQuota.js', {}).createAiQuota(), requestTaskAssistant: async (uid, signal, command) => {
      requests.push({ uid, command });
      return { requestId: command.requestId, quota, tasks: drafts };
    } },
  });
  await background.scheduleAssistantDelivery();
  assert.equal(register.mock.calls[0].arguments[0], 'planit-assistant-delivery');
  const run = jobs.get('planit-assistant-delivery');
  assert.equal(await run({}), 1);
  assert.equal(requests.length, 0, 'forgotten age confirmation prevents delivery');
  assert.equal(storage.current().queue.length, 1);
  const key = 'planit_ai_adult_v1:user';
  await storage.setItem(key, '1');
  assert.equal(await run({}), 1);
  assert.equal(requests.length, 0, 'a legacy age switch cannot authorize background delivery');
  const confirmed = { confirmed: true, at: Date.now() };
  await storage.setItem(key, JSON.stringify([{ confirmed: false, at: Date.now() }, confirmed]));
  assert.equal(await run({}), 1);
  assert.equal(requests.length, 0, 'withdrawal stops background delivery');
  await storage.setItem(key, JSON.stringify([confirmed]));
  await background.scheduleAssistantDelivery();
  assert.equal(await run({}), 1);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].uid, 'user');
  assert.deepEqual(requests[0].command.messages, ['Read chapter two tomorrow', 'Prepare for the test']);
  assert.deepEqual(storage.current().queue, []);
  assert.equal(storage.current().drafts.length, 2);
  assert.equal(unregister.mock.calls.at(-1).arguments[0], 'planit-assistant-delivery');
});

test('a partial result is split without silently dropping the other message or charging a rejected message', async t => {
  const storage = sessionStorage();
  const form = await renderAssistant(t, true, 'studio', { storage, isOnline: false, confirmed: true,
    respond: async command => {
      if (command.messages.length > 1) throw Error('incomplete');
      if (command.messages[0] === 'Something unclear') throw Error('empty');
      return { quota, requestId: command.requestId, tasks: drafts };
    },
  });
  await sendMessage(form, 'Something unclear');
  await sendMessage(form, 'Finish lab');
  await form.online(true);
  assert.deepEqual(form.requests.filter(Boolean).map(command => command.messages), [
    ['Something unclear', 'Finish lab'], ['Something unclear'], ['Finish lab'],
  ]);
  assert.deepEqual(storage.current().queue, []);
  assert.equal(storage.current().turns[0].status, 'empty');
  assert.deepEqual(storage.current().turns.map(turn => turn.messages), [['Something unclear'], ['Finish lab']]);
  assert.ok(form.tree.root.findByProps({ children: 'What should I change? Include the task or class and when it’s due.' }));
  assert.deepEqual(storage.current().prompts, ['Finish lab']);
  assert.equal(form.saved.length, 0);
});

test('local Dev starts new chats in OpenAI mode, keeps an explicit demo choice and sends only on demand', async t => {
  const previous = global.__DEV__;
  global.__DEV__ = true;
  t.after(() => { global.__DEV__ = previous; });
  const options = { storage: sessionStorage(), confirmed: true,
    mocks: { '../config/scheduleRecognition': { recognitionDebug: true } } };
  const chat = await renderAssistant(t, true, 'studio', options);
  assert.equal(chat.button('Chat settings').label, 'OpenAI');
  await act(async () => chat.input().onChangeText('Read chapter two'));
  assert.deepEqual(chat.requests, [undefined]);
  await act(async () => chat.button('Send to OpenAI').onPress());
  assert.equal(chat.requests.at(-1).mode, 'live');
  assert.equal(chat.requests.at(-1).consent, true);
  await act(async () => chat.button('Discard').onPress());
  await act(async () => chat.button('Chat settings').onPress());
  await act(async () => chat.tree.root.findByProps({ accessibilityLabel: 'Use OpenAI for this schedule' }).props.onValueChange(false));
  await act(async () => chat.tree.unmount());
  const reopened = await renderAssistant(t, true, 'studio', options);
  assert.equal(reopened.button('Chat settings').label, 'Demo');
});

test('Dev refreshes both tokens once on verification failure without changing the queued draft', async t => {
  const refreshes = [];
  const user = { ...authUser, getIdToken: async force => { refreshes.push(force); return force ? 'fresh' : 'cached'; } };
  let token = 0;
  const { requestTaskAssistant } = load('services/taskAssistantService.js', {
    'react-native': { Platform: { OS: 'web' } },
    '../config/firebase': { auth: { currentUser: user }, app: { options: { projectId: 'planitflow-dev' } } },
    '../config/scheduleRecognition': { taskAssistantEnabled: true, recognitionDevProject: true },
    './recognitionAppCheck': { getRecognitionToken: async () => 'token-' + ++token },
  });
  const calls = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    calls.push(options);
    return calls.length === 2 ? { ok: true, json: async () => ({ quota, tasks: drafts }) }
      : { ok: false, status: 403, json: async () => ({ error: 'verification' }) };
  });
  const send = () => requestTaskAssistant('user', new AbortController().signal, {
    messages: ['Read chapter two'], adult: true, consent: true, mode: 'live',
  });
  assert.deepEqual((await send()).quota, quota);
  assert.deepEqual(refreshes, [false, true]);
  assert.equal(calls[0].body, calls[1].body);
  assert.equal(calls[1].headers.Authorization, 'Bearer fresh');
  assert.equal(calls[1].headers['X-Firebase-AppCheck'], 'token-2');
  await assert.rejects(send(), /verification/);
  assert.equal(calls.length, 4);
});

test('a failed local App Check is distinguishable from a rejected Firebase account', async t => {
  const fetch = t.mock.method(global, 'fetch', () => assert.fail('no request without App Check'));
  for (const recognitionDebug of [true, false]) {
    const { requestTaskAssistant } = load('services/taskAssistantService.js', {
      'react-native': { Platform: { OS: 'web' } },
      '../config/firebase': { auth: { currentUser: authUser }, app: { options: { projectId: 'planitflow-dev' } } },
      '../config/scheduleRecognition': { taskAssistantEnabled: true, recognitionDebug },
      './recognitionAppCheck': { getRecognitionToken: async () => { throw new Error('failed'); } },
    });
    await assert.rejects(requestTaskAssistant('user', new AbortController().signal),
      { message: recognitionDebug ? 'dev_app_check' : 'app_check' });
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('on a followed schedule a follower changes their own tasks and checks the owner’s only for themselves', () => {
  const ownerTask = { id: 'owner', text: 'Owner task', completed: true, completedAt: 5, updatedAt: 1 };
  const live = {
    id: 'live', liveCode: 'LIVE' + 'E'.repeat(28), sourceVersion: 1, version: 1,
    tasks: [{ id: 'mine', text: 'My task', completed: false, updatedAt: 1 }],
    liveCache: { id: 'live', name: 'Group', sourceVersion: 1, schedule: [], subjects: [], tasks: [ownerTask] },
  };
  let data = { global: {}, schedules: [live] };
  const actions = load('hooks/useTaskActions.js', {
    react: { useCallback: callback => callback },
    '../context/ScheduleProvider': { useScheduleActions: () => ({ setData: update => { data = update(data); } }) },
    '../services/attachmentService': { normalizeAttachmentDraftList: () => [], deleteLocalAttachmentCaches: async () => {} },
  }).default();
  const { getLiveScheduleView } = load('utils/liveScheduleData.js', {});
  const shown = () => getLiveScheduleView(data.schedules[0]).tasks[0];
  assert.equal(shown().completed, false, 'the owner’s own check mark is not the follower’s');
  actions.deleteTask('live', shown());
  assert.equal(data.schedules[0], live, 'the owner’s tasks cannot be deleted');
  actions.toggleCompleted({ scheduleId: 'live', task: shown() });
  assert.deepEqual(data.schedules[0].completedOwnerTasks.map(entry => entry.id), ['owner']);
  assert.equal(shown().completed, true);
  assert.equal(data.schedules[0].liveCache, live.liveCache, 'the owner’s task itself is unchanged');
  actions.toggleCompleted({ scheduleId: 'live', task: shown() });
  assert.deepEqual(data.schedules[0].completedOwnerTasks, []);
  assert.equal(shown().completed, false);
  data = { ...data, schedules: [live] };

  actions.toggleCompleted({ scheduleId: 'live', task: live.tasks[0] });
  const [toggled] = data.schedules[0].tasks;
  assert.equal(toggled.completed, true);
  assert.equal(data.schedules[0].liveCache, live.liveCache);
  assert.deepEqual(Object.keys(data.schedules[0]).sort(), Object.keys(live).sort(), 'the owner’s timetable is not copied into the subscription');

  assert.equal(actions.saveTask({ scheduleId: 'live', task: { id: 'new', text: 'Another', fromLiveOwner: true }, links: [] }), true);
  assert.equal('fromLiveOwner' in data.schedules[0].tasks.at(-1), false);
  assert.deepEqual(data.schedules[0].liveCache.tasks, [ownerTask]);
});

test('leaving the chat keeps it mounted with its quota and stops a running dictation', async t => {
  const cancel = t.mock.fn();
  const dictate = t.mock.fn(() => new Promise(() => {}));
  const onVoiceHandled = t.mock.fn();
  const chat = await renderAssistant(t, false, 'studio', { confirmed: true, os: 'ios', voiceRequest: 1, onVoiceHandled,
    mocks: { expo: { requireOptionalNativeModule: () => ({ dictate, cancel }) } } });
  const field = chat.tree.root.findByType('AssistantMark');
  assert.equal(dictate.mock.callCount(), 1);
  assert.deepEqual(chat.requests, [undefined]);
  await chat.focus(false);
  assert.equal(cancel.mock.callCount(), 1, 'the microphone stops when another screen is shown');
  assert.equal(chat.tree.root.findByType('AssistantMark'), field, 'the conversation is not rebuilt');
  await chat.focus(true);
  assert.equal(chat.tree.root.findByType('AssistantMark'), field);
  assert.deepEqual(chat.requests, [undefined], 'returning does not ask for the quota again');
  assert.equal(dictate.mock.callCount(), 1);
});

test('changing only an icon keeps the pattern and changing the background replaces it', () => {
  const { prepareSubjectDraft, reviewClassDrafts } = load('utils/assistantClasses.js', {});
  const { DEFAULT_PATTERN: pattern } = require('../src/config/classPatterns.js');
  const schedule = { subjects: [{ id: 'math', name: 'Math', icon: 'star', color: 'blue', pattern }] };
  const review = color => reviewClassDrafts(schedule, [prepareSubjectDraft({
    operation: 'styleClasses', text: '', mix: { color, gradient: 0, picture: 0, icons: 100 },
    styles: [{ subject: 'Math', icon: 'calculator', tone: 'blue', picture: null }],
  }, schedule)]);
  const icons = review(0);
  assert.deepEqual(icons.rows[0].styles[0].preview.pattern, pattern);
  assert.deepEqual(icons.next.subjects[0].pattern, pattern);
  assert.equal(review(100).next.subjects[0].pattern, undefined);
});

test('pattern questions stay local, preserve the original command and show the pattern before saving', async t => {
  const { needsStyleChoice } = load('utils/assistantClasses.js', {});
  for (const text of ['Прикрась заняття візерунками', 'Apply patterns to physics', 'Оформи заняття', 'Прикрась розклад узорами']) {
    assert.equal(needsStyleChoice(text), true, text);
  }
  for (const text of ['Зроби візерункові прикраси для фізики в квадратному стилі, помаранчеві кольори',
    'Style math with orange square patterns', 'Add a homework task about patterns', 'Не прикрашай заняття візерунками',
    'Add a class on design patterns', 'Додай заняття з проєктування візерунків']) {
    assert.equal(needsStyleChoice(text), false, text);
  }
  const pattern = { kind: 'checks', palette: 'orange', rotation: 0, zoom: 165, x: 4, y: 0 };
  let plan;
  const options = {
    confirmed: true, studio, storage: sessionStorage(),
    mocks: { '../../../../components/ClassPicture': { ClassPictureBackground: 'Pattern' },
      '../../../../components/CardPattern': { __esModule: true, default: 'SavedPattern' },
      '../../../../components/ui/GradientBackground': 'GradientPreview' },
    onAdd: (id, tasks, edits, changes) => { plan = changes; },
    items: [{ operation: 'styleClasses', text: '', mix: { color: 0, gradient: 0, picture: 0, icons: 0, pattern: 100 },
      styles: [{ subject: 'Фізика', icon: 'physics', tone: 'indigo', picture: null, pattern }] }],
  };
  const chat = await renderAssistant(t, false, 'studio', options);
  await act(async () => chat.input().onChangeText('Прикрась мій розклад'));
  await act(async () => chat.button('Send to OpenAI').onPress());
  await act(async () => chat.button('Patterns only').onPress());
  assert.ok(chat.button('Match each subject').onPress);
  assert.deepEqual(chat.requests, [undefined]);
  await act(async () => chat.tree.unmount());
  const reopened = await renderAssistant(t, false, 'studio', options);
  assert.ok(reopened.button('Match each subject').onPress);
  await act(async () => reopened.input().onChangeText('Помаранчеві квадрати лише для фізики'));
  await act(async () => reopened.button('Send to OpenAI').onPress());
  assert.deepEqual(reopened.requests[1].messages, ['Прикрась мій розклад\nPatterns only\nПомаранчеві квадрати лише для фізики']);
  assert.equal(reopened.requests.length, 2);
  const preview = reopened.tree.root.findByType('Pattern').props.picture.pattern;
  assert.equal(preview.kind, 'checks');
  assert.equal(preview.zoom, 165);
  assert.equal(plan, undefined);
  await act(async () => reopened.tree.unmount());
  const resumed = await renderAssistant(t, false, 'studio', options);
  assert.deepEqual(resumed.tree.root.findByType('Pattern').props.picture.pattern, preview);
  await act(async () => resumed.button('Save').onPress());
  assert.deepEqual(plan.next.subjects[0].pattern, preview);
  await act(async () => resumed.button('View changes').onPress());
  assert.deepEqual(resumed.tree.root.findByType('SavedPattern').props.pattern, preview);
  assert.deepEqual(plan.next.subjects[1], studio.subjects[1]);
});

test('patterns fit the course, preserve explicit layout, handle mixed percentages and stay stable across reviews', () => {
  const { prepareSubjectDraft, reviewClassDrafts } = load('utils/assistantClasses.js', {});
  const { PATTERN_KINDS, cleanPattern } = require('../src/config/classPatterns.js');
  const { patternOptions } = require('../functions/src/classPatternContract.cjs');
  const { assistantPattern } = load('utils/assistantPatterns.js', {});
  assert.deepEqual([...patternOptions.kind].sort(), [...PATTERN_KINDS].sort());
  for (const [i, kind] of PATTERN_KINDS.entries()) {
    const palette = patternOptions.palette[i % patternOptions.palette.length];
    const value = assistantPattern({ subject: 'Art', pattern: { kind, palette } }, 'art');
    assert.deepEqual(cleanPattern(value), value);
  }
  const named = { Фізика: 'rings', Chemistry: 'honeycomb', Біологія: 'sprigs', Geometry: 'diamonds',
    Music: 'waves', Астрономія: 'stars', History: 'arches', Programming: 'steps' };
  const subjects = Object.keys(named).map((name, index) => ({ name, id: String(index), icon: 'star', picture: 'fox', color: 'red' }));
  const styles = subjects.map(({ name }) => ({ subject: name, icon: 'book', tone: 'blue', picture: null }));
  const schedule = { subjects, gradients: [] };
  const review = (styles, pattern = 100) => reviewClassDrafts(schedule, [prepareSubjectDraft({
    operation: 'styleClasses', text: '', mix: { pattern, color: 0, gradient: 0, picture: 100 - pattern, icons: 0 }, styles,
  }, schedule)]);
  const result = review(styles);
  assert.deepEqual(result.next.subjects.map(item => item.pattern.kind), Object.values(named));
  assert.deepEqual(result.next, review(styles).next);
  assert.ok(result.next.subjects.every(item => item.icon === 'star' && !item.picture));
  assert.deepEqual(result.next.gradients, []);
  const custom = { kind: 'checks', palette: 'orange', zoom: 210, rotation: 0, x: -20, y: 0, fill: 'solid' };
  const orange = review(styles.map(style => ({ ...style, pattern: custom })), 50).next.subjects;
  assert.equal(orange.filter(item => item.picture).length, 4);
  for (const item of orange.slice(0, 4)) {
    assert.deepEqual(item.pattern, { kind: 'checks', zoom: 210, rotation: 0, x: -20, y: 0,
      base: { colors: ['#ffedcc'], angle: 0 }, ink: { colors: ['#ff862f'], angle: 0 } });
  }
  const chosen = review(styles.slice(0, 2).map(style => ({ ...style, pattern: { kind: 'checks', palette: 'orange' } })));
  assert.notEqual(chosen.next.subjects[0].pattern.zoom, chosen.next.subjects[1].pattern.zoom);
  assert.deepEqual(chosen.next.subjects.slice(2), subjects.slice(2));
  assert.equal(subjects[0].picture, 'fox');
});

test('pattern requests negotiate support and reject unknown shapes, unsafe values and invalid percentages', async t => {
  const { requestTaskAssistant } = load('services/taskAssistantService.js', {
    '../config/firebase': { auth: { currentUser: authUser }, app: { options: { projectId: 'planit-hub' } } },
    '../config/scheduleRecognition': { taskAssistantEnabled: true },
    './accountAccessService': { getAccountRequestHeaders: async () => ({}) },
  });
  const pattern = { kind: 'checks', palette: 'orange', accent: null, mode: 'light', fill: 'gradient', x: -24, y: 0, zoom: 176, rotation: 18 };
  const mix = { pattern: 100, color: 0, gradient: 0, picture: 0, icons: 0 };
  const style = { subject: 'Math', icon: 'math', tone: 'amber', picture: null };
  let item = { operation: 'styleClasses', mix, styles: [{ ...style, pattern }] };
  const calls = [];
  let legacy = false;
  t.mock.method(global, 'fetch', async (_, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    if (legacy && body.patterns) return { ok: false, status: 400, json: async () => ({ error: 'invalid' }) };
    return { ok: true, json: async () => ({ quota, tasks: [item] }) };
  });
  const send = () => requestTaskAssistant('user', new AbortController().signal, {
    messages: ['Зроби візерунки для Math у квадратному стилі, помаранчеві кольори'], subjects: ['Math'],
    appLanguage: 'uk', adult: true, consent: true,
  });
  assert.deepEqual((await send()).tasks[0].styles[0].pattern, pattern);
  assert.equal(calls[0].patterns, true);
  for (const bad of [{ kind: '__proto__' }, { palette: 'url(#foo)' }, { zoom: 0 }, { x: 500 }, { y: 0.3 },
    { rotation: 360 }, { svg: '<script>' }]) {
    item = { ...item, styles: [{ ...style, pattern: bad }] };
    await assert.rejects(send(), /unavailable/);
  }
  item = { ...item, styles: [style], mix: { ...mix, color: 1 } };
  await assert.rejects(send(), /unavailable/);
  legacy = true;
  item = { ...item, mix: { color: 100, gradient: 0, picture: 0, icons: 0 } };
  const old = await send();
  assert.equal(calls.at(-1).patterns, undefined);
  assert.equal(calls.at(-1).pictureCatalog, 3);
  assert.deepEqual(old.tasks[0].styles[0].pattern, { kind: 'checks', palette: 'orange' });
  assert.deepEqual(old.tasks[0].mix, mix);
});

test('the pattern demo uses only named subjects locally and preserves their choices across schedules', async t => {
  const { requestTaskAssistant } = load('services/taskAssistantService.js', {
    '../config/firebase': { auth: { currentUser: authUser }, app: { options: { projectId: 'planitflow-dev' } } },
    '../config/scheduleRecognition': { taskAssistantEnabled: true },
    './accountAccessService': { premiumSandboxEnabled: true, getAccountRequestHeaders: async () => ({}) },
  });
  const message = 'Зроби візерунки для алгебри та фізики в квадратному стилі, помаранчеві кольори';
  t.mock.method(global, 'fetch', async (_, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.subjects, undefined);
    assert.equal(body.patterns, undefined);
    assert.equal(body.mode, 'demo');
    return { ok: true, json: async () => ({ quota, tasks: [{ text: message, date: body.today }] }) };
  });
  const subjects = ['Алгебра', 'Фізика', 'Біологія'];
  const { tasks } = await requestTaskAssistant('user', new AbortController().signal, {
    messages: [message], subjects, appLanguage: 'uk', adult: true, consent: true, mode: 'demo',
  });
  assert.equal(tasks[0].mix.pattern, 100);
  assert.deepEqual(tasks[0].styles.map(s => s.subject), ['Алгебра', 'Фізика']);
  const { moveAssistantDraft } = load('services/taskAssistantQueue.js', { './taskAssistantService': {} });
  const moved = moveAssistantDraft({ ...tasks[0], id: 'draft' }, {
    id: 'next', subjects: subjects.map((name, i) => ({ id: String(i), name })),
  }, [], 'uk');
  assert.equal(moved.scheduleId, 'next');
  assert.deepEqual(moved.styles[0].pattern, { kind: 'checks', palette: 'orange' });
});

test('a red-black request repairs an old pattern preview on reopen without another paid command', async t => {
  const names = ['Бази даних', 'Теорія ігор та прийняття рішень (Дослідження операцій)', 'Операційні системи',
    "Архітектура комп'ютера та комп'ютерних мереж", 'Технологія інтернет речей', 'Іноземна мова (за професійним спрямуванням)'];
  const icons = ['data', 'puzzle', 'terminal', 'network', 'network', 'lang'];
  const patterns = [{ palette: 'teal', zoom: 180, x: 2 }, {}, { kind: 'steps' }, { kind: 'steps' }, {}, {}];
  const subjects = names.map((name, i) => ({ id: String(i), name, icon: icons[i], color: 'blue' }));
  let plan;
  const options = {
    confirmed: true, storage: sessionStorage(), studio: { ...studio, subjects },
    mocks: { '../../../../components/ClassPicture': { ClassPictureBackground: 'Pattern' },
      '../../../../components/ui/GradientBackground': 'GradientPreview' },
    onAdd: (id, tasks, edits, changes) => { plan = changes; },
    items: [{ operation: 'styleClasses', text: '', mix: { color: 0, gradient: 0, picture: 0, pattern: 100, icons: 0 },
      styles: subjects.map(({ name, icon }, i) => ({
        subject: name, icon, tone: 'blue', picture: null, pattern: patterns[i],
      })) }],
  };
  const chat = await renderAssistant(t, false, 'studio', options);
  const message = 'Оформи розклад в візерунках червоно чорні кольори';
  await act(async () => chat.input().onChangeText(message));
  await act(async () => chat.button('Send to OpenAI').onPress());
  assert.deepEqual(chat.requests[1].messages, [message]);
  await act(async () => chat.tree.unmount());
  const reopened = await renderAssistant(t, false, 'studio', options);
  assert.deepEqual(reopened.requests.filter(Boolean), []);
  const previews = reopened.tree.root.findAllByType('Pattern').map(node => node.props.picture.pattern);
  assert.equal(previews.length, 6);
  assert.deepEqual(previews.map(p => p.kind), ['weave', 'tiles', 'steps', 'diamonds', 'honeycomb', 'squiggles']);
  assert.equal(previews[0].zoom, 180);
  assert.equal(previews[0].x, 2);
  for (const pattern of previews) {
    assert.deepEqual(pattern.base.colors, ['#090909', '#202020']);
    assert.deepEqual(pattern.ink.colors, ['#be1421', '#db222b']);
  }
  assert.equal(plan, undefined);
  await act(async () => reopened.button('Save').onPress());
  assert.deepEqual(plan.next.subjects.map(item => item.pattern), previews);
  assert.deepEqual(plan.next.subjects.map(item => item.icon), icons);
});

test('repeated course profiles vary across the schedule and respect a shared shape and colour', () => {
  const { prepareSubjectDraft, reviewClassDrafts } = load('utils/assistantClasses.js', {});
  const { MAX_SUBJECTS } = require('../functions/src/taskAssistantContract.cjs');
  const { cleanPattern, patternKey } = require('../src/config/classPatterns.js');
  const subjects = Array.from({ length: MAX_SUBJECTS }, (_, i) => ({ id: String(i), name: 'Programming ' + i }));
  const schedule = { subjects };
  const draft = prepareSubjectDraft({
    operation: 'styleClasses', mix: { pattern: 100, color: 0, gradient: 0, picture: 0, icons: 0 },
    styles: subjects.map(({ name }) => ({ subject: name, icon: 'code', pattern: {} })),
  }, schedule);
  const run = (patternPrompt, styles = draft.styles, current = schedule) =>
    reviewClassDrafts(current, [{ ...draft, styles }], { patternPrompt });
  const patterns = result => result.next.subjects.map(s => s.pattern);
  const auto = patterns(run('Оформи розклад візерунками на свій смак'));
  assert.equal(new Set(auto.slice(0, 6).map(p => p.kind)).size, 6);
  assert.equal(new Set(auto.map(patternKey)).size, subjects.length);
  const prompt = 'Прикрась розклад візерунками в квадратному стилі, помаранчеві кольори';
  const styles = draft.styles.map(style => ({ ...style, pattern: { kind: 'checks', palette: 'orange', fill: 'solid' } }));
  const result = run(prompt, styles);
  const squares = patterns(result);
  const ignored = styles.map(style => ({ ...style, pattern: { kind: 'steps', palette: 'blue', fill: 'solid' } }));
  assert.deepEqual(patterns(run(prompt, ignored)), squares);
  for (const p of squares) {
    assert.equal(p.kind, 'checks');
    assert.equal(p.rotation, 0);
    assert.deepEqual(p.base.colors, ['#ffedcc']);
    assert.deepEqual(cleanPattern(p), p);
  }
  assert.notDeepEqual(squares[0].ink.colors, squares[1].ink.colors);
  assert.notEqual(squares[0].zoom, squares[1].zoom);
  assert.notEqual(squares[0].x, squares[1].x);
  assert.notEqual(squares[0].y, squares[1].y);
  assert.equal(new Set(squares.map(patternKey)).size, subjects.length);
  const toggled = run(prompt, [{ ...styles[0], enabled: false }, ...styles.slice(1)]);
  assert.equal(toggled.next.subjects[0].pattern, undefined);
  assert.deepEqual(toggled.rows[0].styles.map(row => row.preview.pattern), squares);
  assert.deepEqual(patterns(toggled).slice(1), squares.slice(1));
  const previous = { subjects: [{ ...subjects[0], pattern: auto[0] }, subjects[1]] };
  const subset = patterns(run('Style Programming 1 with patterns', [draft.styles[1]], previous));
  assert.deepEqual(subset[0], auto[0]);
  assert.notEqual(subset[0].kind, subset[1].kind);
});

test('zero during the last delivery keeps Orbi thinking and the reply reviewable until saved', async t => {
  const storage = sessionStorage();
  const reply = Promise.withResolvers();
  const refresh = Promise.withResolvers();
  const zero = { used: 3, limit: 3, resetAt: Date.now() + 3_600_000 };
  let checks = 0;
  const chat = await renderAssistant(t, true, 'studio', { confirmed: true, storage,
    loadQuota: () => checks++ ? refresh.promise : { quota: { ...zero, used: 2 }, sandbox: true },
    respond: async ({ requestId }, signal) => {
      await reply.promise;
      assert.equal(signal.aborted, false);
      return { requestId, quota: zero, tasks: drafts.slice(0, 1) };
    },
  });
  const notices = () => chat.tree.root.findAllByProps({ children: 'Response limit reached' }).length;
  assert.ok(chat.tree.root.findByProps({ children: 'Responses left · 1 of 3' }));
  await act(async () => chat.button('Chat settings').onPress());
  await act(async () => chat.button('Refresh AI usage').onPress());
  await act(async () => chat.button('Chat settings').onPress());
  await sendMessage(chat, 'Read');
  await act(async () => refresh.resolve({ quota: zero, sandbox: true }));
  assert.ok(chat.tree.root.findByProps({ children: 'Responses left · 0 of 3' }));
  assert.equal(chat.tree.root.findByType('AssistantMark').props.state, 'thinking');
  assert.equal(notices(), 0);
  await act(async () => reply.resolve());
  assert.equal(chat.input().value, drafts[0].text);
  assert.equal(storage.current().queue.length, 0);
  assert.equal(storage.current().turns[0].reply.length, 1);
  assert.equal(notices(), 0);
  await act(async () => chat.button('Add 1 task').onPress());
  assert.equal(notices(), 1);
  assert.equal(chat.saved.length, 1);
  assert.equal(chat.requests.filter(Boolean).length, 1);
});

test('shared palettes cover every requested color, respect layer order and keep the saved gradients editable', () => {
  const { prepareSubjectDraft, reviewClassDrafts } = load('utils/assistantClasses.js', {});
  const { cleanPattern, patternContrast, MAX_PATTERN_STOPS } = require('../src/config/classPatterns.js');
  const { patternOptions } = require('../functions/src/classPatternContract.cjs');
  const subjects = ['Physics', 'Game theory', 'Programming', 'Music', 'Geometry', 'Biology']
    .map((name, i) => ({ id: String(i), name }));
  const run = (patternPrompt, count = subjects.length) => {
    const schedule = { subjects: subjects.slice(0, count) };
    const draft = prepareSubjectDraft({
      operation: 'styleClasses', mix: { color: 0, gradient: 100, picture: 0, pattern: 0, icons: 0 },
      styles: schedule.subjects.map(({ name }) => ({ subject: name, icon: 'book', tone: 'blue', pattern: null })),
    }, schedule);
    const result = reviewClassDrafts(schedule, [draft], { patternPrompt });
    const patterns = result.next.subjects.map(subject => subject.pattern);
    assert.deepEqual(result.rows[0].styles.map(style => style.preview.pattern), patterns);
    for (const pattern of patterns) {
      assert.ok(pattern);
      assert.deepEqual(cleanPattern(pattern), pattern);
      for (const fill of [pattern.base, pattern.ink]) {
        assert.ok(fill.colors.length >= 2 && fill.colors.length <= MAX_PATTERN_STOPS);
        assert.notEqual(fill.colors[0], fill.colors[1]);
      }
      assert.notEqual(pattern.base.angle, pattern.ink.angle);
      assert.ok(patternContrast(pattern).shade <= 0.6);
    }
    return patterns;
  };
  const names = ['червоний', 'синій', 'зелений', 'помаранчевий', 'чорний'];
  const expected = [['#b82836', '#ff8570', '#ffb5a5'], ['#2d57b3', '#7aafff', '#adceff'],
    ['#167643', '#64be78', '#a3db9e'], ['#c3490c', '#ff862f', '#ffba7e'], ['#090909']];
  for (const n of [3, 4, 5]) {
    const command = 'Оформи розклад візерунками, градієнти на обох шарах. Кольори ' + names.slice(0, n).join(', ');
    for (const count of [1, 2, 6]) {
      const values = run(command, count);
      assert.deepEqual(run(command, count), values);
      const stops = values.flatMap(p => [...p.base.colors, ...p.ink.colors]);
      for (const pair of expected.slice(0, n)) assert.ok(pair.some(hex => stops.includes(hex)), pair.join('/'));
    }
  }
  const layers = run('Оформи розклад візерунками. Тло від синього до фіолетового, візерунок від жовтого до помаранчевого.');
  for (const pattern of layers) {
    assert.deepEqual(pattern.base.colors, ['#adceff', '#dcbbff']);
    assert.deepEqual(pattern.ink.colors, ['#edaf32', '#ff862f']);
  }
  const [all] = run('Style classes with patterns in ' + patternOptions.palette.join(', '), 1);
  assert.equal(new Set([...all.base.colors, ...all.ink.colors]).size, patternOptions.palette.length);
  assert.equal(cleanPattern({ ...all, base: { colors: Array(MAX_PATTERN_STOPS + 1).fill('#112233'), angle: 0 } }), undefined);
});
