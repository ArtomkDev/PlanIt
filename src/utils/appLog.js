import { MAX_ENTRIES as MAX_SHARED_ENTRIES, normalizeMessage } from '../../functions/src/diagnosticsContract.cjs';
import { summarizeValue } from './logSanitizer.js';

const MAX_ENTRIES = 200;
const listeners = new Set();
let entries = [];
let nextId = 0;
let diagnosticUid = null;
let sessionStartId = 0;
let installed = false;
let notificationPending = false;

function describe(value) {
  try {
    return summarizeValue(value);
  } catch {
    return '[Unreadable]';
  }
}

// The device keeps its local history across sign-ins. Sharing starts at the current session boundary.
export const setDiagnosticAccount = uid => {
  if (uid === diagnosticUid) return;
  diagnosticUid = uid;
  sessionStartId = nextId;
};

export const getDiagnosticEntries = uid => {
  if (!uid || uid !== diagnosticUid) return [];
  const snapshot = [];
  for (let i = entries.length - 1; i >= 0 && snapshot.length < MAX_SHARED_ENTRIES; i--) {
    const entry = entries[i];
    if (entry.id <= sessionStartId) break;
    if (entry.level !== 'warn' && entry.level !== 'error') continue;
    const message = normalizeMessage(entry.message);
    if (message) snapshot.push({ at: entry.at, level: entry.level, message });
  }
  return snapshot.reverse();
};

export const recordLog = (level, ...values) => {
  const message = values.map(describe).join(' ');
  entries = [...entries.slice(1 - MAX_ENTRIES), { id: ++nextId, at: Date.now(), level, message }];
  if (!listeners.size || notificationPending) return;
  // React can warn during render. Wait until the current call stack finishes before updating the screen.
  notificationPending = true;
  queueMicrotask(() => {
    notificationPending = false;
    listeners.forEach(listener => listener());
  });
};

export const getLogEntries = () => entries;

export const subscribeToLog = listener => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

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
