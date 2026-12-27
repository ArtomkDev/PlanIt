const { test } = require('node:test');
const assert = require('node:assert/strict');
const { getTaskDraftDate, hasOnlyDateAndTime } = require('../src/utils/taskDraftDate.js');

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

test('days and weeks count from the request date and keep date-only moves on the original subject', () => {
  const today = '2026-12-27';
  for (const [text, expected] of [
    ['через 3 дні', '2026-12-30'], ['через тиждень', '2027-01-03'], ['через два тижні', '2027-01-10'],
    ['через п’ять днів', '2027-01-01'], ['in a day', '2026-12-28'], ['in 2 weeks', '2027-01-10'],
    ['in three days at 10:00', '2026-12-30'],
  ]) {
    assert.equal(getTaskDraftDate(text, today), expected, text);
    assert.equal(hasOnlyDateAndTime(text), true, text);
  }
  assert.equal(getTaskDraftDate('Здати звіт через 2 дні', today), '2026-12-29');
  assert.equal(getTaskDraftDate('in 2 days or tomorrow', today), undefined);
  assert.equal(getTaskDraftDate('через кілька днів', today), undefined);
  assert.equal(getTaskDraftDate('через 2 дні після іспиту', today), undefined);
  assert.equal(hasOnlyDateAndTime('Biology in 3 days'), false);
});

test('named deadlines and yearless forward dates handle the year boundary without rewriting explicit years', () => {
  const today = '2026-12-27';
  for (const text of ['Здати звіт до 3 січня', 'Review by January 3rd', 'на 03.01', 'Jan 3', '3rd of January']) {
    assert.equal(getTaskDraftDate(text, today), '2027-01-03', text);
  }
  assert.equal(hasOnlyDateAndTime('на 3 січня 2027 року'), true);
  assert.equal(hasOnlyDateAndTime('by January 3, 2027'), true);
  assert.equal(hasOnlyDateAndTime('на фізику 3 січня'), false);
  assert.equal(getTaskDraftDate('до 3 січня 2026 року', today), '2026-01-03');
  assert.equal(getTaskDraftDate('на 03.01.2026', today), '2026-01-03');
  assert.equal(getTaskDraftDate('February 29, 2028', today), '2028-02-29');
  assert.equal(getTaskDraftDate('до 29 лютого', '2027-12-27'), '2028-02-29');
  assert.equal(getTaskDraftDate('by February 31', today), undefined);
  assert.equal(getTaskDraftDate('до 3 січня або 5 лютого', today), undefined);
  assert.equal(getTaskDraftDate('January 2027', today), null);
});
