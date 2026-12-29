// A followed schedule is a subscription: the server writes the owner's part, and the
// follower writes only these fields: their own tasks, the links they use, and which of
// the owner's tasks they have done. The owner never sees any of them.
export const LIVE_OWN_FIELDS = ['tasks', 'links', 'completedOwnerTasks'];
const MAX_COMPLETIONS = 2000; // Firestore's limit on completedOwnerTasks.

const liveEditErrors = new Set(['stale_version', 'protected_class', 'limit_reached', 'not_found', 'forbidden', 'invalid_class']);

export function getLiveEditErrorKey(reason) {
  if (reason?.message === 'app_check') return 'task_assistant.app_check';
  return liveEditErrors.has(reason?.message) ? `schedule.live_edit.${reason.message}` : 'schedule.live_edit.failed';
}

// An empty list and a missing one mean the same thing, so neither makes a subscription dirty.
export const pickLiveOwnFields = item => Object.fromEntries(
  LIVE_OWN_FIELDS.filter(key => item?.[key]?.length).map(key => [key, item[key]]),
);

export function withLiveOwnFields(target, source) {
  const next = { ...target };
  for (const key of LIVE_OWN_FIELDS) {
    if (source?.[key] === undefined) delete next[key];
    else next[key] = source[key];
  }
  return next;
}

export function withLiveCache(pointer, previous) {
  if (!pointer.liveCode || !previous?.liveCache || previous.liveCode !== pointer.liveCode
    || previous.isDeleted || pointer.isDeleted) return pointer;
  let { liveCache } = previous;
  // An offline uncheck can arrive from another device after this device saw the deletion.
  // At the list limit an older mark may instead have moved to local history.
  const history = liveCache.removedOwnerTasks;
  const completions = pointer.completedOwnerTasks || [];
  if (history?.length && previous.completedOwnerTasks?.length && completions.length < MAX_COMPLETIONS) {
    const cleared = new Set(previous.completedOwnerTasks.map(entry => entry?.id));
    for (const entry of completions) cleared.delete(entry?.id);
    if (cleared.size) {
      liveCache = { ...liveCache, removedOwnerTasks: history.map(task => cleared.has(task.id) ? markOwnerTask(task) : task) };
    }
  }
  if (previous.includeTasks === pointer.includeTasks) return { ...pointer, liveCache };
  // Changing the subscription option invalidates the task list, not its history.
  const { tasks: _tasks, ...timetable } = liveCache;
  return { ...pointer, liveCache: { ...timetable, sourceVersion: 0, version: 0 } };
}

function taskSnapshot(task, subjectName) {
  const date = task.lessonRef?.date;
  return {
    id: task.id, text: task.text,
    ...(date && { date }),
    ...(subjectName && { subjectName }),
  };
}

// Only a complete new list from the owner can establish a deletion. Keep the last
// visible text and class details locally, even when the subject also disappears.
export function withLiveTaskHistory(pointer, liveCache) {
  const previous = pointer.liveCache;
  const history = previous?.removedOwnerTasks || [];
  if (pointer.includeTasks === false || !Array.isArray(liveCache.tasks)) {
    return history.length ? { ...liveCache, removedOwnerTasks: history } : liveCache;
  }
  const active = new Set(liveCache.tasks.map(task => task?.id));
  const removed = new Map();
  if (previous?.tasks && liveCache.sourceVersion > previous.sourceVersion) {
    const progress = new Map(pointer.completedOwnerTasks?.map(entry => [entry?.id, entry]));
    const subjects = new Map(previous.subjects?.map(subject => [subject?.id, subject?.name]));
    for (const task of previous.tasks) {
      if (!task?.id || active.has(task.id)) continue;
      const subject = subjects.get(task.subjectId || task.lessonRef?.subjectId);
      removed.set(task.id, markOwnerTask(taskSnapshot(task, subject), progress.get(task.id)));
    }
  }
  for (const task of history) {
    if (!active.has(task.id)) removed.set(task.id, task);
  }
  return removed.size ? { ...liveCache, removedOwnerTasks: [...removed.values()] } : liveCache;
}

// The follower's own progress replaces the owner's: an owner task is done only when the follower checked it.
function markOwnerTask(task, completion) {
  const { completedAt: _completedAt, completedDeadline: _completedDeadline, ...shared } = task;
  return {
    ...shared,
    fromLiveOwner: true,
    completed: !!completion,
    ...(completion?.completedAt && { completedAt: completion.completedAt }),
    ...(completion?.completedDeadline && { completedDeadline: completion.completedDeadline }),
  };
}

// Task rows are reused by object identity, so one owner revision with the same progress keeps the same tasks.
const NO_COMPLETIONS = [];
const markedOwnerTasks = new WeakMap();
function markOwnerTasks(cache, completions = NO_COMPLETIONS) {
  if (!markedOwnerTasks.has(cache)) markedOwnerTasks.set(cache, new WeakMap());
  const byProgress = markedOwnerTasks.get(cache);
  if (byProgress.has(completions)) return byProgress.get(completions);

  const done = new Map(completions.map(entry => [entry?.id, entry]));
  const tasks = cache.tasks.map(task => task && markOwnerTask(task, done.get(task.id)));
  const removed = (cache.removedOwnerTasks || []).map(task => {
    const mark = done.get(task.id);
    done.delete(task.id);
    return mark ? markOwnerTask(task, mark) : task;
  });
  for (const task of tasks) done.delete(task?.id);
  const remoteHistory = [];
  for (const entry of done.values()) {
    if (typeof entry?.text !== 'string' || !entry.text || !(cache.sourceVersion > entry.sourceVersion)) continue;
    remoteHistory.push(markOwnerTask({ id: entry.id, text: entry.text, date: entry.date }, entry));
  }
  const result = { tasks, removed, fullHistory: remoteHistory.length ? [...removed, ...remoteHistory] : removed };
  byProgress.set(completions, result);
  return result;
}

// A short label travels with a private check mark so a second device can still
// identify the task if it first loads the schedule after the deletion.
export function setLiveOwnerTaskCompleted(subscription, task, completion) {
  const kept = (subscription.completedOwnerTasks || []).filter(entry => entry?.id && entry.id !== task.id);
  if (!completion.completed) return { ...subscription, completedOwnerTasks: kept };
  if (kept.length >= MAX_COMPLETIONS) {
    const active = new Set(subscription.liveCache.tasks.map(item => item?.id));
    const oldestRemoved = kept.findIndex(entry => !active.has(entry.id));
    if (oldestRemoved >= 0) kept.splice(oldestRemoved, 1);
  }
  const snapshot = taskSnapshot(task);
  if (snapshot.text?.length > 96) snapshot.text = snapshot.text.slice(0, 95).replace(/[\uD800-\uDBFF]$/, '') + '…';
  return { ...subscription, completedOwnerTasks: [...kept, {
    ...snapshot,
    sourceVersion: subscription.liveCache?.sourceVersion ?? subscription.sourceVersion,
    completedAt: completion.completedAt,
    ...(Number.isFinite(completion.completedDeadline) && { completedDeadline: completion.completedDeadline }),
  }] };
}

// The owner's tasks come first and only their check mark is the follower's; the follower's own tasks follow them.
export function getLiveScheduleView(item) {
  if (!item?.liveCode) return item;
  const { liveCache, tasks = [], links = [], ...pointer } = item;
  // Do not acknowledge a new widget version while still displaying the previous revision.
  if (!liveCache) return { ...pointer, schedule: [], subjects: [], repeat: 1, version: 0, tasks, links };
  const { removedOwnerTasks: _history, ...shared } = liveCache;
  const current = liveCache.sourceVersion >= pointer.sourceVersion;
  const owner = pointer.includeTasks !== false && liveCache.tasks && markOwnerTasks(liveCache, pointer.completedOwnerTasks);
  const removed = current ? owner?.fullHistory : owner?.removed;
  return {
    ...pointer,
    ...shared,
    ...(removed?.length && { removedOwnerTasks: removed }),
    tasks: [...(owner?.tasks || []), ...tasks],
    links: [...(liveCache.links || []), ...links],
    version: current ? pointer.version : liveCache.version,
  };
}

export const isLiveOwnerTask = (schedule, task) => !!schedule?.liveCode && task?.fromLiveOwner === true;
