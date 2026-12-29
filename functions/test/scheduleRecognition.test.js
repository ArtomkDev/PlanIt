import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import sharp from 'sharp';
import { recognitionUsage, RESERVE_MICROS, DEFAULT_DAILY_MICROS } from '../src/scheduleRecognition/usage.js';
import { buildPdfGrid, verifyPdfGrid } from '../src/scheduleRecognition/pdfGrid.js';
import { MAX_BYTES, validateEnvelope, reserveRecognition, getRecognitionQuota, RecognitionError } from '../src/scheduleRecognition/limits.js';
import { prepareDocuments, printedClassCount, processUpload } from '../src/scheduleRecognition/documents.js';
import { checkedResult, extractSchedule } from '../src/scheduleRecognition/extract.js';
import { handleRecognition } from '../src/scheduleRecognition/handler.js';
import { attachPdfLinks } from '../src/scheduleRecognition/pdfLinks.js';

const body = () => ({
  action: 'recognize', consent: 'openai-v1', adult: true, files: ['YWJj'],
  installation: randomUUID(), requestId: randomUUID(),
});
const schedule = {
  status: 'partial', dated: false, name: '10-А', repeat: 1, firstMonday: null, slots: [],
  lessons: [{ day: 1, subject: 'Математика', group: null, weeks: [1], teacher: null, icon: 'math', tone: 'red', link: null,
    room: '110', building: null, type: null, slot: 1, start: null, end: null, uncertain: false }],
};

test('only consented, bounded batches are admitted and there is no free-form instruction field', () => {
  validateEnvelope({ ...body(), files: Array(5).fill('YWJj') });
  for (const invalid of [{ files: [] }, { files: Array(6).fill('YWJj') }, { files: ['?'] },
    { files: [Buffer.alloc(MAX_BYTES + 1).toString('base64')] }, { prompt: 'do something else' },
    { adult: false }, { consent: true }, { installation: [] }, { action: 'report' }]) {
    assert.throws(() => validateEnvelope({ ...body(), ...invalid }));
  }
});

function compact({ lessons, ...fields }) {
  const subjects = lessons.map(({ subject: name, icon, tone }) => ({ name, icon, tone }));
  return { ...fields, teachers: [], subjects,
    lessons: lessons.map(({ subject, teacher, icon, tone, slot, start, end, type, ...row }, index) => ({
      ...row, date: null, subjectId: index + 1, teacherId: null, periods: [{ slot, start, end, type }],
    })) };
}

function quotaStore() {
  const data = new Map([['settings', { enabled: true }]]);
  const reads = [];
  const db = {
    doc: id => ({ id }),
    collection: () => ({ doc: id => ({ id }) }),
    runTransaction: (callback, options) => callback({
      getAll: async (...refs) => {
        reads.push({ readOnly: options?.readOnly, count: refs.length });
        return refs.map(doc => ({ data: () => data.get(doc.id) }));
      },
      set: (doc, record) => data.set(doc.id, record),
      update: (doc, patch) => data.set(doc.id, { ...data.get(doc.id), ...patch }),
    }),
  };
  return { data, db, reads };
}

test('pausing cloud recognition blocks new reservations but keeps reporting and prior usage intact', async () => {
  const { data, db } = quotaStore();
  const input = { salt: 'test', ip: '192.0.2.1', body: body(), token: randomUUID() };
  await (await reserveRecognition(db, input)).release(true);
  const budget = structuredClone(data.get('budget'));
  data.get('settings').paused = true;
  await assert.rejects(getRecognitionQuota(db, input), /paused/);
  await assert.rejects(reserveRecognition(db, { ...input, token: randomUUID(), body: body() }), /paused/);
  assert.equal(await reserveRecognition(db, { ...input, body: { ...input.body, action: 'report' } }), null);
  assert.equal(data.get('budget').count, budget.count);
  data.get('settings').paused = false;
  assert.equal((await getRecognitionQuota(db, input)).used, 1);
  data.get('settings').enabled = false;
  await assert.rejects(reserveRecognition(db, { ...input, body: { ...input.body, action: 'report' } }), /unavailable/);
});

test('quota reads are private, read-only and use the same windows as reservations', async () => {
  const { data, db, reads } = quotaStore();
  const input = { body: body(), salt: 'test', ip: '192.0.2.1', token: randomUUID() };
  const request = { action: 'quota', installation: input.body.installation };
  validateEnvelope(request);
  for (const fields of [{ uid: 'other' }, { files: [] }, { unlimited: true }, { installation: null }]) {
    assert.throws(() => validateEnvelope({ ...request, ...fields }));
  }
  const read = (uid, now = 100) => getRecognitionQuota(db, { ...input, body: request, uid }, now);
  assert.deepEqual(await read(), { used: 0, limit: 3, resetAt: null });
  assert.deepEqual(await read('owner'), { used: 0, limit: 10, resetAt: null });
  assert.deepEqual(reads, [{ readOnly: true, count: 3 }, { readOnly: true, count: 5 }]);
  assert.equal(data.size, 1);
  const { release, quota } = await reserveRecognition(db, input, 100);
  assert.deepEqual(quota, { used: 1, limit: 3, resetAt: 86400100 });
  await release(false);
  assert.deepEqual(await read(), quota);
  assert.deepEqual((await read('owner')).device, { used: 1, limit: 10, resetAt: 86400100 });
  assert.deepEqual(await read(undefined, quota.resetAt), { used: 0, limit: 3, resetAt: null });
  data.get('settings').enabled = false;
  await assert.rejects(read(), /unavailable/);
});

test('malformed account usage cannot restore recognition attempts on a different device', async () => {
  const { data, db } = quotaStore();
  const input = { uid: 'member', body: body(), ip: 'local', salt: 'key', token: randomUUID() };
  const first = await reserveRecognition(db, input, 100);
  await first.release(true);
  const account = [...data.values()].find(record => record.unlimitedCount === 0);
  account.count = -1;
  await assert.rejects(getRecognitionQuota(db, input, 101), /unavailable/);
  const next = { ...input, body: body(), token: randomUUID() };
  await assert.rejects(reserveRecognition(db, next, 101), /unavailable/);
  assert.equal(data.get('budget').count, 1);
});

test('service failure refunds one account and device attempt exactly once, preserving the shared budget', async () => {
  const { db, data } = quotaStore();
  const input = { body: body(), uid: 'student', ip: 'local', token: 'token', salt: 'salt' };
  const first = await reserveRecognition(db, input, 100);
  const refunded = await first.release(false, null, true);
  assert.deepEqual(refunded, { used: 0, limit: 10, resetAt: null });
  assert.deepEqual(await getRecognitionQuota(db, input, 101), refunded);
  const second = await reserveRecognition(db, { ...input, token: 'two', body: { ...input.body, requestId: randomUUID() } }, 102);
  await first.release(false, null, true);
  assert.deepEqual(await getRecognitionQuota(db, input, 103), second.quota);
  assert.equal(data.get('budget').count, 2);
  await second.release(true);
});

test('only server-granted unlimited access bypasses daily personal and device caps, preserving locks and project cost limits', async () => {
  const { data, db } = quotaStore();
  const input = { uid: 'member', body: body(), salt: 'key', ip: '192.0.2.2' };
  const access = { unlimitedRecognition: 'true' };
  data.set('_internalAccounts/member', { entitlements: access });
  const send = () => reserveRecognition(db, { ...input, token: randomUUID(),
    body: { ...input.body, requestId: randomUUID() } }, 100);
  for (let i = 0; i < 10; i++) await (await send()).release(true, { estimatedMicros: 0 });
  await assert.rejects(send(), error => error.status === 429 && error.quota.used === 10);
  access.unlimitedRecognition = true;
  const { quota, release } = await send();
  assert.deepEqual(quota, { used: 11, limit: null, resetAt: 86400100 });
  assert.deepEqual(await getRecognitionQuota(db, input, 100), quota);
  await assert.rejects(send(), /limit/);
  await release(true, { estimatedMicros: 0 });
  data.get('settings').dailyLimitMicros = 0;
  await assert.rejects(send(), /limit/);
  data.get('settings').dailyLimitMicros = DEFAULT_DAILY_MICROS;
  access.unlimitedRecognition = false;
  await assert.rejects(send(), error => error.quota.limit === 10 && error.quota.used === 10);
  assert.equal(data.get('budget').count, 11);
});

test('the HTTP handler returns usage on failed processing and quota requests never process files', async () => {
  const { db } = quotaStore();
  const upload = body();
  const status = { action: 'quota', installation: upload.installation };
  let processed = 0;
  const invoke = async (payload, verified = true) => {
    const response = { status(code) { this.code = code; return this; }, json(data) { this.data = data; } };
    await handleRecognition({ body: payload, get: () => randomUUID() }, response, {
      salt: 'salt', apiKey: 'key', verifyApp: async () => ({ alreadyConsumed: false }),
      verifyIdentity: async () => ({ uid: 'account', email_verified: verified }),
      readQuota: input => getRecognitionQuota(db, input, 100),
      reserve: input => reserveRecognition(db, input, 100),
      prepare: () => {
        if (processed++) throw new RecognitionError('unavailable', 503);
        throw new RecognitionError('unreadable');
      },
    });
    return response;
  };
  assert.equal((await invoke(status, false)).code, 403);
  assert.deepEqual((await invoke(status)).data, { quota: { used: 0, limit: 10, resetAt: null } });
  const failed = await invoke(upload);
  assert.equal(failed.data.error, 'unreadable');
  assert.equal(failed.data.quota.used, 1);
  assert.deepEqual((await invoke(status)).data.quota, failed.data.quota);
  assert.equal(processed, 1);
  const outage = await invoke({ ...upload, requestId: randomUUID() });
  assert.equal(outage.code, 503);
  assert.deepEqual(outage.data.quota, failed.data.quota);
  assert.deepEqual((await invoke(status)).data.quota, failed.data.quota);
});

test('reservations cover simultaneous requests, retries, guest resets, abuse reports and the kill switch', async () => {
  const { data, db } = quotaStore();
  const input = { salt: 'test', ip: '192.0.2.1', body: body() };
  const now = 1_000;
  const submit = (patch = {}, time = now) => reserveRecognition(db, {
    ...input, token: randomUUID(), body: { ...input.body, requestId: randomUUID(), ...patch },
  }, time);
  const { release } = await submit(input.body);
  await assert.rejects(submit(), /limit/);
  await release(true);
  await assert.rejects(submit(input.body), /duplicate/);
  assert.equal(await submit({ action: 'report', requestId: input.body.requestId }), null);
  assert.ok([...data.values()].some(item => item.reported && item.expiresAt));
  await (await submit()).release(false, { estimatedMicros: 0 });
  await (await submit()).release(true);
  await assert.rejects(submit(), /limit/);
  await (await submit({}, now + 86_400_001)).release(true);
  assert.doesNotMatch(JSON.stringify([...data]), /192\.0\.2\.1|YWJj|files|Математика/);
  data.get('settings').enabled = false;
  await assert.rejects(submit(), /unavailable/);
});

test('a verified token cannot fund two uploads even when the request and installation IDs change', async () => {
  const { db, data } = quotaStore();
  const token = randomUUID();
  const submit = () => reserveRecognition(db, { body: body(), token, salt: 'test', ip: '192.0.2.1' });
  await (await submit()).release(false, { estimatedMicros: 0 });
  await assert.rejects(submit(), /verification/);
  assert.equal(data.get('budget').count, 1);
  assert.equal(JSON.stringify([...data]).includes(token), false);
});

test('account, IP and project limits still apply with new installation IDs', async () => {
  const { db, data } = quotaStore();
  const submit = (uid, ip = '192.0.2.2') => reserveRecognition(db, { body: body(), salt: 'test', uid, ip, token: randomUUID() });
  for (let i = 0; i < 10; i++) await (await submit('one')).release(true, { estimatedMicros: 100 });
  await assert.rejects(submit('one'), /limit/);
  for (let i = 0; i < 20; i++) await (await submit()).release(false, { estimatedMicros: 0 });
  await assert.rejects(submit(), /limit/);
  data.get('budget').count = 200;
  await assert.rejects(submit('two', '192.0.2.3'), /limit/);
});

test('disabled service, missing/replayed attestations and invalid sessions never reach conversion', async () => {
  for (const headers of [{}, { token: 'reused' }, { token: 'ok', authorization: true }, { token: 'ok', off: true }]) {
    let called = false;
    const response = { status(code) { this.code = code; return this; }, json(data) { this.data = data; } };
    await handleRecognition({ body: body(), get: key => key === 'Authorization' ? headers.authorization : headers.token }, response, {
      salt: 'separate', apiKey: headers.off ? null : 'key', verifyApp: async token => ({ alreadyConsumed: token === 'reused' }),
      verifyIdentity: async () => { throw new Error('secret'); }, reserve: () => { called = true; },
    });
    assert.equal(called, false);
    assert.equal(response.code, headers.off ? 503 : 403);
    assert.doesNotMatch(JSON.stringify(response.data), /secret/);
  }
});

test('image processing re-encodes, strips metadata, limits pixels and rejects disguised or mixed files', async () => {
  const photo = await sharp({ create: { width: 3000, height: 50, channels: 3, background: 'blue' } })
    .withExif({ IFD0: { Artist: 'private' } }).jpeg().toBuffer();
  const encoded = photo.toString('base64');
  const result = await processUpload([encoded]);
  const metadata = await sharp(Buffer.from(result.images[0].split(',')[1], 'base64')).metadata();
  assert.equal(metadata.width, 2048);
  assert.equal(metadata.exif, undefined);
  const fake = Buffer.from('something else').toString('base64');
  await assert.rejects(prepareDocuments([fake]), /invalid/);
  await assert.rejects(prepareDocuments([encoded, Buffer.from('%PDF-123456789').toString('base64')]), /invalid/);
});

test('small diary photos retain numbered gaps without a bell schedule in one combined extraction', async () => {
  const photo = async (width, height) => (await sharp({ create: { width, height, channels: 3, background: 'white' } })
    .jpeg().toBuffer()).toString('base64');
  const source = await processUpload([await photo(450, 600), await photo(800, 600)]);
  const sizes = await Promise.all(source.images.map(async image => {
    const { width, height } = await sharp(Buffer.from(image.split(',')[1], 'base64')).metadata();
    return [width, height];
  }));
  assert.deepEqual(sizes, [[900, 1200], [1200, 900]]);
  const diary = { ...schedule, lessons: [[1, 2], [2, 3], [3, 1]].map(([day, slot]) =>
    ({ ...schedule.lessons[0], day, slot, room: null })) };
  let extractions = 0;
  const result = await extractSchedule(source, 'test', async (url, options) => {
    if (url.endsWith('moderations')) return Response.json({ results: [{ flagged: false }] });
    extractions++;
    const { reasoning, instructions, input } = JSON.parse(options.body);
    assert.equal(reasoning.effort, 'medium');
    assert.match(instructions, /school diary[\s\S]*even without clock times/);
    assert.match(instructions, /blank ruled rows/);
    assert.deepEqual(input[0].content.map(part => part.image_url), source.images);
    return Response.json({ status: 'completed', output: [{ type: 'message',
      content: [{ type: 'output_text', text: JSON.stringify(compact(diary)) }] }] });
  });
  assert.equal(extractions, 1);
  assert.deepEqual(result, diary);
});

test('only validated timetable fields can be returned and output moderation fails closed', async () => {
  for (const patch of [{ name: 'https://example.com' }, { links: [] }, { repeat: 13 },
    { name: 'a'.repeat(81) }, { lessons: [{ ...schedule.lessons[0], day: 0 }] },
    { lessons: [{ ...schedule.lessons[0], day: null, slot: null }] }, { status: 'not_schedule' }]) {
    assert.throws(() => checkedResult({ ...schedule, ...patch }));
  }
  const calls = [];
  let blockAt = 0;
  const invoke = async (result = schedule, status = 'completed') => {
    calls.length = 0;
    return extractSchedule({ text: 'Пн Математика', images: [] }, 'secret', async (url, options) => {
      const payload = JSON.parse(options.body);
      calls.push(payload);
      return { ok: true, json: async () => url.endsWith('moderations')
        ? { results: [{ flagged: blockAt === calls.length }] }
        : { status, output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(compact(result)) }] }] } };
    });
  };
  assert.deepEqual(await invoke(), schedule);
  assert.equal(calls.length, 3);
  assert.equal(calls[1].text.format.strict, true);
  assert.equal(calls[1].text.format.schema.additionalProperties, false);
  assert.deepEqual(calls[1].tools, []);
  assert.equal(calls[1].store, false);
  assert.ok(!calls[1].instructions.includes('Математика'));
  await assert.rejects(invoke(schedule, 'incomplete'), /unreadable/);
  await assert.rejects(invoke(schedule, 'failed'), { message: 'unavailable', status: 503 });
  blockAt = 1;
  await assert.rejects(invoke(), /rejected/);
  assert.equal(calls.length, 1);
  blockAt = 3;
  await assert.rejects(invoke(), /rejected/);
});

test('PDF totals come from timetable headers, excluding dates, tasks and text outside the grid', () => {
  assert.equal(printedClassCount('Тижні 1 і 2\r\n28 занять\r\nЧас Тиждень Вівторок'), 28);
  assert.equal(printedClassCount('Week 1\n1 class\nTime Monday\nWeek 2\n12 classes\nTime Tuesday'), 13);
  assert.equal(printedClassCount('Week 1\n2 classes\nHomework\nТиждень 2\n2 заняття\nГрафік тижнів'), 0);
});

test('PDF annotations stay out of provider payloads and are attached only after the result passes moderation', async () => {
  const url = 'https://zoom.us/j/123456789?pwd=private-meeting';
  const pdfLinks = [{ day: 1, slot: 1, text: '1. Математика Zoom', url }];
  const calls = [];
  const draft = await extractSchedule({ images: ['page'], text: '', pdfLinks }, 'test', async (endpoint, options) => {
    calls.push(endpoint.split('/').at(-1));
    assert.doesNotMatch(options.body, /private-meeting|Математика Zoom|pdfLinks/);
    if (endpoint.endsWith('/moderations')) return Response.json({ results: [{ flagged: false }] });
    return Response.json({ status: 'completed', output: [{ type: 'message',
      content: [{ type: 'output_text', text: JSON.stringify(compact(schedule)) }] }] });
  });
  assert.deepEqual(calls, ['moderations', 'responses', 'moderations']);
  assert.equal(draft.lessons[0].link, url);
  assert.equal(draft.pdfLinks, undefined);
});

test('PDF links cannot overwrite a printed URL, cross days or weeks, or resolve conflicting targets by order', () => {
  const url = 'https://meet.google.com/abc-defg-hij';
  const other = 'https://zoom.us/j/987654321';
  const hint = { day: 1, slot: 1, text: '1. Математика Zoom', url };
  const merge = (hints, rows = [{}]) => attachPdfLinks({
    slots: [], lessons: rows.map(fields => ({ ...schedule.lessons[0], ...fields })),
  }, hints);
  assert.equal(merge([hint, hint]).lessons[0].link, url);
  assert.equal(merge([hint], [{ link: other }]).lessons[0].link, other);
  for (const hints of [[hint, { ...hint, url: other }], [{ ...hint, day: 2 }], [{ ...hint, slot: 2 }],
    [{ ...hint, text: 'Математикою' }]]) {
    const draft = merge(hints);
    assert.equal(draft.lessons[0].link, null);
    assert.equal(draft.unmatchedLinks, true);
  }
  const weeks = merge([hint], [{ weeks: [1] }, { weeks: [2] }]);
  assert.equal(weeks.unmatchedLinks, true);
  assert.ok(weeks.lessons.every(lesson => lesson.link === null));
  for (const blocked of ['https://zoom.us.example.com/j/987654321', 'javascript:alert(0)', 'file:///example']) {
    assert.equal(merge([{ ...hint, url: blocked }]).lessons[0].link, null);
  }
});

test('all pages pass separate moderation before one combined extraction', async () => {
  const images = ['page1', 'page2', 'page3'];
  const checked = [];
  let blocked = 'page2';
  let extractions = 0;
  const extract = () => extractSchedule({ images, text: '', printedClassCount: 28 }, 'test', async (url, options) => {
    const { input } = JSON.parse(options.body);
    if (url.endsWith('/moderations')) {
      if (typeof input === 'string') return Response.json({ results: [{ flagged: false }] });
      assert.equal(input.length, 1);
      const page = input[0].image_url.url;
      checked.push(page);
      return Response.json({ results: [{ flagged: page === blocked }] });
    }
    extractions++;
    assert.deepEqual(checked, images);
    assert.deepEqual(input[0].content.map(part => part.image_url), images);
    return Response.json({ status: 'completed', output: [{ type: 'message',
      content: [{ type: 'output_text', text: JSON.stringify(compact(schedule)) }] }] });
  });
  await assert.rejects(extract(), /rejected/);
  assert.deepEqual(checked, images.slice(0, 2));
  assert.equal(extractions, 0);
  blocked = null;
  checked.length = 0;
  assert.deepEqual(await extract(), { ...schedule, printedClassCount: 28 });
  assert.equal(extractions, 1);
});

test('optional links are restricted to class destinations and the model cannot add arbitrary keys, tasks or styles', () => {
  const withFields = fields => ({ ...schedule, lessons: [{ ...schedule.lessons[0], ...fields }] });
  for (const link of ['https://meet.google.com/abc-defg-hij', 'https://us02web.zoom.us/j/123456789?pwd=abc',
    'https://classroom.google.com/c/AAAA', 'https://teams.microsoft.com/meet/123456?p=abc']) {
    assert.equal(checkedResult(withFields({ link })).lessons[0].link, link);
  }
  for (const link of ['https://notzoom.us/j/123456789', 'https://teams.microsoft.com/meet/../redirect',
    'javascript:alert(0)', 'https://meet.google.com@invalid.org/path']) {
    const data = checkedResult({ ...withFields({ link }), status: 'complete' });
    assert.equal(data.status, 'partial');
    assert.equal(data.lessons[0].link, null);
  }
  for (const fields of [{ icon: 'delete' }, { tone: 'url()' }, { tasks: ['text'] }, { prompt: 'free text' }]) {
    assert.throws(() => checkedResult(withFields(fields)), /unreadable/);
  }
});

test('cost reserve covers in-flight requests, refunds once, and retains uncertain charges', async () => {
  const { data, db } = quotaStore();
  const send = (now = 10) => reserveRecognition(db, { salt: 'local', ip: '192.0.2.1', body: body(), token: randomUUID() }, now);
  assert.equal(DEFAULT_DAILY_MICROS, 500000);
  assert.equal(recognitionUsage(null), null);
  assert.equal(recognitionUsage({ input_tokens: 1, output_tokens: 1, input_tokens_details: { cached_tokens: 2 } }), null);
  const usage = recognitionUsage({ input_tokens: 1000, output_tokens: 100,
    input_tokens_details: { cached_tokens: 100, cache_write_tokens: 200 } });
  assert.equal(usage.estimatedMicros, 146);
  data.get('settings').dailyLimitMicros = RESERVE_MICROS + 146;
  const { release } = await send();
  await assert.rejects(send(), /limit/);
  await release(true, usage);
  await release(true, usage);
  assert.equal(data.get('budget').estimatedMicros, 146);
  await (await send()).release(false);
  await assert.rejects(send(), /limit/);
  const next = await send(86_400_011);
  await next.release(false, { estimatedMicros: 0 });
  assert.equal(data.get('budget').estimatedMicros, 0);
});

test('a verified grid can restore merged weeks but cannot fabricate classes or transfer a conflicting link', () => {
  const lesson = { ...schedule.lessons[0], weeks: [1, 2], start: '09:00', end: '10:00' };
  const grid = buildPdfGrid([lesson], 2, 'Cycle starts: November 2, 2026');
  assert.equal(grid.firstMonday, '2026-11-02');
  assert.equal(buildPdfGrid([lesson, lesson], 4, ''), null);
  assert.equal(buildPdfGrid([lesson], 3, ''), null);
  const input = { ...schedule, status: 'complete', slots: grid.slots, repeat: 2, firstMonday: grid.firstMonday };
  assert.deepEqual(verifyPdfGrid(input, grid).lessons[0].weeks, [1, 2]);
  const other = verifyPdfGrid({ ...input, lessons: [{ ...input.lessons[0], subject: 'English' }] }, grid);
  assert.deepEqual(other.missingCells, [{ day: 1, slot: 1, weeks: [1, 2] }]);
  assert.equal(other.lessons.length, 1);
  assert.equal(other.status, 'partial');
});

test('compact references expand once after inline moderation, with no text contacts or model tools', async () => {
  let calls = 0;
  const result = compact(schedule);
  let flagged = false;
  const run = () => extractSchedule({ images: [], text: 'Mon 9:00 Math example@example.org +380502345678' },
    'test', async (url, options) => {
      calls++;
      assert.doesNotMatch(options.body, /example@|380502345678/);
      if (url.endsWith('moderations')) return Response.json({ results: [{ flagged: false }] });
      assert.deepEqual(JSON.parse(options.body).tools, []);
      return Response.json({ status: 'completed', moderation: { output: { type: 'moderation_result', flagged } },
        output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(result) }] }] });
    });
  assert.deepEqual(await run(), schedule);
  assert.equal(calls, 2);
  flagged = true;
  await assert.rejects(run(), /rejected/);
  flagged = false;
  result.lessons[0].teacherId = 3;
  await assert.rejects(run(), /unreadable/);
});

test('single-period tables check distinct printed starts, dates and allow empty refusals', async () => {
  const draft = compact(schedule);
  draft.lessons[0].date = '2021-03-04';
  const run = () => extractSchedule({ images: ['photo'], rowCounts: [1, 1] }, 'test', async (url, options) => {
    if (url.endsWith('moderations')) return Response.json({ results: [{ flagged: false }] });
    const { text, instructions, reasoning } = JSON.parse(options.body);
    assert.equal(reasoning.effort, 'low');
    assert.doesNotMatch(instructions, /\p{Script=Cyrillic}/u);
    const [table, refusal] = text.format.schema.properties.lessons.anyOf;
    assert.equal(table.items.properties.periods.maxItems, 1);
    assert.equal(refusal.maxItems, 0);
    return Response.json({ status: 'completed', output: [{ type: 'message',
      content: [{ type: 'output_text', text: JSON.stringify(draft) }] }] });
  });
  const result = await run();
  assert.equal(result.printedClassCount, 2);
  assert.equal(result.lessons[0].uncertain, true);
  draft.lessons[0].day = null;
  assert.equal((await run()).lessons[0].day, 4);
  draft.status = 'not_schedule';
  draft.lessons = [];
  await assert.rejects(run(), /not_schedule/);
});

test('a missing teacher reference requires a unique PDF cell and fresh moderation of restored text', async () => {
  const cell = { ...schedule.lessons[0], teacher: 'A. Rivera', start: '08:00', end: '09:00' };
  const grid = buildPdfGrid([cell], 1, '');
  const draft = compact({ ...schedule, slots: grid.slots });
  draft.lessons[0].teacherId = 8;
  let checks = 0;
  const run = () => extractSchedule({ images: ['page'], grid }, 'test', async (url, options) => {
    if (url.endsWith('moderations')) {
      checks++;
      if (checks === 2) assert.match(options.body, /Rivera/);
      return Response.json({ results: [{ flagged: false }] });
    }
    return Response.json({ status: 'completed', moderation: { output: { type: 'moderation_result', flagged: false } },
      output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(draft) }] }] });
  });
  assert.equal((await run()).lessons[0].teacher, cell.teacher);
  assert.equal(checks, 2);
  draft.lessons[0].day = 2;
  await assert.rejects(run(), /unreadable/);
});

test('Orbit increases the account and installation caps without resetting usage on plan changes', async () => {
  const { db, data } = quotaStore();
  const input = { uid: 'member', salt: 'test', ip: '192.0.2.1', body: body() };
  const entitlements = {};
  data.set('_internalAccounts/member', { entitlements });
  const send = (now, uid = input.uid, installation = input.body.installation) => reserveRecognition(db, {
    ...input, uid, body: { ...body(), installation }, token: randomUUID(),
  }, now);
  for (let used = 1; used <= 10; used++) await (await send(100)).release(true, { estimatedMicros: 0 });
  await assert.rejects(send(100), error => error.status === 429 && error.quota.limit === 10);
  entitlements.subscriptionUntil = 300;
  assert.deepEqual(await getRecognitionQuota(db, input, 200), { used: 10, limit: 20, resetAt: 86400100 });
  for (let used = 11; used <= 20; used++) {
    const { quota, release } = await send(200);
    assert.deepEqual(quota, { used, limit: 20, resetAt: 86400100 });
    await release(true, { estimatedMicros: 0 });
  }
  await assert.rejects(send(200, 'member', randomUUID()), error => error.status === 429 && error.quota.used === 20);
  data.set('_internalAccounts/other', { entitlements: { trialUntil: 400 } });
  await assert.rejects(send(200, 'other'), error => error.status === 429 && error.quota.limit === 20
    && error.quota.used === 0 && error.quota.device.used === 20 && error.quota.device.limit === 20);
  await assert.rejects(send(300), error => error.status === 429 && error.quota.limit === 10 && error.quota.used === 20);
  assert.deepEqual(await getRecognitionQuota(db, input, 86400100), { used: 0, limit: 10, resetAt: null });
});

test('manual Orbit and a custom recognition bonus expire independently', async () => {
  const { db, data } = quotaStore();
  const input = { uid: 'member', salt: 'test', body: body() };
  const entitlements = { manualPremiumUntil: 'lifetime', recognitionBonusUntil: 100, recognitionBonusCount: 3,
    unlimitedAssistant: true, assistantBonusUntil: 200, assistantBonusCount: 10 };
  data.set('_internalAccounts/member', { entitlements });
  assert.deepEqual(await getRecognitionQuota(db, input, 50), { limit: 23, used: 0, resetAt: null, bonusUntil: 100 });
  assert.deepEqual(await getRecognitionQuota(db, input, 100), { limit: 20, used: 0, resetAt: null });
  entitlements.manualPremiumUntil = 50;
  assert.equal((await getRecognitionQuota(db, input, 50)).limit, 13);
  entitlements.recognitionBonusCount = 999;
  assert.equal((await getRecognitionQuota(db, input, 50)).limit, 10);
});

test('a personal bonus raises both caps temporarily, and a cloud restriction overrides unlimited access', async () => {
  const { db, data } = quotaStore();
  const input = { uid: 'member', salt: 'test', ip: '192.0.2.1' };
  const send = now => reserveRecognition(db, { ...input, body: { ...body(), installation }, token: randomUUID() }, now);
  const installation = randomUUID();
  const access = { recognitionBonusUntil: 200 };
  data.set('_internalAccounts/member', { entitlements: access });
  for (let used = 1; used <= 15; used++) {
    const { quota, release } = await send(100);
    assert.deepEqual(quota, { used, limit: 15, resetAt: 86400100, bonusUntil: 200 });
    await release(true, { estimatedMicros: 0 });
  }
  await assert.rejects(send(110), e => e.status === 429 && e.quota.limit === 15);
  await assert.rejects(send(200), e => e.status === 429 && e.quota.limit === 10);
  access.unlimitedRecognition = true;
  data.set('account_security/member', { restrictedUntil: 400 });
  await assert.rejects(send(300), e => e.status === 429 && e.quota.restrictedUntil === 400);
  const { quota } = await send(400);
  assert.equal(quota.limit, null);
  assert.equal(quota.restrictedUntil, undefined);
});
