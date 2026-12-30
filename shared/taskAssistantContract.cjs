const TASK_ASSISTANT_CONSENT = 'task-drafts-v1';
const PREVIOUS_CHAT_CONSENT = 'task-chat-v2';
const CHAT_CONTEXT_CONSENT = 'task-chat-v3';
const DIALOGUE_CONSENT = 'task-chat-v4';
const MAX_CHAT_CONTEXT_LENGTH = 8000;
const MAX_DIALOGUE_LENGTH = 32_000;
const MAX_DIALOGUE_SCHEDULES = 40;
const LIVE_CLASS_OPERATIONS = ['addClass', 'changeRoom', 'renameClass', 'changeTime', 'shiftClass', 'moveClass'];
const MAX_QUESTION_LENGTH = 240;
const MAX_CHOICES = 4;
const MAX_COMMAND_LENGTH = 1000;
const CLASS_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const MAX_CLASS_SHIFT_MINUTES = 720;
const isClassChange = item => ['addClass', 'changeTime', 'moveClass', 'changeRoom', 'shiftClass'].includes(item?.operation);
const isSubjectChange = item => item?.operation === 'renameClass' || item?.operation === 'styleClasses';
const CLASS_SCOPES = ['once', 'regular'];
const MAX_SUBJECTS = 40;
const MAX_SUBJECT_LENGTH = 80;
function validStyleMix(mix) {
  if (!mix) return false;
  const { color, gradient, picture, pattern = 0, icons } = mix;
  if (![color, gradient, picture, pattern, icons].every(value => Number.isInteger(value) && value >= 0 && value <= 100)) return false;
  const backgrounds = color + gradient + picture + pattern;
  return backgrounds <= 100 && backgrounds + mix.icons > 0;
}
// The model picks a class picture by these descriptions. Keep the ids in step with src/config/classPictures.js.
const PREMIUM_PICTURE_HINTS = Object.freeze({
  jellyfish: 'Jellyfish (Медуза): glowing jellyfish in a deep blue sea with bubbles; marine biology, chemistry, science',
  vinyl: 'Vinyl record (Платівка): record player with a golden music note; music, art, culture',
  flyingSaucer: 'Flying saucer (Летюча тарілка): a small alien beaming up a star; astronomy, computer science, fun',
});
const LEGACY_PICTURE_HINTS = Object.freeze({
  hideAndSeek: 'Hide and seek (Хованки): black cat with big yellow-green eyes peeking out of a violet night with sparkles; playful, mysterious',
  loop: 'Loop (Віраж): red and orange race track loop with a checkered flag; speed, sport, competition, motion',
  paperBoat: 'Paper boat (Паперовий човник): paper boat on a big teal ocean wave with seagulls; travel, geography, the sea',
  frog: 'Frog (Жабка): smiling green frog on a lily pad with a pink lotus; biology, ecology, nature',
  sakura: 'Cherry blossom (Сакура): cherry blossom branch in front of a large moon; Japan, literature, poetry, art',
  honeybee: 'Honeybee (Бджілка): cheerful bee flying a dotted path to a daisy; biology, nature, hard work',
  koi: 'Koi (Короп кої): orange and white koi fish in rippling teal water; calm, nature, Asian culture',
  fox: 'Fox (Лисичка): sleepy fox in a red scarf beside a snowy mountain; cozy, winter, reading, history',
  rocket: 'Rocket (Ракета): rocket launching past a ringed planet; space, astronomy, physics, engineering',
  headphones: 'Ghost with headphones (Привид у навушниках): cute ghost wearing headphones beside a music equalizer; music, listening, languages',
  ...PREMIUM_PICTURE_HINTS,
});
const CHARACTER_PICTURE_HINTS = Object.freeze({
  ...LEGACY_PICTURE_HINTS,
  plumSketch: 'Sketch (Ескіз): Plum the cat draws a heart with a pencil on a peach background; art, design, drawing',
  blymRhythm: 'On the beat (У ритмі): Blym the star dances over piano keys and notes on pink; music, rhythm, dance',
  orbiStars: 'Constellation (Сузір’я): Orbi the ringed planet follows a spark on a blue star chart; astronomy, geometry, AI',
  plumDive: 'Underwater (На дні): Plum snorkels beside an orange fish and coral in blue water; marine biology, swimming',
  spaceRace: 'Space race (Перегони): Blym and Orbi race along fiery trails to a checkered flag; PE, speed, physics',
  firstSprout: 'First sprout (Паросток): Plum and Blym watch a green seedling grow in a pot; botany, biology, ecology',
  labPartners: 'Reaction (Реакція): Plum and Orbi watch bubbles rise from a flask in a purple lab; chemistry, experiments',
  sailingCrew: 'Setting sail (Під вітрилом): Plum, Blym and Orbi sail a paper boat on turquoise waves; geography, navigation, teamwork',
  firstSnow: 'First snow (Перший сніг): Plum, Blym and Orbi play with snowballs among snowy fir trees; winter, weather, sport',
  oneMorePage: 'One more page (Ще сторінка): Plum, Blym and Orbi doze over an open book in the moonlight; literature, reading, languages',
});
const PICTURE_CATALOG_VERSION = 3;
const CLASS_PICTURE_HINTS = Object.freeze({
  ...CHARACTER_PICTURE_HINTS,
  blueWhale: 'Whale spout (Кит із фонтаном): blue whale blowing a fountain over rolling waves, marine life, oceans, biology',
  beacon: 'Lighthouse (Вогні маяка): red and white lighthouse casting a beam over rocks at dusk, navigation, optics, geography',
  sandCrab: 'Sand crab (Крабик): red crab waving both claws on a sunny beach, tides, zoology, seaside',
  seaPony: 'Seahorse (Морський коник): golden seahorse with a curling tail among corals and bubbles, oceanography, marine biology',
  manta: 'Manta ray (Манта): spotted manta ray gliding under shafts of light, marine ecology, flight, fluid dynamics',
  bottlePost: 'Message in a bottle (Лист у пляшці): a rolled letter in a sea glass bottle drifting on waves, writing, languages, communication',
  nightOwl: 'Night watch (Нічна варта): round little owl on a branch under a crescent moon, reading, night study, literature',
  hedgehog: 'Mushroom trail (Грибна стежка): hedgehog sniffing a red mushroom among fallen leaves, autumn, forest biology',
  raccoon: 'Peekaboo raccoon (Єнот у схованці): masked raccoon peeking over a log with a striped tail at dusk, wildlife, curiosity, puzzles',
  acorn: 'Acorn stash (Запас на зиму): red squirrel holding an acorn among autumn leaves, nature, saving and economics',
  honeyBear: 'Honey bear (Ведмедик і мед): brown bear holding a honey dipper over a jar with a bee nearby, bees, food, nature',
  meadowRabbit: 'Daisy rabbit (Кролик у ромашках): white rabbit resting among daisies in a green meadow, spring, botany, ecology',
  pancakes: 'Pancakes (Панкейки): stack of fluffy pancakes with maple syrup, butter and blueberries, breakfast, cooking, nutrition',
  lemonade: 'Citrus fizz (Лимонад із м’ятою): sparkling lemonade with orange slices, ice and mint, summer, food chemistry, fractions',
  riceBall: 'Onigiri (Онігірі): two triangular rice balls wrapped in seaweed beside chopsticks, Japan, culture, food',
  shortcake: 'Strawberry cake (Полуничний торт): strawberry layer cake with whipped cream on a pink background, baking, celebrations, fractions',
  latte: 'Café latte (Кава з молоком): steaming turquoise coffee cup with heart latte art and roasted beans, coffee break, focus, hospitality',
  ramen: 'Ramen (Рамен): noodle bowl with soft boiled egg, scallions and chopsticks lifting noodles, culinary arts, Japan',
  balloonRide: 'Balloon ride (Повітряна куля): striped hot air balloons over sandstone peaks at sunrise, travel, geography, buoyancy',
  cableCar: 'Cable car (Над вершинами): red cable car suspended on a wire over snowy alpine peaks, mountains, engineering, tourism',
  toriiGate: 'Torii gate (Брама торії): vermilion torii gate reflected in a lake beneath Mount Fuji, Japan, history, culture',
  windmill: 'Tulip fields (Країна тюльпанів): windmill turning above striped tulip fields in the Netherlands, energy, agriculture, geography',
  pyramids: 'Golden sands (Золоті піски): pyramids among golden sand dunes and date palms in Egypt, history, geometry, archaeology',
  steamTrain: 'Steam train (Паротяг): red steam locomotive crossing a mountain viaduct at twilight, travel, transport, steam power',
  tinyRobot: 'Robot online (Робот на зв’язку): small white robot waving with a mint digital face and circuit traces, robotics, programming, AI',
  instantCamera: 'Snapshot (Мить у кадрі): instant camera with a mountain photo and a rainbow stripe, photography, optics, media studies',
  paintBox: 'Paint palette (Палітра): wooden palette with bright paint and a dipped brush, painting, colour theory, design',
  compassArc: 'Compass and arc (Циркуль): drafting compass tracing a circle over graph paper beside a yellow set square, geometry, mathematics, engineering',
  stargazer: 'Telescope (Телескоп): brass telescope aimed at a crescent moon over distant hills, astronomy, optics, science',
  pocketGame: 'Pixel heart (Піксельне серце): handheld game console showing a pixel heart and a plus-shaped controller, computing, game design, coding',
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

function validTaskUpdate({ estimatedMinutes, priority, difficulty, completed } = {}) {
  return [estimatedMinutes, priority, difficulty, completed].some(value => value != null)
    && (estimatedMinutes == null || (Number.isInteger(estimatedMinutes) && estimatedMinutes >= 5 && estimatedMinutes <= 240))
    && (priority == null || ['low', 'normal', 'high'].includes(priority))
    && (difficulty == null || ['easy', 'normal', 'hard'].includes(difficulty))
    && (completed == null || typeof completed === 'boolean');
}

// An ISO date beside a clock time can look like a single long telephone number.
const calendarDate = /\b(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b/g;
const clock = /\b(?:[01]?\d|2[0-3]):[0-5]\d\b/;
const dateTimeOrPhone = new RegExp('(' + calendarDate.source + '\\s+' + clock.source
  + '|' + clock.source + '\\s+' + calendarDate.source + ')|(?:\\+?\\d[ ()-]*){9,}', 'g');
const redactPhones = text => text.replace(dateTimeOrPhone, (_, dateTime) => dateTime || '… ');
const containsContact = text => /@|https?:\/\/|www\./i.test(text) || redactPhones(text) !== text;

const onlyKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every(key => keys.includes(key));
const safeText = (value, max) => typeof value === 'string' && value.trim() && value.length <= max && !containsContact(value);

function validAssistantReply(reply, scheduleCount = MAX_DIALOGUE_SCHEDULES) {
  if (reply?.kind === 'scope') return onlyKeys(reply, ['kind']);
  if (reply?.kind === 'day') {
    const { date, schedule } = reply;
    return onlyKeys(reply, ['kind', 'date', 'schedule']) && typeof date === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))
      && new Date(date).toISOString().slice(0, 10) === date
      && (schedule === null || (Number.isInteger(schedule) && schedule >= 0 && schedule < scheduleCount));
  }
  return reply?.kind === 'question' && onlyKeys(reply, ['kind', 'text', 'choices', 'attach'])
    && safeText(reply.text, MAX_QUESTION_LENGTH) && /[?？]$/u.test(reply.text) && typeof reply.attach === 'boolean'
    && Array.isArray(reply.choices) && reply.choices.length <= MAX_CHOICES
    && reply.choices.every(value => safeText(value, MAX_SUBJECT_LENGTH))
    && new Set(reply.choices).size === reply.choices.length;
}

function validAssistantSchedules(schedules, subjects) {
  return Array.isArray(schedules) && schedules.length > 0 && schedules.length <= MAX_DIALOGUE_SCHEDULES
    && schedules.every(entry => onlyKeys(entry, ['name', 'subjects', 'live', 'operations']) && safeText(entry.name, MAX_SUBJECT_LENGTH)
      && (entry.live === true ? Array.isArray(entry.operations) && entry.operations.length > 0
        && new Set(entry.operations).size === entry.operations.length && entry.operations.every(key => LIVE_CLASS_OPERATIONS.includes(key))
        : entry.live === undefined && entry.operations === undefined)
      && Array.isArray(entry.subjects)
      && entry.subjects.length <= MAX_SUBJECTS && new Set(entry.subjects).size === entry.subjects.length
      && entry.subjects.every(index => Number.isInteger(index) && index >= 0 && index < (subjects?.length ?? 0)));
}

function validAssistantDestination(task, schedules) {
  const index = task.schedule;
  if (index != null && (!Number.isInteger(index) || !schedules?.[index])) return false;
  if (!schedules || ['create', 'move', 'edit', 'updateTask', 'importSchedule'].includes(task.operation)) return true;
  const allowed = target => !target.live || target.operations.includes(task.operation);
  return index == null ? schedules.some(allowed) : allowed(schedules[index]);
}

// Only original model proposals can become context. Never serialize a review object with local edits or IDs.
const actionKeys = ['operation', 'text', 'target', 'subjectName', 'date', 'fromDate', 'previousStart', 'start', 'end',
  'room', 'scope', 'shiftMinutes', 'priority', 'difficulty', 'estimatedMinutes', 'completed', 'scheduleName'];
const contextActionKeys = [...actionKeys, 'state'];

function validAssistantActions(actions) {
  return Array.isArray(actions) && actions.length <= MAX_TASKS && actions.every(action =>
    onlyKeys(action, contextActionKeys) && (isClassChange(action) || isSubjectChange(action) || isFileChange(action)
      || ['create', 'edit', 'move', 'updateTask'].includes(action.operation))
    && Object.entries(action).every(([key, value]) => {
      if (key === 'state') return ['draft', 'saved', 'discarded', 'undone'].includes(value);
      if (key === 'shiftMinutes') return Number.isInteger(value) && value !== 0 && Math.abs(value) <= MAX_CLASS_SHIFT_MINUTES;
      if (['estimatedMinutes', 'completed', 'priority', 'difficulty'].includes(key)) return validTaskUpdate({ [key]: value });
      return safeText(value, MAX_TASK_LENGTH);
    }));
}

function validDialogueEntry(entry) {
  if (!onlyKeys(entry, ['text', 'today', 'state', 'reply', 'actions', 'files'])) return false;
  const { reply, actions, files } = entry;
  if (reply !== undefined && !validAssistantReply(reply)) return false;
  if (actions !== undefined && (!validAssistantActions(actions) || reply !== undefined
    || (actions.some(action => action.state) && !actions.every(action => action.state)))) return false;
  return files === undefined || (Array.isArray(files) && files.length > 0 && files.length <= MAX_ASSISTANT_FILES
    && files.every(file => onlyKeys(file, ['name', 'summary']) && safeText(file.name, MAX_FILE_NAME)
      && (file.summary === undefined || safeText(file.summary, MAX_FILE_SUMMARY))));
}

// Charge the fields actually sent, including the comma between entries. Short replies
// carry a date and state too. One extra character accounts for the array brackets.
function chatContextEntrySize(entry, consent = CHAT_CONTEXT_CONSENT) {
  const { text, today, state } = entry ?? {};
  const dialogue = consent === DIALOGUE_CONSENT;
  if (typeof text !== 'string' || (!text.trim() && !(dialogue && entry.files?.length)) || text.length > MAX_COMMAND_LENGTH || containsContact(text)
    || typeof today !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(today)
    || (!['draft', 'saved', 'unresolved'].includes(state)
      && !(dialogue && ['discarded', 'undone', 'revised'].includes(state)))) return Infinity;
  if (dialogue && !validDialogueEntry(entry)) return Infinity;
  return JSON.stringify(dialogue ? entry : { text, today, state }).length + 1;
}

function validChatContext(context, messages, consent = CHAT_CONTEXT_CONSENT) {
  if (!Array.isArray(context) || !context.length || !Array.isArray(messages)) return false;
  let size = 1;
  for (const entry of context) {
    size += chatContextEntrySize(entry, consent);
    if (size > (consent === DIALOGUE_CONSENT ? MAX_DIALOGUE_LENGTH : MAX_CHAT_CONTEXT_LENGTH)) return false;
  }
  if (consent === PREVIOUS_CHAT_CONSENT) {
    return context.length + messages.length <= MAX_TASKS
      && context.map(entry => entry.text).join('\n').length <= MAX_COMMAND_LENGTH;
  }
  return consent === CHAT_CONTEXT_CONSENT || consent === DIALOGUE_CONSENT;
}

// Text read from a file can hold contact details the user never typed. They never leave the device.
function redactContacts(text) {
  const withoutLinks = text.replace(/(?:https?:\/\/|www\.)\S*/gi, '…');
  const withoutEmails = withoutLinks.includes('@') ? withoutLinks.replace(/\S+/g, word => word.includes('@') ? '…' : word) : withoutLinks;
  return redactPhones(withoutEmails);
}

const action = /^(?:виконати|зробити|здати|прочитати|дочитати|написати|дописати|розв['’ʼ]язати|підготувати(?:ся)?|приготувати|вивчити|повторити|перевірити|надіслати|доробити|завершити|намалювати|створити|опрацювати|read|finish|study|complete|do|submit|prepare|write|review|revise|practice|learn|solve|send|check|make|create)(?=\s|$)/iu;
const demoCommand = /^(?:please\s+)?(move|reschedule|edit|rename|change|перенеси|перенести|зміни|змінити|перейменуй|перейменувати|відредагуй|відредагувати)\s+(?:(?:the\s+)?(?:task|завдання)\s+)?(.+)$/iu;
const subjectHeading = /^[\p{L}\p{M}\d ’ʼ'.-]{2,40}:\s*\S/u;
const assignment = /^(?:lab|report|essay|homework|exercise|presentation|test|лабораторн\p{L}*|звіт|есе|презентаці\p{L}*|тест|вправ\p{L}*|завдання)(?=\s|$)/iu;

function startsTask(clause, comma) {
  if (/^(?:як|щоб|що|де|коли|який|яка|яке|які|how|which|that|where|when|what)\s/iu.test(clause)) return false;
  if (/^(?:\d+\s*(?:дз|hw)|(?:дз|лаб|hw|lab)\.?\s*№?\d+)(?!\p{L})/iu.test(clause)) return true;
  if (/^(?:mark|reopen|shift|познач|відміть|поверни|зсунь|посунь|пересунь)\s/iu.test(clause)) return true;
  if (demoCommand.test(clause) || action.test(clause) || (comma && subjectHeading.test(clause))) return true;
  // A subject or deadline can come before the verb, as in “з БД здати звіт”.
  const words = clause.split(/\s+/, 10);
  if ((comma || /^(?:з|із|зі|на|до|for|by|on)\s/iu.test(clause)) && words.some(word => action.test(word))) return true;
  return comma && assignment.test(clause);
}

const unquote = value => value.trim().replace(/^[«“"]|[»”"]\.?$/gu, '');

function demoTaskUpdate(text) {
  const done = /^(?:mark|познач|відміть)\s+(?:(?:the )?task |завдання )?(.+?)\s+(?:as |як )?(done|complete|completed|виконан(?:е|им|ою)|готов(?:е|им|ою)|incomplete|not done|невиконан(?:е|им|ою))[.!]?$/iu.exec(text);
  const reopen = /^(?:reopen\s+(?:(?:the )?task )?(.+?)|поверни\s+(?:завдання )?(.+?)\s+(?:у|в) роботу)[.!]?$/iu.exec(text);
  if (done || reopen) {
    const target = unquote(done?.[1] ?? reopen[1] ?? reopen[2]);
    const completed = !!done && !/^(?:incomplete|not done|невиконан)/iu.test(done[2]);
    return { operation: 'updateTask', target, text: target, changes: { completed } };
  }
  const details = /^(?:set|for|для|встанови|постав|зміни)\s+(?:(?:the )?task |завданн[яю] )?[«“"]([^»”"]+)[»”"]\s*(?::|–|—|-|to\s+|на\s+)?\s*(.+)$/iu.exec(text);
  if (!details) return null;
  const changes = {};
  const fields = details[2].replace(/[.!]$/, '').toLowerCase().split(/\s*,\s*|\s+(?:і|та|and)\s+/u);
  for (const field of fields) {
    const minutes = /^(\d{1,3})\s*(?:хв(?:илин[аи]?)?|min(?:ute)?s?)$/u.exec(field);
    if (minutes) changes.estimatedMinutes = Number(minutes[1]);
    else if (/^(?:high priority|високий пріоритет)$/u.test(field)) changes.priority = 'high';
    else if (/^(?:low priority|низький пріоритет)$/u.test(field)) changes.priority = 'low';
    else if (/^(?:normal priority|звичайний пріоритет)$/u.test(field)) changes.priority = 'normal';
    else if (/^(?:hard|складне)$/u.test(field)) changes.difficulty = 'hard';
    else if (/^(?:easy|легке)$/u.test(field)) changes.difficulty = 'easy';
    else if (/^(?:medium|середня складність)$/u.test(field)) changes.difficulty = 'normal';
    else return null;
  }
  return validTaskUpdate(changes) ? { operation: 'updateTask', target: details[1], text: details[1], changes } : null;
}

function parseDemoOperation(text) {
  const update = demoTaskUpdate(text);
  if (update) return update;
  const command = demoCommand.exec(text);
  if (!command) return { operation: 'create', text };
  const move = /^(move|reschedule|перенес)/iu.test(command[1]);
  const relative = move && /^([«“"][^»”"]+[»”"]|.+?)\s+((?:через|in)\s+(?:(?:\d+|[\p{L}'’ʼ]+)\s+)?(?:days?|weeks?|день|дні|днів|тиждень|тижні|тижнів)[.!]?)$/iu.exec(command[2]);
  const fields = relative || /^([«“"][^»”"]+[»”"]|.+?)\s+(?:на|до|to|for|→)\s+(.+)$/iu.exec(command[2]);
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
  CHAT_CONTEXT_CONSENT, PREVIOUS_CHAT_CONSENT, MAX_CHAT_CONTEXT_LENGTH, chatContextEntrySize, validChatContext,
  DIALOGUE_CONSENT, MAX_DIALOGUE_LENGTH, MAX_DIALOGUE_SCHEDULES, MAX_QUESTION_LENGTH, MAX_CHOICES,
  validAssistantReply, validAssistantSchedules, validAssistantActions, validAssistantDestination, LIVE_CLASS_OPERATIONS, actionKeys,
  MAX_CLASS_SHIFT_MINUTES, validTaskUpdate, calendarDate,
  validStyleMix, PREMIUM_PICTURE_HINTS, LEGACY_PICTURE_HINTS, CHARACTER_PICTURE_HINTS, PICTURE_CATALOG_VERSION,
  CLASS_TIME, CLASS_SCOPES, CLASS_PICTURE_HINTS, MAX_SUBJECTS, MAX_SUBJECT_LENGTH, isClassChange, isSubjectChange, TASK_ASSISTANT_CONSENT, MAX_COMMAND_LENGTH, MAX_TASKS, MAX_TASK_LENGTH, containsContact, parseDemoLines, parseDemoOperation,
  MAX_ASSISTANT_FILES, MAX_FILE_NAME, MAX_FILE_EXCERPT, MAX_FILE_SUMMARY, FILE_KINDS, SCHEDULE_FILE_KINDS, isFileChange, redactContacts,
};
