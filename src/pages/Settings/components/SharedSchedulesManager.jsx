import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { ArrowClockwise, Check, Copy, Eye, ShareNetwork } from 'phosphor-react-native';
import { useTimeFormat } from '../../../context/TimeFormatContext';
import { useScheduleData } from '../../../context/ScheduleProvider';
import useSharedScheduleActions from '../../../hooks/useSharedScheduleActions';
import useSharedScheduleClock from '../../../hooks/useSharedScheduleClock';
import { createSharedScheduleLink, getSharedScheduleStatus, getSharedScheduleTimestamp, getUserSharedSchedules } from '../../../services/shareService';
import SettingsScreenLayout from '../../../layouts/SettingsScreenLayout';
import { useSettingsPresentation } from '../../../layouts/SettingsPresentationContext';
import AppButton from '../../../components/ui/AppButton';
import IconButton from '../../../components/ui/IconButton';
import BlymLoader from '../../../components/ui/BlymLoader';
import useAppTheme from '../../../hooks/useAppTheme';
import { t, getLocale } from '../../../utils/i18n';

const EMPTY_LIST = [];
const PAGE_SIZE = 20;

const sharedListCache = {
  userId: null,
  items: null,
  inFlight: null,
  generation: 0,
  skipNextFocusRefresh: false,
  listeners: new Set(),
};

const isCurrentSharedList = (userId, generation) => (
  sharedListCache.userId === userId && sharedListCache.generation === generation
);

const notifySharedSchedulesListeners = () => {
  sharedListCache.listeners.forEach(listener => listener());
};

export const clearSharedSchedulesCache = () => {
  sharedListCache.userId = null;
  sharedListCache.items = null;
  sharedListCache.inFlight = null;
  sharedListCache.generation += 1;
  sharedListCache.skipNextFocusRefresh = false;
  notifySharedSchedulesListeners();
};

export const invalidateSharedSchedulesCache = (userId) => {
  if (userId && sharedListCache.userId !== userId) return;
  sharedListCache.items = null;
  sharedListCache.inFlight = null;
  sharedListCache.generation += 1;
  sharedListCache.skipNextFocusRefresh = false;
  notifySharedSchedulesListeners();
};

export const removeCachedSharedSchedule = (userId, code, { skipNextFocusRefresh = false } = {}) => {
  if (!userId || !code || sharedListCache.userId !== userId) return;
  if (Array.isArray(sharedListCache.items)) {
    const normalized = String(code).trim().toUpperCase();
    sharedListCache.items = sharedListCache.items.filter(
      item => String(item.id || '').trim().toUpperCase() !== normalized,
    );
    sharedListCache.inFlight = null;
    sharedListCache.generation += 1;
    if (skipNextFocusRefresh) sharedListCache.skipNextFocusRefresh = true;
    notifySharedSchedulesListeners();
    return;
  }
  if (sharedListCache.inFlight) {
    sharedListCache.inFlight = null;
    sharedListCache.generation += 1;
    notifySharedSchedulesListeners();
  }
};

const fetchUserSharedSchedules = (userId, { force = false } = {}) => {
  if (!userId) {
    clearSharedSchedulesCache();
    return Promise.resolve(EMPTY_LIST);
  }
  if (sharedListCache.userId !== userId) {
    sharedListCache.userId = userId;
    sharedListCache.items = null;
    sharedListCache.inFlight = null;
    sharedListCache.generation += 1;
    sharedListCache.skipNextFocusRefresh = false;
  }
  if (sharedListCache.inFlight) return sharedListCache.inFlight;
  if (!force && Array.isArray(sharedListCache.items)) {
    return Promise.resolve(sharedListCache.items);
  }

  const generation = sharedListCache.generation;
  const request = getUserSharedSchedules(userId).then(data => {
    if (isCurrentSharedList(userId, generation)) {
      sharedListCache.items = data;
      sharedListCache.inFlight = null;
      sharedListCache.skipNextFocusRefresh = false;
      notifySharedSchedulesListeners();
    }
    return data;
  }, error => {
    if (isCurrentSharedList(userId, generation)) {
      sharedListCache.inFlight = null;
    }
    throw error;
  });

  sharedListCache.inFlight = request;
  return request;
};

const formatRemaining = (expiresAt, now, lang) => {
  const minutes = Math.ceil((getSharedScheduleTimestamp(expiresAt) - now) / 60000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const units = days ? [['days', days], ['hours', hours]]
    : hours ? [['hours', hours], ['minutes', minutes % 60]] : [['minutes', minutes]];
  const time = units.filter(([, count], index) => index === 0 || count)
    .map(([unit, count]) => t('share.remaining_' + unit, lang, { count })).join(' ');
  return t('share.remaining', lang, { time });
};

export default function SharedSchedulesManager({ navigation, selectedCode, detailContent }) {
  const clock = useTimeFormat();
  const { user, lang, schedules = [] } = useScheduleData();
  const userId = user?.uid;
  const { split } = useSettingsPresentation();
  const { colors } = useAppTheme();
  const [result, setResult] = useState(() => (
    userId && sharedListCache.userId === userId && Array.isArray(sharedListCache.items)
      ? { userId, items: sharedListCache.items, loading: false, error: false }
      : { userId, items: EMPTY_LIST, loading: !!userId, error: false }
  ));
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState(0);
  const hasInitializedRef = useRef(false);
  const prevFocusKeyRef = useRef({ userId, attempt: 0 });
  const current = result.userId === userId;
  const items = current ? result.items : EMPTY_LIST;
  const now = useSharedScheduleClock(items);
  const actions = useSharedScheduleActions({ userId, lang, onDeleted: code => {
    removeCachedSharedSchedule(userId, code);
    setResult(previous => previous.userId === userId ? { ...previous, items: previous.items.filter(item => item.id !== code) } : previous);
  } });

  useEffect(() => {
    setPage(0);
    if (!userId || (sharedListCache.userId && sharedListCache.userId !== userId)) {
      clearSharedSchedulesCache();
    }
    if (!userId) return undefined;
    const syncFromCache = () => {
      if (sharedListCache.userId !== userId) return;
      if (Array.isArray(sharedListCache.items)) {
        setResult(previous => (
          previous.userId === userId && previous.items === sharedListCache.items && !previous.loading && !previous.error
            ? previous
            : { userId, items: sharedListCache.items, loading: false, error: false }
        ));
      } else {
        setAttempt(value => value + 1);
      }
    };
    sharedListCache.listeners.add(syncFromCache);
    return () => { sharedListCache.listeners.delete(syncFromCache); };
  }, [userId]);

  useFocusEffect(useCallback(() => {
    let active = true;
    const isUserChange = prevFocusKeyRef.current.userId !== userId;
    const isManualRefresh = prevFocusKeyRef.current.attempt !== attempt;
    const isRefocus = hasInitializedRef.current && !isUserChange && !isManualRefresh;
    prevFocusKeyRef.current = { userId, attempt };
    hasInitializedRef.current = true;

    if (!userId) {
      clearSharedSchedulesCache();
      setResult({ userId, items: EMPTY_LIST, loading: false, error: false });
      return;
    }
    if (isRefocus && sharedListCache.skipNextFocusRefresh && sharedListCache.userId === userId && Array.isArray(sharedListCache.items)) {
      sharedListCache.skipNextFocusRefresh = false;
      setResult({ userId, items: sharedListCache.items, loading: false, error: false });
      return;
    }
    const force = isManualRefresh || isRefocus;
    if (!force && sharedListCache.userId === userId && Array.isArray(sharedListCache.items) && !sharedListCache.inFlight) {
      setResult({ userId, items: sharedListCache.items, loading: false, error: false });
      return;
    }
    setResult(previous => ({ userId, items: previous.userId === userId ? previous.items : EMPTY_LIST, loading: true, error: false }));
    const request = fetchUserSharedSchedules(userId, { force });
    const generation = sharedListCache.generation;
    request.then(data => {
      if (active && isCurrentSharedList(userId, generation)) {
        setResult({ userId, items: data, loading: false, error: false });
      }
    }).catch(() => {
      if (active && isCurrentSharedList(userId, generation)) {
        setResult(previous => ({ ...previous, loading: false, error: true }));
      }
    });
    return () => { active = false; };
  }, [userId, attempt]));

  // Expired shares are hidden at once; Firestore TTL removes their documents later.
  const activeItems = items.filter(item => getSharedScheduleStatus(item, now) === 'active');
  const pageCount = Math.max(1, Math.ceil(activeItems.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const visibleItems = activeItems.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE)
    .map(item => item.live ? { ...item, scheduleName: schedules.find(source => source.id === item.scheduleId)?.name } : item);
  const loading = !current || result.loading;
  const counted = items.length > 0 || (!loading && !result.error);
  const dateLabel = value => {
    const timestamp = getSharedScheduleTimestamp(value);
    return timestamp === null ? t('share.manager_unknown_date', lang) : clock.dateTime(timestamp, getLocale(lang));
  };

  const selectShare = (code) => {
    if (detailContent) navigation.setParams({ code });
    else navigation.navigate('SharedScheduleDetails', { code });
  };

  // Beside an open share the list and the details scroll on their own, so a long share does not drag the list along.
  const panes = split && !!detailContent;
  const list = (
    <View style={styles.content}>
      <View style={styles.intro}>
        <View style={[styles.heroIcon, { backgroundColor: colors.accentColor + '18' }]}><ShareNetwork size={26} color={colors.accentTextColor} /></View>
        <View style={styles.introText}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.textColor }]}>{counted
            ? t('share.manager_summary', lang, { count: activeItems.length }) : t('settings.menu.shared_schedules.title', lang)}</Text>
          <Text style={[styles.meta, { color: colors.textColor2 }]}>{t('share.manager_hint', lang)}</Text>
        </View>
        <IconButton icon={ArrowClockwise} iconSize={22} iconColor={colors.accentTextColor} themeColors={colors}
          accessibilityLabel={t('share.manager_refresh', lang)} disabled={loading || !!actions.pending || !userId}
          loading={loading && items.length > 0} onPress={() => setAttempt(value => value + 1)} />
      </View>
      {!userId ? <Text style={[styles.empty, { color: colors.textColor2 }]}>{t('share.manager_account_required', lang)}</Text> : <>
        {current && result.error && <View style={styles.feedback}>
          <Text accessibilityRole="alert" style={[styles.meta, { color: colors.dangerColor }]}>{t('share.manager_load_failed', lang)}</Text>
          <AppButton variant="ghost" themeColors={colors} label={t('common.retry', lang)} disabled={loading}
            onPress={() => setAttempt(value => value + 1)} />
        </View>}
        {loading && !items.length ? <View accessibilityRole="progressbar" accessibilityLabel={t('schedule.loading', lang)} style={styles.empty}><BlymLoader /></View>
          : !activeItems.length && !result.error ? <View style={styles.empty}>
            <Text style={[styles.emptyTitle, { color: colors.textColor }]}>{t('share.manager_empty', lang)}</Text>
            <Text style={[styles.meta, styles.emptyHint, { color: colors.textColor2 }]}>{t('share.manager_empty_hint', lang)}</Text>
          </View> : split ? (
            <View accessibilityRole="table" style={styles.table}>
              <View accessibilityRole="row" style={[styles.tableRow, styles.tableHead]}>
                <View style={styles.headCells}>
                <Text accessibilityRole="columnheader" style={[styles.headCell, styles.nameCell, { color: colors.textColor2 }]}>{t('settings.layer.file_name', lang)}</Text>
                {!detailContent && <Text accessibilityRole="columnheader" style={[styles.headCell, styles.codeCell, { color: colors.textColor2 }]}>{t('share.code_label', lang)}</Text>}
                <Text accessibilityRole="columnheader" style={[styles.headCell, styles.expiresCell, { color: colors.textColor2 }]}>{t('share.manager_expires', lang)}</Text>
                </View>
                <View style={styles.actionCell} />
              </View>
              {visibleItems.map(item => {
                const selected = item.id === selectedCode;
                const name = item.scheduleName || t('share.open_title', lang);
                const copied = actions.copied?.code === item.id && actions.copied.action === 'link';
                return <View key={item.id} accessibilityRole="row" style={[styles.tableRow, styles.bodyRow, { borderColor: selected ? colors.accentColor : colors.borderColor }]}>
                  <Pressable accessibilityRole="button" aria-current={selected ? 'true' : undefined} onPress={() => selectShare(item.id)}
                    style={({ hovered, pressed }) => [styles.rowMain, {
                      backgroundColor: selected ? colors.accentColor + '18' : hovered || pressed ? colors.backgroundColor3 : colors.backgroundColor2,
                    }]}>
                    <View accessibilityRole="cell" style={styles.nameCell}>
                      <Text numberOfLines={2} style={[styles.rowName, { color: colors.textColor }]}>{name}</Text>
                    </View>
                    {!detailContent && <Text accessibilityRole="cell" numberOfLines={1} selectable style={[styles.rowCode, styles.codeCell, { color: colors.textColor }]}>{item.id}</Text>}
                    <View accessibilityRole="cell" style={styles.expiresCell}>
                      {!item.live && <Text style={[styles.rowText, { color: colors.textColor }]}>{dateLabel(item.expiresAt)}</Text>}
                      <Text style={[styles.rowHint, { color: colors.accentTextColor }]}>{item.live ? t('share.live_tab', lang) : formatRemaining(item.expiresAt, now, lang)}</Text>
                    </View>
                  </Pressable>
                  <View style={[styles.actionCell, { backgroundColor: selected ? colors.accentColor + '18' : colors.backgroundColor2 }]}>
                    <IconButton icon={copied ? Check : Copy} iconSize={20} iconColor={copied ? colors.accentTextColor : colors.textColor2} themeColors={colors}
                      accessibilityLabel={t(copied ? 'common.copied' : 'share.copy_link', lang) + ': ' + name}
                      disabled={!!actions.pending} loading={actions.pending?.code === item.id} onPress={() => actions.copyLink(item)} />
                  </View>
                </View>;
              })}
            </View>
          ) : visibleItems.map(item => {
            const name = item.scheduleName || t('share.open_title', lang);
            const copied = actions.copied?.code === item.id && actions.copied.action === 'link';
            const CopyIcon = copied ? Check : Copy;
            return <View key={item.id} style={[styles.card, { backgroundColor: colors.backgroundColor2, borderColor: colors.borderColor }]}>
              <View style={styles.cardHeader}>
                <Text style={[styles.name, { color: colors.textColor }]} numberOfLines={2}>{name}</Text>
                <View style={[styles.badge, { backgroundColor: colors.accentColor + '18' }]}>
                  <Text style={[styles.status, { color: colors.accentTextColor }]}>{item.live ? t('share.live_tab', lang) : formatRemaining(item.expiresAt, now, lang)}</Text>
                </View>
              </View>
              <Text selectable style={[styles.url, { color: colors.accentTextColor }]}>{createSharedScheduleLink(item.id)}</Text>
              <View style={styles.dates}>
                <Text style={[styles.meta, { color: colors.textColor2 }]}>{item.live ? t(item.allowTasks ? 'share.live_with_tasks' : 'share.live_classes', lang) : t('share.manager_expires', lang) + ': ' + dateLabel(item.expiresAt)}</Text>
                <Text style={[styles.meta, { color: colors.textColor2 }]}>{t('share.code_label', lang)}: {item.id}</Text>
              </View>
              {actions.error?.code === item.id && <Text accessibilityRole="alert" style={[styles.meta, { color: colors.dangerColor }]}>{t(actions.error.key, lang)}</Text>}
              <View style={[styles.buttons, { borderColor: colors.borderColor }]}>
                <AppButton variant="secondary" icon={Eye} themeColors={colors} label={t('share.manager_details', lang)}
                  accessibilityLabel={t('share.manager_details', lang) + ': ' + name} disabled={!!actions.pending}
                  style={styles.button} onPress={() => navigation.navigate('SharedScheduleDetails', { code: item.id })} />
                <AppButton icon={CopyIcon} themeColors={colors} label={t(copied ? 'common.copied' : 'share.copy_link', lang)}
                  accessibilityLabel={t('share.copy_link', lang) + ': ' + name} accessibilityLiveRegion="polite"
                  disabled={!!actions.pending} loading={actions.pending?.code === item.id} style={styles.button} onPress={() => actions.copyLink(item)} />
              </View>
            </View>;
          })}
        {pageCount > 1 && <View style={styles.pagination}>
          <AppButton variant="ghost" themeColors={colors} label={t('share.manager_previous', lang)}
            disabled={currentPage === 0} onPress={() => setPage(currentPage - 1)} />
          <Text style={[styles.meta, { color: colors.textColor2 }]}>{t('share.manager_page', lang, { current: currentPage + 1, total: pageCount })}</Text>
          <AppButton variant="ghost" themeColors={colors} label={t('share.manager_next', lang)}
            disabled={currentPage === pageCount - 1} onPress={() => setPage(currentPage + 1)} />
        </View>}
      </>}
    </View>
  );

  return <SettingsScreenLayout title={t('settings.menu.shared_schedules.title', lang)} wideContent panes={panes}>
    {panes ? <View style={styles.split}>
      <ScrollView style={styles.listPane} contentContainerStyle={styles.paneContent}>{list}</ScrollView>
      <ScrollView style={[styles.detail, { borderColor: colors.borderColor }]} contentContainerStyle={styles.paneContent}>{detailContent}</ScrollView>
    </View> : list}
  </SettingsScreenLayout>;
}

const styles = StyleSheet.create({
  split: { flex: 1, flexDirection: 'row' },
  paneContent: { paddingTop: 20, paddingBottom: 24 },
  listPane: { width: '38%', minWidth: 340, maxWidth: 440, flexGrow: 0, flexShrink: 0 },
  detail: { flex: 1, minWidth: 0, borderLeftWidth: StyleSheet.hairlineWidth },
  table: { gap: 8 },
  tableRow: { flexDirection: 'row', alignItems: 'stretch' },
  tableHead: { paddingHorizontal: 1 },
  headCells: { flex: 1, minWidth: 0, flexDirection: 'row', gap: 12, paddingHorizontal: 16 },
  headCell: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.4 },
  bodyRow: { minHeight: 64, borderWidth: 1, borderRadius: 14, overflow: 'hidden' },
  rowMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  nameCell: { flex: 3, minWidth: 0 },
  codeCell: { flex: 2, minWidth: 0 },
  expiresCell: { flex: 2, minWidth: 0, gap: 2 },
  actionCell: { width: 56, alignItems: 'center', justifyContent: 'center' },
  rowName: { fontSize: 15, fontWeight: '700', lineHeight: 21 },
  rowCode: { fontSize: 14, fontWeight: '600', letterSpacing: 0.5 },
  rowText: { fontSize: 14 },
  rowHint: { fontSize: 12, fontWeight: '600' },
  content: { width: '100%', padding: 16, gap: 20 },
  intro: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  heroIcon: { width: 48, height: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  introText: { flex: 1, minWidth: 0, gap: 6 },
  title: { fontSize: 20, fontWeight: '700', lineHeight: 27 },
  meta: { fontSize: 13, lineHeight: 20 },
  feedback: { gap: 8, padding: 16 },
  empty: { alignItems: 'center', paddingVertical: 48, gap: 12 },
  emptyTitle: { fontSize: 17, fontWeight: '600', textAlign: 'center' },
  emptyHint: { textAlign: 'center' },
  card: { borderRadius: 18, borderWidth: 1, padding: 18, gap: 14 },
  cardHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' },
  name: { flex: 1, minWidth: 130, fontSize: 18, fontWeight: '700', lineHeight: 25 },
  badge: { borderRadius: 8, paddingHorizontal: 9, paddingVertical: 5 },
  status: { fontSize: 12, fontWeight: '600' },
  url: { fontSize: 13, lineHeight: 21 },
  dates: { gap: 4 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 14 },
  button: { flex: 1, minWidth: 130 },
  pagination: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
});
