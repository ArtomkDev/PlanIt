import assert from 'node:assert/strict';
import test from 'node:test';
import { readAssistantCosts } from '../scripts/assistant-costs.js';

const day = 86400;
const now = Date.UTC(2026, 11, 16, 12);
const end = Date.UTC(2026, 11, 16) / 1000;
const project = 'proj_test-1';
const item = value => ({ project_id: project, amount: { currency: 'usd', value } });
const bucket = (time, ...results) => ({ start_time: time, end_time: time + day, results });
const response = data => ({ ok: true, json: async () => data });

test('cost import scopes the request and sums only complete UTC days across pages', async () => {
  const pages = [
    { data: [bucket(end - 2 * day, item(0.25), item(0.125))], has_more: true, next_page: 'abc' },
    { data: [bucket(end - day, item(0))], has_more: false },
  ];
  const results = await readAssistantCosts(project, 'test-secret', now, async (url, options) => {
    const params = new URL(url).searchParams;
    assert.equal(params.get('project_ids[]'), project);
    assert.equal(params.get('group_by[]'), 'project_id');
    assert.equal(params.get('page'), pages.length === 2 ? null : 'abc');
    assert.equal(Number(params.get('start_time')), end - 29 * day);
    assert.equal(Number(params.get('end_time')), end);
    assert.equal(options.headers.Authorization, 'Bearer test-secret');
    assert.equal(options.redirect, 'error');
    assert.ok(!url.includes('test-secret'));
    return response(pages.shift());
  });
  assert.deepEqual([...results], [['2026-12-14', 0.375], ['2026-12-15', 0]]);
});

test('cost import rejects unrelated costs, incomplete periods and looping pagination', async () => {
  const read = page => readAssistantCosts(project, 'test-secret', now, async () => response(page));
  await assert.rejects(read({ data: [bucket(end, item(1))] }), /period/);
  await assert.rejects(read({ data: [bucket(end - day, { ...item(1), project_id: 'proj_other' })] }), /cost data/);
  await assert.rejects(read({ data: [bucket(end - day, { ...item(1), amount: { currency: 'eur', value: 1 } })] }), /cost data/);
  await assert.rejects(read({ data: [], has_more: true, next_page: 'abc' }), /billing page/);
  await assert.rejects(readAssistantCosts('other', 'test', now), /credentials/);
});
