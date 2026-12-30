import { isRunningInExpoGo } from 'expo';
import { NativeModules, Platform, TurboModuleRegistry } from 'react-native';
import {
  cancelWidgetRefresh,
  getScheduleWidgetSnapshot,
  readWidgetState,
  scheduleNextWidgetRefresh,
  SCHEDULE_WIDGET_NAME,
} from './widgetCore';

const getNativeRenderer = () => (
  Platform.OS === 'android' && !isRunningInExpoGo() ? NativeModules.ScheduleWidget : null
);

const READ_FAILURE_RETRY_MS = 60 * 1000;

export async function getScheduleWidgetInfos() {
  if (!getNativeRenderer()?.render || !TurboModuleRegistry.get('AndroidWidget')?.getWidgetInfo) return null;
  const { getWidgetInfo } = require('react-native-android-widget');
  return getWidgetInfo(SCHEDULE_WIDGET_NAME);
}

export async function renderScheduleWidgetTask(widgetInfo) {
  const renderer = getNativeRenderer();
  if (!renderer?.render) return null;

  const model = await getScheduleWidgetSnapshot(new Date());
  if (!model) {
    scheduleNextWidgetRefresh(Date.now() + READ_FAILURE_RETRY_MS);
    return null;
  }
  await renderer.render(widgetInfo.widgetId, JSON.stringify(model));
  scheduleNextWidgetRefresh(model.nextRefreshAt);
  return model;
}

export async function refreshScheduleWidgets() {
  const widgetInfos = await getScheduleWidgetInfos();
  if (!widgetInfos) return;
  if (widgetInfos.length === 0) {
    cancelWidgetRefresh();
    return;
  }

  // One storage read and one clock snapshot keep every instance consistent.
  const state = await readWidgetState();
  if (state.failed) {
    scheduleNextWidgetRefresh(Date.now() + READ_FAILURE_RETRY_MS);
    return;
  }
  const now = new Date();
  const model = await getScheduleWidgetSnapshot(now, state);
  const renderer = getNativeRenderer();
  const serialized = JSON.stringify(model);
  await Promise.all(widgetInfos.map(({ widgetId }) => renderer.render(widgetId, serialized)));

  scheduleNextWidgetRefresh(model.nextRefreshAt);
}
