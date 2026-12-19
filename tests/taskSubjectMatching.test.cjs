const assert = require('node:assert/strict');
const test = require('node:test');
const { createTaskSubjectMatcher } = require('../src/utils/taskSubjectMatching.js');

const group = (subjectId, label, fullName = '') => ({ subjectId, label, fullName });

const theory = group('theory', 'Теорія ігор та прийняття рішень (Дослідження операції)');
const database = group('database', 'Бази даних');

test('links shortened subject names and inflected task drafts from the college schedule', () => {
  const systems = group('os', 'Операційні системи');
  const language = group('language', 'Іноземна мова (за професійним спрямуванням)');
  const match = createTaskSubjectMatcher([theory, database, systems, language]);

  assert.deepEqual(match('Теорія ігор: домашнє завдання 5'), [theory]);
  assert.deepEqual(match('Виконати завдання 453 з теорії'), [theory]);
  assert.deepEqual(match('Тест з теорії на завтра'), [theory]);
  assert.deepEqual(match('БД: лабораторна робота 6'), [database]);
  assert.deepEqual(match('бд: звіт'), [database]);
  assert.deepEqual(match('Тест з бд'), [database]);
  assert.deepEqual(match('Зробити тест 4 з баз даних'), [database]);
  assert.deepEqual(match('Конспект із теорії ігор та прийняття рішень'), [theory]);
  assert.deepEqual(match('ТІПР та Б.Д.'), [theory, database]);
  assert.deepEqual(match('Вправи з іноземної мови'), [language]);
  assert.deepEqual(match('Практична з операційних систем'), [systems]);
});

test('shared prefixes, leading nouns and generated initials cannot silently select a subject', () => {
  const probability = group('probability', 'Теорія ймовірностей');
  const alternative = group('alternative', 'Теорія ігор і моделювання');
  const safety = group('safety', 'Безпека даних');
  const match = createTaskSubjectMatcher([theory, probability, alternative, database, safety]);

  assert.deepEqual(match('Вправи з теорії'), [theory, probability, alternative]);
  assert.deepEqual(match('Теорія ігор'), [theory, alternative]);
  assert.deepEqual(match('Теорія ігор і моделювання'), [alternative]);
  assert.deepEqual(match('БД: тест'), [database, safety]);
  assert.deepEqual(match('Вправи з баз даних'), [database]);
});

test('ignores unqualified fragments, incomplete adjectives, common words and unrelated text', () => {
  const match = createTaskSubjectMatcher([
    theory, database, group('os', 'Операційні системи'), group('it', 'Information Technology'),
    group('intro', 'Introduction to Biology'), group('research', 'Дослідження операції'),
  ]);

  assert.deepEqual(match('Повторити теорію перед тестом'), []);
  assert.deepEqual(match('Залік з теорії музики'), []);
  assert.deepEqual(match('Зібрати дані з баз'), []);
  assert.deepEqual(match('Взяти довідку з операційної'), []);
  assert.deepEqual(match('Review it before the introduction to class.'), []);
  assert.deepEqual(match('Підготуватись до тесту'), []);
  assert.deepEqual(match('до: 12.05'), []);
  assert.deepEqual(match('Огляд настільних ігор і базових правил'), []);
});

test('matches common Ukrainian case forms of full names and localized shorthand', () => {
  const physics = group('physics', 'Фізика');
  const math = group('math', 'Математика');
  const advancedMath = group('advanced', 'Вища математика');
  const english = group('english', 'Англ.', 'Англійська мова');
  const match = createTaskSubjectMatcher([physics, math, advancedMath, english]);

  assert.deepEqual(match('Здати лабораторну з фізики.'), [physics]);
  assert.deepEqual(match('Розв’язати задачі по фізиці.'), [physics]);
  assert.deepEqual(match('Підготуватися з математики й повторити математику.'), [math]);
  assert.deepEqual(match('Повторити матеріал з вищої математики.'), [advancedMath]);
  assert.deepEqual(match('Повторити слова з АНГЛІЙСЬКОЇ мови.'), [english]);
  assert.deepEqual(match('Зробити домашнє з англійської.'), [english]);
  assert.deepEqual(match('Англ. — вивчити слова.'), [english]);
});

test('matches normalized English names and stored abbreviations across punctuation', () => {
  const cs = group('cs', 'CS', 'Computer Science');
  const journalism = group('journalism', 'Café Journalism');
  const ukrainian = group('ukrainian', 'Комп’ютерне моделювання');
  const match = createTaskSubjectMatcher([cs, journalism, ukrainian]);

  assert.deepEqual(match('Review «computer-science» terminology.'), [cs]);
  assert.deepEqual(match('Finish C.S. and review CS notes.'), [cs]);
  assert.deepEqual(match('Cafe\u0301 journalism: revise the outline.'), [journalism]);
  assert.deepEqual(match("Звіт із комп'ютерного моделювання."), [ukrainian]);
});

test('prefers the most specific phrase while keeping distinct or ambiguous mentions', () => {
  const history = group('history', 'History');
  const world = group('world', 'World History');
  const art = group('art', 'Art');
  const computer = group('computer', 'CS', 'Computer Science');
  const communication = group('communication', 'CS', 'Communication Studies');
  const match = createTaskSubjectMatcher([history, art, world, computer, communication]);

  assert.deepEqual(match('Study World History and finish Art.'), [world, art]);
  assert.deepEqual(match('Read History and World History.'), [world, history]);
  assert.deepEqual(match('Finish CS homework.'), [computer, communication]);
  assert.deepEqual(match('Finish Computer Science homework.'), [computer]);
});

test('ignores unrelated longer words, ordinary uses of short words, and empty drafts', () => {
  const art = group('art', 'Art');
  const physics = group('physics', 'Фізика');
  const it = group('it', 'IT');
  const room = group('room', '101');
  const match = createTaskSubjectMatcher([art, physics, it, room]);

  assert.deepEqual(match('Finish it. Start the article in room 101.'), []);
  assert.deepEqual(match('Прочитати про фізикотерапію.'), []);
  assert.deepEqual(match('Bring the IT worksheet.'), [it]);
  assert.deepEqual(match(''), []);
  assert.deepEqual(createTaskSubjectMatcher([])('Art homework'), []);
});
