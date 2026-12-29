import { sendDevicePush } from './devicePush.js';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getFunctions } from 'firebase-admin/functions';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onTaskDispatched } from 'firebase-functions/v2/tasks';
import { deliverAndroidWidgets, eventOrder } from './widgetSync.js';
import { checkLiveClass, enqueueLiveCheck } from './liveClassPush.js';
import { deliverIosWidgets } from './iosWidgetPush.js';

const region = 'europe-west1';
const trigger = { region, retry: true, maxInstances: 10, timeoutSeconds: 60 };
const windowSeconds = 15;
const maxAge = 15 * 60 * 1000;
const hash = value => createHash('sha256').update(value).digest('hex');
const channels = ['widget', 'lessons', 'summary', 'live'];
const changed = (before, after, keys) => keys.some(key => !isDeepStrictEqual(before[key], after[key]));

function classChannels(before, after) {
  if (!before || !after || !!before.isDeleted !== !!after.isDeleted) return channels;
  if (after.isDeleted) return [];
  if (changed(before, after, ['repeat', 'starting_week', 'start_time', 'duration', 'breaks', 'slotDurations', 'dateLessons'])) {
    return channels;
  }
  const result = new Set();
  const add = (...keys) => keys.forEach(key => result.add(key));
  if (changed(before, after, ['name', 'nameKey'])) add('widget', 'label');
  if (changed(before, after, ['shortName', 'teachers'])) add('widget');
  if (changed(before, after, ['gradients', 'colors', 'color', 'gradient'])) add('live', 'widget');
  if (changed(before, after, ['reminder'])) add('lessons');
  const days = before.schedule || [];
  const nextDays = after.schedule || [];
  if (days.length !== nextDays.length) return channels;
  for (let day = 0; day < days.length; day++) {
    const left = days[day] || {};
    const right = nextDays[day] || {};
    for (const week of new Set([...Object.keys(left), ...Object.keys(right)])) {
      if (!/^week\d+$/.test(week)) continue;
      const slots = left[week] || [];
      const nextSlots = right[week] || [];
      if (slots.length !== nextSlots.length) return channels;
      for (let i = 0; i < slots.length; i++) {
        const a = slots[i];
        const b = nextSlots[i];
        if (isDeepStrictEqual(a, b)) continue;
        if (!a || !b || typeof a !== 'object' || typeof b !== 'object'
          || changed(a, b, ['id', 'subject', 'subjectId', 'name', 'timeMode', 'slotNumber', 'start', 'end',
            'startTime', 'endTime', 'duration', 'time'])) return channels;
        if (changed(a, b, ['color', 'gradient', 'icon'])) add('widget', 'live');
        if (changed(a, b, ['building', 'room', 'cabinet'])) add('widget', 'lessons', 'live');
        if (changed(a, b, ['teacher', 'teacherName', 'teachers', 'teacherId', 'type', 'note', 'notes', 'info'])) add('widget');
      }
    }
  }
  const subjects = before.subjects || [];
  const next = after.subjects || [];
  if (subjects.length !== next.length) return channels;
  for (let i = 0; i < subjects.length; i++) {
    const left = subjects[i] || {};
    const right = next[i] || {};
    if (changed(left, right, ['id', 'name'])) return channels;
    if (changed(left, right, ['reminder'])) add('lessons');
    if (changed(left, right, ['color', 'typeColor', 'colorGradient', 'gradient', 'icon', 'picture', 'pattern'])) add('widget', 'live');
    if (changed(left, right, ['room', 'building', 'cabinet'])) add('widget', 'lessons', 'live');
    if (changed(left, right, ['teacher', 'teachers', 'type'])) add('widget');
  }
  return [...result];
}

function taskReminders(schedule) {
  if (schedule?.isDeleted || !Array.isArray(schedule?.tasks)) return [];
  return schedule.tasks.filter(item => item?.id && !item.isDeleted && !item.completed
    && Array.isArray(item.reminderMinutes) && item.reminderMinutes.length)
    .map(({ id, text, lessonRef, reminderMinutes }) => ({ id, text, lessonRef, reminderMinutes }));
}

export function scheduleChannels(before, after) {
  if (before?.liveCode || after?.liveCode) return [...channels, 'tasks', 'label'];
  const affected = classChannels(before, after);
  const next = taskReminders(after);
  // A change to class times can move a linked deadline without modifying the task itself.
  return (next.length && affected.includes('lessons')) || !isDeepStrictEqual(taskReminders(before), next)
    ? [...affected, 'tasks'] : affected;
}

function planReminders(settings) {
  const plan = settings?.weeklyPlan;
  if (plan?.options?.remind !== true || !Array.isArray(plan.blocks)) return [];
  return plan.blocks.filter(block => block?.key && !block.done)
    .map(({ key, start, end }) => ({ key, start, end }));
}

function mergeChange(changes, incoming) {
  const previous = changes.find(change => change.id === incoming.id);
  if (!previous) return [...changes, incoming];
  const merged = {
    id: incoming.id,
    version: Math.max(previous.version, incoming.version),
    channels: [...new Set([...previous.channels, ...incoming.channels])],
  };
  return changes.map(change => change === previous ? merged : change);
}

// Commit the changes before enqueueing. A retried trigger can repair an interrupted enqueue.
async function queueChange(event, affected) {
  if (!affected.length || Date.now() - Date.parse(event.time) >= maxAge) return;
  const { userId, scheduleId } = event.params;
  const db = getFirestore();
  const ref = db.doc(`users/${userId}/_internalScheduleSync/pending`);
  const version = Number(event.data.after.data()?.version) || (Number(event.data.before.data()?.version) || 0) + 1;
  const eventKey = hash(userId + '/' + event.id);
  const order = eventOrder(event);
  const batch = await db.runTransaction(async tx => {
    const [pending, deleted] = await tx.getAll(ref, db.doc('deleted_accounts/' + userId));
    if (deleted.exists) return null;
    const old = pending.data();
    const recent = old?.recent || [];
    if (recent.includes(eventKey)) return old.key === eventKey ? old : null;
    const current = old?.key && Date.now() - old.createdAt < maxAge ? old : {
      key: eventKey, createdAt: Date.now(), changes: [], order,
      expiresAt: Timestamp.fromMillis(Date.now() + 86400000),
    };
    const changes = mergeChange(current.changes, { id: scheduleId ?? null, version, channels: affected });
    tx.set(ref, {
      ...current, changes, order: order > current.order ? order : current.order,
      recent: [...recent.slice(-127), eventKey],
    });
    return current.key === eventKey ? current : null;
  });
  if (!batch) return;
  const queue = getFunctions().taskQueue(`locations/${region}/functions/dispatchScheduleSync`);
  try {
    await queue.enqueue({ userId, key: batch.key }, {
      id: batch.key, scheduleTime: new Date(batch.createdAt + windowSeconds * 1000),
    });
  } catch (error) {
    if (error.code !== 'functions/task-already-exists') throw error;
  }
}

export const syncScheduleWidgets = onDocumentWritten({
  ...trigger, document: 'users/{userId}/schedules/{scheduleId}',
}, event => queueChange(event, scheduleChannels(event.data.before.data(), event.data.after.data())));

export const syncScheduleSettings = onDocumentWritten({
  ...trigger, document: 'users/{userId}/global/settings',
}, event => {
  const previous = event.data.before.data();
  const next = event.data.after.data();
  const before = previous?.notificationPreferences;
  const after = next?.notificationPreferences;
  if (changed(before || {}, after || {}, ['defaultReminderMinutes', 'dailySummary', 'hybrid'])
    || changed(before?.pushByType || {}, after?.pushByType || {}, ['lesson_reminder', 'daily_summary', 'live_class'])) {
    return queueChange(event, ['settings']);
  }
  if (before?.pushByType?.task_reminder !== after?.pushByType?.task_reminder
    || !isDeepStrictEqual(planReminders(previous), planReminders(next))) {
    return queueChange(event, ['tasks']);
  }
});

export function syncMessage(userId, device, changes) {
  const sub = device.scheduleSync;
  if (!sub?.scheduleId || !/^(Expo|Exponent)PushToken\[[\w-]+\]$/.test(device.expoPushToken)) return null;
  const settings = changes.find(change => change.id === null && change.version > sub.settingsVersion
    && (!change.channels?.includes('tasks') || change.channels.includes('settings') || Object.hasOwn(sub, 'tasks')));
  const schedule = changes.find(change => {
    if (!change.id) return false;
    const active = change.id === sub.scheduleId;
    const selected = sub.versions && (sub.allSchedules || Object.hasOwn(sub.versions, change.id));
    if (!active && !selected) return false;
    const applied = active ? sub.version : sub.versions[change.id];
    if (change.version <= (Number.isSafeInteger(applied) ? applied : 0)) return false;
    return change.channels.some(channel => sub[channel] === true)
      || (sub.versions && change.channels.includes('label') && (sub.lessons || sub.summary || sub.live));
  });
  const widget = device.platform?.toLowerCase() === 'android' && changes.find(change =>
    change.id === device.widgetScheduleId && change.channels.includes('widget')
    && (change.id !== sub.scheduleId || change.version > sub.version));
  if (!settings && !schedule && !widget) return null;
  return {
    to: device.expoPushToken, contentAvailable: true, priority: 'normal', ttl: 3600,
    data: {
      type: 'schedule_sync', userId,
      ...(schedule || settings ? { scheduleId: schedule?.id || sub.scheduleId, version: schedule?.version || 0 } : {}),
      ...(settings ? { settingsVersion: settings.version } : {}),
      ...(widget ? { widgetId: widget.id, widgetVersion: widget.version } : {}),
    },
  };
}

async function dispatch(userId, key) {
  if (typeof userId !== 'string' || !userId || userId.includes('/') || !/^[a-f0-9]{64}$/.test(key)) {
    throw new Error('Invalid schedule batch');
  }
  const db = getFirestore();
  const jobs = db.collection(`users/${userId}/_internalScheduleSync`);
  const pending = jobs.doc('pending');
  const active = jobs.doc(key);
  // Freeze this batch for retries. A concurrent edit starts another window.
  const batch = await db.runTransaction(async tx => {
    const [stored, next, deleted] = await tx.getAll(active, pending, db.doc('deleted_accounts/' + userId));
    if (deleted.exists) return null;
    if (stored.exists) return stored.data();
    if (next.data()?.key !== key) return null;
    tx.set(active, next.data());
    tx.set(pending, { recent: next.data().recent, expiresAt: next.data().expiresAt });
    return next.data();
  });
  if (!batch) return;
  if (Date.now() - batch.createdAt >= maxAge) return active.delete();
  const devices = await db.collection(`users/${userId}/devices`).where('status', '==', 'active')
    .select('platform', 'scheduleSync', 'widgetScheduleId', 'widgetPushToken', 'expoPushToken').get();
  const work = [];
  const sent = new Set(batch.sent || []);
  for (const snapshot of devices.docs) {
    const device = snapshot.data();
    const sub = device.scheduleSync;
    if (sub?.live && ['ios', 'ipados'].includes(device.platform?.toLowerCase())
      && batch.changes.some(change => change.channels.includes('settings') || (
        (change.id === sub.scheduleId || sub.allSchedules || Object.hasOwn(sub.versions || {}, change.id))
        && (change.channels.includes('live') || change.channels.includes('label')
          || (sub.lessons && change.channels.includes('lessons')))))) {
      work.push(enqueueLiveCheck(userId, snapshot.id));
    }
    const message = syncMessage(userId, device, batch.changes);
    if (!message) continue;
    const receipt = hash(message.to);
    if (sent.has(receipt)) continue;
    sent.add(receipt);
    work.push(sendDevicePush(snapshot, message).then(() => active.update({ sent: FieldValue.arrayUnion(receipt) })));
  }
  const widgets = batch.changes.filter(change => change.id && change.channels.includes('widget'));
  if (widgets.length) {
    const fallback = devices.docs.filter(snapshot => {
      const device = snapshot.data();
      return device.widgetPushToken && !sent.has(hash(device.expoPushToken || ''))
        && !(device.scheduleSync?.scheduleId === device.widgetScheduleId
          && widgets.some(item => item.id === device.widgetScheduleId && item.version <= device.scheduleSync.version));
    });
    for (const change of widgets) {
      if (fallback.some(snapshot => snapshot.data().widgetScheduleId === change.id)) {
        work.push(deliverAndroidWidgets(userId, change.id, change.version, batch, fallback));
      }
    }
    if (devices.docs.some(doc => ['ios', 'ipados'].includes(doc.data().platform?.toLowerCase()))) {
      work.push(deliverIosWidgets(userId, widgets, key));
    }
  }
  const results = await Promise.allSettled(work);
  const failure = results.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
  await active.delete();
}

export const dispatchScheduleSync = onTaskDispatched({
  region, invoker: 'private', secrets: ['WIDGET_APNS'], maxInstances: 10, timeoutSeconds: 120,
  retryConfig: { maxAttempts: 6, minBackoffSeconds: 10, maxBackoffSeconds: 120 },
}, request => request.data.deviceId
  ? checkLiveClass(request.data, sendDevicePush)
  : dispatch(request.data.userId, request.data.key));
