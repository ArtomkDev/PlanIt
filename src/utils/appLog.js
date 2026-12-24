import { summarizeValue } from './logSanitizer.js';

const MAX_ENTRIES = 200;
let entries = [];
let installed = false;

// Entries stay in memory until the app restarts and leave the device only when the user copies them.
export const recordLog = (level, ...values) => {
  let message;
  try {
    message = values.map(value => summarizeValue(value)).join(' ');
  } catch {
    // Reading a logged object can throw, and logging must not break the code that reported it.
    message = '[Unreadable]';
  }
  entries = [...entries.slice(1 - MAX_ENTRIES), { at: Date.now(), level, message }];
};

export const getLogEntries = () => entries;

export const installAppLog = () => {
  if (installed) return;
  installed = true;
  for (const level of ['warn', 'error']) {
    const print = console[level];
    console[level] = (...values) => {
      recordLog(level, ...values);
      print(...values);
    };
  }
};
