import { requireOptionalNativeModule } from 'expo';
import { buildWidgetCycle } from './widgetCycle';
import { isSyncEntityDirty } from '../utils/scheduleSync';

const APP_GROUP = 'group.com.artomk.planit.widgets';
const SNAPSHOT_KEY = 'schedule.v1';
const projectId = process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
const native = requireOptionalNativeModule('PlanItWidget');
let generation = 0;
let registration;
let lastSuccess;

export async function syncWidgetAccess() {
  if (!native || !projectId) return;
  const { auth } = require('../config/firebase');
  const user = auth.currentUser;
  if (!user?.emailVerified) return;
  const scope = native.accountScope(projectId, user.uid);
  if (lastSuccess?.scope === scope && Date.now() - lastSuccess.at < 86400000) return;
  if (registration?.scope === scope) return registration.promise;
  const current = generation;
  const isCurrent = () => current === generation && auth.currentUser === user;
  const run = async () => {
    const { getDeviceId } = require('../utils/deviceService');
    const [idToken, deviceId] = await Promise.all([user.getIdToken(), getDeviceId()]);
    if (!isCurrent()) return;
    const keyHash = native.prepareAccess(projectId, user.uid, deviceId);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(`https://europe-west1-${projectId}.cloudfunctions.net/iosWidgetCloud`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'register', deviceId, keyHash }),
        signal: controller.signal,
      });
      if (!isCurrent()) return;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      lastSuccess = { scope, at: Date.now() };
      native.accessReady(scope);
    } finally {
      clearTimeout(timeout);
    }
  };
  const promise = run().catch(error => {
    console.warn('iOS widget registration failed:', error?.code || error?.message);
  }).finally(() => {
    if (registration?.promise === promise) registration = null;
  });
  registration = { scope, promise };
  return promise;
}

const cycleCache = new WeakMap();

function cycleFor(schedule, lang) {
  const cached = cycleCache.get(schedule);
  if (cached && cached.lang === lang) return cached.cycle;
  const cycle = buildWidgetCycle(schedule, lang);
  cycleCache.set(schedule, { lang, cycle });
  return cycle;
}

export function publishWidgetSchedule(schedule, lang, schedules = [], userId = null, is24Hour = true, presentation) {
  if (!requireOptionalNativeModule('ExtensionStorage')) return;

  const { ExtensionStorage } = require('@bacons/apple-targets');
  const storage = new ExtensionStorage(APP_GROUP);
  const scope = native && userId && projectId ? native.accountScope(projectId, userId) : undefined;
  if (native && !userId) {
    generation++;
    registration = null;
    lastSuccess = null;
    native.clearAccess();
  }
  const display = item => {
    const cycle = {
      ...cycleFor(item, lang), is24Hour, autoSelectDay: presentation?.autoSelectDay,
      widgetStyle: presentation?.style, assistant: presentation?.assistant,
    };
    return scope && !isSyncEntityDirty(item) && Number(item.version) > 0
      ? { ...cycle, cloudVersion: Number(item.version) } : cycle;
  };
  let snapshot = null;
  if (schedule?.id && !schedule.isDeleted) {
    // Keep the active cycle at the root so existing widgets can still read it.
    const alternatives = schedules
      .filter(other => other?.id && !other.isDeleted && other.id !== schedule.id)
      .map(display);
    snapshot = JSON.stringify({ ...display(schedule), alternatives, cloudScope: scope, study: presentation?.study });
  }
  if (storage.get(SNAPSHOT_KEY) === snapshot) return;
  if (snapshot) storage.set(SNAPSHOT_KEY, snapshot);
  else storage.remove(SNAPSHOT_KEY);
  ExtensionStorage.reloadWidget();
}

// Share only the display projection with WidgetKit. Never replace the app's local edit snapshot.
export function publishCloudCycle(schedule, userId, lang) {
  if (!native || !projectId || !requireOptionalNativeModule('ExtensionStorage')) return;
  const { ExtensionStorage } = require('@bacons/apple-targets');
  const storage = new ExtensionStorage(APP_GROUP);
  const root = JSON.parse(storage.get(SNAPSHOT_KEY) || 'null');
  const scope = native.accountScope(projectId, userId);
  if (root?.cloudScope !== scope || !root.cloudVersion || root.scheduleId !== schedule.id
    || !(schedule.version > root.cloudVersion)) return;
  const key = `widget.remote.${scope}.${root.locale}.${schedule.id}`;
  const remote = JSON.parse(storage.get(key) || 'null');
  if (remote?.version > schedule.version) return;
  // WidgetKit can fetch a legacy projection before the reminder subscription catches up.
  const sameVersion = remote?.version === schedule.version;
  if (sameVersion && (remote.deleted || !remote.cycle || remote.cycle.dateLessons || !schedule.dateLessons?.length)) return;
  const cycle = cycleFor(schedule, lang);
  if (root.locale !== cycle.locale || (sameVersion && !cycle.dateLessons)) return;
  storage.set(key, { version: schedule.version, cycle });
  ExtensionStorage.reloadWidget('PlanItAgenda');
}
