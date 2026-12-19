// A followed schedule is a subscription: the server writes the owner's part, and the
// follower writes only these fields: their own tasks, the links they use, and which of
// the owner's tasks they have done. The owner never sees any of them.
export const LIVE_OWN_FIELDS = ['tasks', 'links', 'completedOwnerTasks'];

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
const markOwnerTasks = (tasks, completions = NO_COMPLETIONS) => {
  if (!markedOwnerTasks.has(tasks)) markedOwnerTasks.set(tasks, new WeakMap());
  const byProgress = markedOwnerTasks.get(tasks);
  if (!byProgress.has(completions)) {
    const done = new Map(completions.map(entry => [entry?.id, entry]));
    byProgress.set(completions, tasks.map(task => task && markOwnerTask(task, done.get(task.id))));
  }
  return byProgress.get(completions);
};

// Completions of tasks the owner has since removed are dropped.
export function setLiveOwnerTaskCompleted(subscription, ownerTaskIds, completion) {
  const kept = (subscription.completedOwnerTasks || [])
    .filter(entry => entry?.id !== completion.id && ownerTaskIds.has(entry?.id));
  return { ...subscription, completedOwnerTasks: completion.completed ? [...kept, {
    id: completion.id,
    completedAt: completion.completedAt,
    ...(Number.isFinite(completion.completedDeadline) && { completedDeadline: completion.completedDeadline }),
  }] : kept };
}

// The owner's tasks come first and only their check mark is the follower's; the follower's own tasks follow them.
export function getLiveScheduleView(item) {
  if (!item?.liveCode) return item;
  const { liveCache, tasks = [], links = [], ...pointer } = item;
  // Do not acknowledge a new widget version while still displaying the previous revision.
  if (!liveCache) return { ...pointer, schedule: [], subjects: [], repeat: 1, version: 0, tasks, links };
  return {
    ...pointer,
    ...liveCache,
    tasks: [...(liveCache.tasks ? markOwnerTasks(liveCache.tasks, pointer.completedOwnerTasks) : []), ...tasks],
    links: [...(liveCache.links || []), ...links],
    version: liveCache.sourceVersion >= pointer.sourceVersion ? pointer.version : liveCache.version,
  };
}

export const isLiveOwnerTask = (schedule, task) => !!schedule?.liveCode && task?.fromLiveOwner === true;
