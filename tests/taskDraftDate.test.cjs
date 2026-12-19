const { test } = require('node:test');
const assert = require('node:assert/strict');
const { getTaskDraftDate } = require('../src/utils/taskDraftDate.js');

test('finds explicit local dates in English and Ukrainian', () => {
  const today = '2026-12-16';
  for (const [text, expected] of [
    ['today', today], ['завтра', '2026-12-17'], ['day after tomorrow', '2026-12-18'],
    ['післязавтра', '2026-12-18'], ['на п’ятницю', '2026-12-18'],
    ['на послезавтра', '2026-12-18'],
    ["п'ятниці", '2026-12-18'], ['Monday', '2026-12-21'],
    ['2027-01-03', '2027-01-03'], ['на 18.12', '2026-12-18'],
    ['18.12.2027', '2027-12-18'], ['Friday 18.12', '2026-12-18'],
  ]) assert.equal(getTaskDraftDate(text, today), expected, text);
});

test('distinguishes absent dates from invalid or conflicting dates', () => {
  const today = '2026-12-16';
  assert.equal(getTaskDraftDate('homework for maths', today), null);
  assert.equal(getTaskDraftDate('Вправа 3.12, № 14.03 та §2.04', today), null);
  assert.equal(getTaskDraftDate('Задачі на 18.12.', today), '2026-12-18');
  assert.equal(getTaskDraftDate('31.02', today), undefined);
  assert.equal(getTaskDraftDate('tomorrow Friday', today), undefined);
  assert.equal(getTaskDraftDate('next Friday', today), undefined);
  assert.equal(getTaskDraftDate('на наступну п’ятницю', today), undefined);
  assert.equal(getTaskDraftDate('на наступний тиждень', today), undefined);
  assert.equal(getTaskDraftDate('today', '2026-02-30'), undefined);
});
