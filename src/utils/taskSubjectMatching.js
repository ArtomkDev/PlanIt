const UKRAINIAN_WORD = /^[а-щьюяєіїґ']{4,}$/u;
const UKRAINIAN_ADJECTIVE = /(?:(?:[сцз]ьк|[іи]чн|льн|ійн|етн|емн|[ае]рн|вищ|нижч)[аеі]|ий)$/u;
const CONJUNCTIONS = new Set(['і', 'й', 'та', 'and']);
const SUBJECT_PREPOSITIONS = new Set(['з', 'із', 'зі', 'по']);
const CONNECTORS = new Set([...CONJUNCTIONS, ...SUBJECT_PREPOSITIONS, 'у', 'в', 'за', 'для', 'до', 'на', 'of', 'to', 'in', 'for']);
const DATIVE_CONSONANTS = { г: 'з', к: 'ц', х: 'с' };
const SHORT_FUNCTION_WORDS = new Set([
  'am', 'an', 'as', 'at', 'be', 'by', 'do', 'go', 'he', 'if', 'in', 'is', 'it',
  'me', 'my', 'no', 'of', 'on', 'or', 'so', 'to', 'up', 'us', 'we',
  'або', 'би', 'ви', 'до', 'за', 'ми', 'на', 'не', 'чи', 'що', 'як',
]);

function tokenize(text) {
  if (typeof text !== 'string') return [];
  return text.normalize()
    .replace(/(^|[^\p{L}])укр\.?\s*мов(а|и|і|у|ою)(?!\p{L})/giu, '$1українська мова')
    .replace(/[’‘ʼ]/gu, "'")
    .replace(/(^|[^\p{L}\p{M}\p{N}])(\p{L}(?:\.\p{L})+)(?![\p{L}\p{M}\p{N}])/gu,
      (_, prefix, initials) => prefix + initials.replace(/\./g, ''))
    .match(/[\p{L}\p{M}\p{N}]+(?:'[\p{L}\p{M}\p{N}]+)*/gu) || [];
}

function getWordForms(word, compound) {
  const forms = new Set([word]);
  if (!UKRAINIAN_WORD.test(word)) return forms;

  // Expand common case endings without accepting arbitrary word prefixes.
  if (UKRAINIAN_ADJECTIVE.test(word)) {
    const stem = word.replace(/(?:ий|[аеі])$/u, '');
    for (const ending of ['ий', 'а', 'е', 'і', 'ого', 'ої', 'ому', 'ій', 'у', 'им', 'ою', 'их', 'ими']) {
      forms.add(stem + ending);
    }
  } else if (word.endsWith('а')) {
    const stem = word.slice(0, -1);
    for (const ending of ['и', 'у', 'ою']) forms.add(stem + ending);
    const last = stem.at(-1);
    forms.add((DATIVE_CONSONANTS[last] ? stem.slice(0, -1) + DATIVE_CONSONANTS[last] : stem) + 'і');
  } else if (word.endsWith('я')) {
    const stem = word.slice(0, -1);
    for (const ending of ['і', 'ї', 'ю', 'ею', 'єю', 'ям']) forms.add(stem + ending);
  } else if (compound && word.endsWith('и')) {
    const stem = word.slice(0, -1);
    forms.add(stem);
    forms.add(stem + 'ів');
  } else if (/[бвгджзклмнпрстфхцчшщ]$/u.test(word)) {
    for (const ending of ['а', 'у', 'і', 'ом', 'ем']) forms.add(word + ending);
  }
  return forms;
}

export function createTaskSubjectMatcher(lessonGroups, aliases = []) {
  const byFirstWord = new Map();
  const add = (first, entry) => {
    if (!byFirstWord.has(first)) byFirstWord.set(first, []);
    byFirstWord.get(first).push(entry);
  };
  for (const group of lessonGroups) {
    for (const alias of aliases) {
      if (alias.subjectId !== group.subjectId) continue;
      const words = tokenize(alias.name).map(word => word.toLowerCase());
      if (words.length) add(words[0], { group, alias: words });
    }
    for (const name of new Set([group.label, group.fullName])) {
      const words = tokenize(name).map(word => word.toLowerCase());
      if (!words.some(word => /\p{L}/u.test(word)) || words.join('').length < 2) continue;
      const main = name.includes('(') ? tokenize(name.split('(')[0].toLowerCase()) : words;
      const forms = words.map(word => getWordForms(word, words.length > 1));
      const standalone = main.length === 1 || (main.length === 2 && main[1] === 'мова' && UKRAINIAN_ADJECTIVE.test(main[0]));
      const leadingNoun = UKRAINIAN_WORD.test(words[0]) && /(?:ія|ика|ура|ння|ізм)$/u.test(words[0]);
      const entry = { group, words, forms, standalone, leadingNoun };
      for (const first of forms[0]) add(first, entry);

      const split = main.findIndex(word => CONJUNCTIONS.has(word));
      const phrases = split >= 2 ? [main, main.slice(0, split)] : [main];
      for (const phrase of phrases) {
        const initials = phrase.filter(word => !CONNECTORS.has(word)).map(word => word[0]).join('');
        if (/^\p{L}{2,}$/u.test(initials)) add(initials, { group, initials });
      }
    }
  }

  return (text) => {
    const tokens = tokenize(text);
    if (!tokens.length) return [];
    const words = tokens.map(token => token.toLowerCase());
    const heading = /^\s*[а-щьюяєіїґ]+\s*:/iu.test(text);
    const matches = [];
    for (let start = 0; start < words.length; start += 1) {
      const afterPreposition = SUBJECT_PREPOSITIONS.has(words[start - 1]);
      for (const name of byFirstWord.get(words[start]) || []) {
        if (name.alias) {
          if (name.alias.every((word, index) => word === words[start + index])) {
            matches.push({ group: name.group, start, length: name.alias.length, exact: true, remembered: true });
          }
          continue;
        }
        if (name.initials) {
          const explicit = (start === 0 && heading) || afterPreposition;
          if (tokens[start] === name.initials.toUpperCase() || (explicit && !SHORT_FUNCTION_WORDS.has(name.initials))) {
            matches.push({ group: name.group, start, length: 1, exact: true });
          }
          continue;
        }
        let length = 1;
        while (name.forms[length]?.has(words[start + length])) length += 1;
        if (length < name.words.length) {
          while (length > 1 && CONNECTORS.has(name.words[length - 1])) length -= 1;
          if (length === 1 && !name.standalone) {
            // A different qualifier in “з теорії музики” rules out “Теорія ігор”.
            const next = words[start + 1];
            if (!name.leadingNoun || !afterPreposition || (next && !CONNECTORS.has(next))) continue;
          }
        }
        if (length === 1 && SHORT_FUNCTION_WORDS.has(words[start]) && tokens[start] !== words[start].toUpperCase()) continue;
        const exact = name.words.slice(0, length).every((word, offset) => word === words[start + offset]);
        matches.push({ group: name.group, start, length, exact });
      }
    }

    // A longer subject name owns its phrase. Separate mentions and identical aliases remain candidates.
    matches.sort((left, right) => right.length - left.length || right.exact - left.exact || left.start - right.start);
    const groups = new Set();
    for (const match of matches) {
      const covered = matches.some(other => (other.length > match.length
        || (other.length === match.length && other.remembered && !match.remembered))
        && other.start <= match.start && other.start + other.length >= match.start + match.length);
      if (!covered) groups.add(match.group);
    }
    return [...groups];
  };
}

export function createDraftSubjectMatcher(groups, aliases) {
  const match = createTaskSubjectMatcher(groups, aliases);
  return ({ text, subjectName, subjectMention }) => {
    if (!subjectName && !subjectMention) return match(text);
    const subjects = new Set([...match(subjectMention), ...match(subjectName)]);
    return subjects.size ? [...subjects] : match(text);
  };
}
