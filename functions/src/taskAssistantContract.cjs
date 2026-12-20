const TASK_ASSISTANT_CONSENT = 'task-drafts-v1';
const MAX_COMMAND_LENGTH = 1000;
const CLASS_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const isClassChange = item => item?.operation === 'addClass' || item?.operation === 'changeTime' || item?.operation === 'moveClass';
const isSubjectChange = item => item?.operation === 'renameClass' || item?.operation === 'styleClasses';
const CLASS_SCOPES = ['once', 'regular'];
const MAX_SUBJECTS = 40;
const MAX_SUBJECT_LENGTH = 80;
function validStyleMix(mix) {
  if (!mix || ![mix.color, mix.gradient, mix.picture, mix.icons].every(value => Number.isInteger(value) && value >= 0 && value <= 100)) return false;
  const backgrounds = mix.color + mix.gradient + mix.picture;
  return backgrounds <= 100 && backgrounds + mix.icons > 0;
}
// The model picks a class picture by these descriptions. Keep the ids in step with src/config/classPictures.js.
const CLASS_PICTURE_HINTS = Object.freeze({
  hideAndSeek: 'black cat with big yellow-green eyes peeking out of a violet night with sparkles; playful, mysterious',
  loop: 'red and orange race track loop with a checkered flag; speed, sport, competition, motion',
  paperBoat: 'paper boat on a big teal ocean wave with seagulls; travel, geography, the sea',
  frog: 'smiling green frog on a lily pad with a pink lotus; biology, ecology, nature',
  sakura: 'cherry blossom branch in front of a large moon; Japan, literature, poetry, art',
  honeybee: 'cheerful bee flying a dotted path to a daisy; biology, nature, hard work',
  koi: 'orange and white koi fish in rippling teal water; calm, nature, Asian culture',
  fox: 'sleepy fox in a red scarf beside a snowy mountain; cozy, winter, reading, history',
  rocket: 'rocket launching past a ringed planet; space, astronomy, physics, engineering',
  headphones: 'cute ghost wearing headphones beside a music equalizer; music, listening, languages',
  jellyfish: 'glowing jellyfish in a deep blue sea with bubbles; marine biology, chemistry, science',
  vinyl: 'vinyl record player with a golden music note; music, art, culture',
  flyingSaucer: 'flying saucer with a small alien beaming up a star; astronomy, computer science, fun',
});
const MAX_TASKS = 5;
const MAX_TASK_LENGTH = 200;
const MAX_ASSISTANT_FILES = 5;
const MAX_FILE_NAME = 120;
const MAX_FILE_EXCERPT = 1500;
const MAX_FILE_SUMMARY = 160;
const FILE_KINDS = ['image', 'video', 'audio', 'pdf', 'document', 'presentation', 'spreadsheet', 'text', 'archive', 'other'];
// On-device schedule recognition reads photos, PDF and DOCX.
const SCHEDULE_FILE_KINDS = ['image', 'pdf', 'document'];
const isFileChange = item => item?.operation === 'attachToClass' || item?.operation === 'importSchedule';
const COMMAND_LIMITS = Object.freeze({ free: 3, premium: 25 });

const containsContact = text => /@|https?:\/\/|www\.|(?:\+?\d[ ()-]*){9,}/i.test(text);
// Text read from a file can hold contact details the user never typed. They never leave the device.
const redactContacts = text => text
  .replace(/(?:https?:\/\/|www\.)\S*/gi, '…')
  .replace(/\S*@\S*/g, '…')
  .replace(/(?:\+?\d[ ()-]*){9,}/g, '… ');

const action = /^(?:виконати|зробити|здати|прочитати|дочитати|написати|дописати|розв['’ʼ]язати|підготувати(?:ся)?|приготувати|вивчити|повторити|перевірити|надіслати|доробити|завершити|намалювати|створити|опрацювати|read|finish|study|complete|do|submit|prepare|write|review|revise|practice|learn|solve|send|check|make|create)(?=\s|$)/iu;
const demoCommand = /^(?:please\s+)?(move|reschedule|edit|rename|change|перенеси|перенести|зміни|змінити|перейменуй|перейменувати|відредагуй|відредагувати)\s+(?:(?:the\s+)?(?:task|завдання)\s+)?(.+)$/iu;
const subjectHeading = /^[\p{L}\p{M}\d ’ʼ'.-]{2,40}:\s*\S/u;
const assignment = /^(?:lab|report|essay|homework|exercise|presentation|test|лабораторн\p{L}*|звіт|есе|презентаці\p{L}*|тест|вправ\p{L}*|завдання)(?=\s|$)/iu;

function startsTask(clause, comma) {
  if (/^(?:як|щоб|що|де|коли|який|яка|яке|які|how|which|that|where|when|what)\s/iu.test(clause)) return false;
  if (/^(?:\d+\s*(?:дз|hw)|(?:дз|лаб|hw|lab)\.?\s*№?\d+)(?!\p{L})/iu.test(clause)) return true;
  if (demoCommand.test(clause) || action.test(clause) || (comma && subjectHeading.test(clause))) return true;
  // A subject or deadline can come before the verb, as in “з БД здати звіт”.
  const words = clause.split(/\s+/, 10);
  if ((comma || /^(?:з|із|зі|на|до|for|by|on)\s/iu.test(clause)) && words.some(word => action.test(word))) return true;
  return comma && assignment.test(clause);
}

const unquote = value => value.trim().replace(/^[«“"]|[»”"]\.?$/gu, '');

function parseDemoOperation(text) {
  const command = demoCommand.exec(text);
  if (!command) return { operation: 'create', text };
  const move = /^(move|reschedule|перенес)/iu.test(command[1]);
  const fields = /^([«“"][^»”"]+[»”"]|.+?)\s+(?:на|до|to|for|→)\s+(.+)$/iu.exec(command[2]);
  return {
    operation: move ? 'move' : 'edit', target: unquote(fields?.[1] || command[2]),
    text: fields ? unquote(fields[2]) : '',
  };
}

function parseDemoLines(text) {
  const lines = [];
  const withoutMarker = value => value.trim().replace(/^(?:[•*–-]|\d{1,2}[.)])\s+/u, '');
  for (const line of text.split(/[\r\n]+/)) {
    // Keep offsets into the original text while ignoring separators inside quoted titles.
    const plain = line.replace(/«[^»]*»|“[^”]*”|"[^"]*"/gu, value => 'x'.repeat(value.length));
    let itemNumber = Number(/^\s*(\d{1,2})[.)]\s+/.exec(plain)?.[1]);
    let start = 0;
    const separators = /;+\s*|[!?.]\s+|,\s*(?:(?:а|і|й|та|and|then)\s+)?|\s+(?:і|й|та|и|and|then)\s+(?:(?:і|и|and)\s+)?|\s+(?=\d{1,2}[.)]\s+)/giu;
    for (const match of plain.matchAll(separators)) {
      const before = withoutMarker(line.slice(start, match.index));
      const next = match.index + match[0].length;
      if (match[0].startsWith(';')) {
        if (before) lines.push(before);
        start = next;
        continue;
      }
      if (!before || (match[0].startsWith('.') && /^№?\d+$/u.test(before))) continue;
      const clause = plain.slice(next).split(/[,!?;]|\s+(?:і|й|та|and|then)\s+/iu, 1)[0];
      if (/^,\s*$/u.test(match[0]) && assignment.test(clause)
        && /(?:^|\s)(?:завдання|домашн\p{L}*|сторінк\p{L}*|стор\.|page|homework|task)(?=\s|$)/iu.test(before)) continue;
      const item = Number(/^(\d{1,2})[.)]\s+(?!\d{1,2}[.)]\s+)/.exec(clause)?.[1]) === itemNumber + 1;
      if (!item && !match[0].trim()) continue;
      if (match[0].startsWith('.') && /(?:^|\s)(?:\p{L}|ст|впр|стор|ch)$/iu.test(before)) continue;
      if (!item && !/^[!?.]/.test(match[0]) && !startsTask(clause, match[0].startsWith(','))) continue;
      if (item) itemNumber++;
      lines.push(before);
      start = next;
    }
    const last = withoutMarker(line.slice(start));
    if (last) lines.push(last);
  }
  return lines.length > MAX_TASKS || lines.some(line => line.length > MAX_TASK_LENGTH) ? null : lines;
}

module.exports = {
  validStyleMix,
  CLASS_TIME, CLASS_SCOPES, CLASS_PICTURE_HINTS, MAX_SUBJECTS, MAX_SUBJECT_LENGTH, isClassChange, isSubjectChange, TASK_ASSISTANT_CONSENT, MAX_COMMAND_LENGTH, MAX_TASKS, MAX_TASK_LENGTH, COMMAND_LIMITS, containsContact, parseDemoLines, parseDemoOperation,
  MAX_ASSISTANT_FILES, MAX_FILE_NAME, MAX_FILE_EXCERPT, MAX_FILE_SUMMARY, FILE_KINDS, SCHEDULE_FILE_KINDS, isFileChange, redactContacts,
};
