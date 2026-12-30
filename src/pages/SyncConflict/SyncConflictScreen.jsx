import React, { useEffect, useRef, useState } from 'react';
import { BackHandler, View, Text, StyleSheet, ScrollView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GitBranch, DeviceMobile, CloudArrowDown, Copy } from 'phosphor-react-native';
import { useTimeFormat } from '../../context/TimeFormatContext';
import useAppTheme from '../../hooks/useAppTheme';
import AppBlur from '../../components/ui/AppBlur';
import AppButton from '../../components/ui/AppButton';
import BottomSheet, { SheetScrollView } from '../../components/ui/BottomSheet';
import SectionLabel from '../../components/ui/SectionLabel';
import { RADIUS, SPACE, SURFACE, TYPE } from '../../config/uiTokens';
import useWindowClass from '../../hooks/useWindowClass';
import { hasScheduleDataChanged } from '../../utils/scheduleDataFingerprint';
import { getLiveScheduleView } from '../../utils/liveScheduleData';
import { getScheduleDisplayName } from '../../utils/scheduleDisplay';
import { t } from '../../utils/i18n';
import { useAppDialog } from '../../context/AppDialogContext';

const countClasses = schedule => (schedule?.schedule || []).reduce((count, day) => (
  count + Object.values(day || {}).flat().filter(Boolean).length
), 0);

const destinationName = (schedule, lang) => getScheduleDisplayName(getLiveScheduleView(schedule), lang);

function ConflictComparison({ conflict, colors, lang, compact }) {
  const clock = useTimeFormat();
  const { local, cloud, kind } = conflict;
  const locale = t('locale', lang);
  const number = value => new Intl.NumberFormat(locale).format(value);
  const date = value => Number(value) > 0 ? clock.dateTime(Number(value), locale) : '—';
  const settings = ({ fileLibrary, lastModified, lastSynced, version, baseVersion, ...rest } = {}) => rest;
  const rows = kind === 'global' ? [
    ['sync_conflict.settings', settings, () => null],
    ['attachments.title', value => value.fileLibrary, value => number(value.fileLibrary?.length || 0)],
  ] : [
    ['common.schedule_name', value => value.name, value => value.name || t('common.untitled', lang)],
    ['sync_conflict.classes', value => value.schedule, value => number(countClasses(value))],
    ['schedule.lesson_editor.subjects', value => value.subjects, value => number(value.subjects?.length || 0)],
    ['sync_conflict.timing', value => [value.repeat, value.starting_week, value.start_time, value.duration, value.breaks, value.slotDurations],
      value => clock.time(value.start_time) || '—'],
    ['sync_conflict.tasks', value => value.tasks, value => number(value.tasks?.length || 0)],
    ['sync_conflict.class_details', value => [value.teachers, value.links, value.gradients], () => null],
  ];
  const differences = rows.filter(([, getValue]) => hasScheduleDataChanged(getValue(local || {}), getValue(cloud || {})));
  return (
    <View style={[styles.comparison, compact && styles.compactComparison]}>
      {[[local, 'sync_conflict.this_device'], [cloud, 'sync_conflict.in_cloud']].map(([copy, label]) => (
        <View key={label} style={[styles.copy, !compact && styles.wideCopy, { borderColor: colors.borderColor, backgroundColor: colors.backgroundColor }]}>
          {compact
            ? <Text style={[TYPE.label, { color: colors.textColor }]}>{t(label, lang)}</Text>
            : <SectionLabel themeColors={colors}>{t(label, lang)}</SectionLabel>}
          {!copy || copy.isDeleted ? (
            <Text style={{ color: colors.textColor2 }}>{t('sync_conflict.deleted_copy', lang)}</Text>
          ) : kind === 'task-move' ? (
            <>
              <Text style={[TYPE.label, { color: colors.textColor }]}>{destinationName(copy, lang)}</Text>
              <Text style={{ color: colors.textColor2 }}>{copy.tasks.find(task => task.id === conflict.taskId)?.text}</Text>
            </>
          ) : (
            <>
              <Text style={{ color: colors.textColor2 }}>{t('sync_conflict.modified', lang, { date: date(copy.lastModified) })}</Text>
              {(compact ? differences : rows).map(row => {
                const [key, , format] = row;
                const differs = differences.includes(row);
                const value = format(copy);
                return (
                  <View key={key} style={[styles.comparisonRow, differs && { backgroundColor: colors.accentColorLight }]}>
                    <Text style={{ color: colors.textColor2 }}>{t(key, lang)}</Text>
                    {(value !== null || differs) && <Text style={[styles.comparisonValue, { color: colors.textColor }]}>
                      {[value, differs ? t('sync_conflict.differs', lang) : null].filter(Boolean).join(' · ')}
                    </Text>}
                  </View>
                );
              })}
            </>
          )}
        </View>
      ))}
    </View>
  );
}

// The note under each choice states what it overwrites, so it stays visible beside the button.
function ConflictAction({ icon, title, subtitle, variant, haptic, disabled, onPress, colors, style }) {
  return (
    <View style={[styles.action, style]}>
      <AppButton
        label={title}
        icon={icon}
        variant={variant}
        themeColors={colors}
        size="lg"
        fullWidth
        haptic={haptic}
        disabled={disabled}
        onPress={onPress}
      />
      <Text style={[styles.actionNote, { color: colors.textColor2 }]}>{subtitle}</Text>
    </View>
  );
}

export default function SyncConflictScreen({
  conflictQueue, 
  handleResolveConflict, 
  lang = 'uk' 
}) {
  const { colors } = useAppTheme();
  const dialog = useAppDialog();
  const insets = useSafeAreaInsets();
  const { windowClass, isShort, supportsWideLayout } = useWindowClass();
  const wide = !isShort && ['expanded', 'large', 'xlarge'].includes(windowClass);
  const dialogPresentation = wide && supportsWideLayout;
  const [headerHeight, setHeaderHeight] = useState(200);
  const [resolvingId, setResolvingId] = useState(null);
  const resolvingRef = useRef(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!conflictQueue?.length) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, [conflictQueue?.length]);

  if (!conflictQueue?.length) return null;

  const ContentScroll = dialogPresentation ? SheetScrollView : ScrollView;
  const content = (
      <ContentScroll
        contentContainerStyle={[
          styles.scrollContent,
          { 
            paddingTop: dialogPresentation ? 8 : headerHeight + 16,
            paddingBottom: Math.max(insets.bottom, 24) + 40 
          }
        ]}
        showsVerticalScrollIndicator={false}
      >
        {error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: colors.dangerColor, marginBottom: SPACE.lg }}>{t('common.action_failed', lang)}</Text>}
        {conflictQueue.map((conflict, index) => {
          const localSch = conflict?.local;
          if (!localSch) return null;

          const moving = conflict.kind === 'task-move';
          const localName = moving ? t('sync_conflict.moved_task', lang) : conflict.kind === 'global'
            ? t('sync_conflict.settings_and_files', lang)
            : (localSch.name || t('common.untitled', lang));
          const conflictId = conflict.id || localSch.id || `conflict-${index}`;
          const isResolving = resolvingId !== null;
          const resolveOnce = async (action) => {
            if (isResolving || resolvingRef.current) return;
            resolvingRef.current = true;
            setResolvingId(conflictId);
            setError(false);
            try {
              if (await handleResolveConflict(conflictId, action) === false) {
                setError(true);
                dialog.alert({ title: t('common.error', lang), message: t('common.action_failed', lang) });
              }
            } catch {
              setError(true);
            } finally {
              resolvingRef.current = false;
              setResolvingId(null);
            }
          };

          return (
            <View key={conflictId} style={[styles.card, { backgroundColor: colors.backgroundColor2, borderColor: colors.borderColor }]}>
              <View style={styles.cardHeader}>
                <Text style={[styles.scheduleName, { color: colors.textColor }]} numberOfLines={moving ? undefined : 1}>
                  {localName}
                </Text>
              </View>
              <ConflictComparison conflict={conflict} colors={colors} lang={lang} compact={!wide} />

              <View style={[styles.actionsGap, wide && styles.wideActions]}>
                <ConflictAction
                  colors={colors}
                  variant="primary"
                  haptic="success"
                  style={wide && styles.actionWide}
                  icon={DeviceMobile}
                  title={t(localSch.isDeleted ? 'sync_conflict.local_deleted' : 'sync_conflict.this_device', lang)}
                  subtitle={moving ? t('sync_conflict.keep_task_in', lang, { name: destinationName(localSch, lang) })
                    : t(localSch.isDeleted ? 'sync_conflict.delete_cloud_schedule' : 'sync_conflict.overwrite_cloud', lang)}
                  disabled={isResolving}
                  onPress={() => resolveOnce('local')}
                />

                <ConflictAction
                  colors={colors}
                  variant="secondary"
                  haptic="warning"
                  style={wide && styles.actionWide}
                  icon={CloudArrowDown}
                  title={t(
                    conflict.cloud?.isDeleted
                      ? 'sync_conflict.cloud_deleted'
                      : 'sync_conflict.cloud_copy',
                    lang,
                  )}
                  subtitle={moving ? t('sync_conflict.keep_task_in', lang, { name: destinationName(conflict.cloud, lang) })
                    : t(conflict.cloud?.isDeleted ? 'sync_conflict.delete_local_schedule' : 'sync_conflict.delete_local', lang)}
                  disabled={isResolving}
                  onPress={() => resolveOnce('cloud')}
                />

                <ConflictAction
                  colors={colors}
                  variant="ghost"
                  haptic="success"
                  style={wide && styles.actionWide}
                  icon={Copy}
                  title={t('sync_conflict.keep_both', lang)}
                  subtitle={t(
                    moving ? 'sync_conflict.keep_task_both' : conflict.kind === 'global'
                      ? 'sync_conflict.merge_settings'
                      : 'sync_conflict.create_duplicate',
                    lang,
                  )}
                  disabled={isResolving}
                  onPress={() => resolveOnce('both')}
                />
              </View>
            </View>
          );
        })}
      </ContentScroll>
  );
  const header = (
      <View 
        style={[
          !dialogPresentation && styles.absoluteHeader,
          { 
            borderBottomColor: colors.borderColor,
            backgroundColor: Platform.OS === 'android' ? colors.backgroundColor : 'transparent' 
          }
        ]}
        onLayout={dialogPresentation ? undefined : (e) => setHeaderHeight(e.nativeEvent.layout.height)}
      >
        {!dialogPresentation && Platform.OS !== 'android' && (
          <>
            <AppBlur intensity={80} style={[StyleSheet.absoluteFill, { zIndex: -1 }]} />
            <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.backgroundColor, opacity: 0.65, zIndex: -1 }]} />
          </>
        )}
        
        <View style={[styles.headerContent, { paddingTop: dialogPresentation ? 8 : Math.max(insets.top, 16) + 20 }]}>
          <View style={[styles.iconBadge, { backgroundColor: colors.accentColorLight }]}>
            <GitBranch color={colors.accentColor} size={32} weight="bold" />
          </View>
          <Text style={[styles.title, { color: colors.textColor }]}>
            {t('sync_conflict.title', lang)}
          </Text>
          <Text style={[styles.subtitle, { color: colors.textColor2 }]}>
            {t('sync_conflict.subtitle', lang)}
          </Text>
        </View>
      </View>
  );
  if (dialogPresentation) {
    return (
      <BottomSheet
        snapPoints={['88%']}
        maxWidth={SURFACE.dialogWidth.lg}
        backgroundColor={colors.backgroundColor}
        closeOnBackdropPress={false}
        enablePanDownToClose={false}
        onRequestClose={() => {}}
        onKeyDown={event => { if (event.key === 'Escape') event.preventDefault(); }}
        accessibilityLabel={t('sync_conflict.title', lang)}
        header={header}
        testID="sync-conflict-sheet"
      >
        {content}
      </BottomSheet>
    );
  }
  return (
    <View accessibilityViewIsModal style={[styles.absoluteOverlay, { backgroundColor: colors.backgroundColor }]} pointerEvents="auto">
      {content}
      {header}
    </View>
  );
}

const styles = StyleSheet.create({
  absoluteOverlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 99999,
    elevation: 999,
  },
  absoluteHeader: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
    overflow: 'hidden',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerContent: { 
    paddingHorizontal: 30, 
    paddingBottom: 20, 
    alignItems: 'center' 
  },
  iconBadge: {
    width: 64,
    height: 64,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  title: {
    ...TYPE.title,
    marginBottom: 8,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    paddingHorizontal: 10
  },
  scrollContent: {
    paddingHorizontal: SPACE.lg,
  },
  card: {
    borderRadius: RADIUS.card,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 2,
  },
  cardHeader: { 
    flexDirection: 'row', 
    justifyContent: 'space-between', 
    alignItems: 'center', 
    marginBottom: 12,
    paddingHorizontal: 4
  },
  scheduleName: {
    ...TYPE.subtitle,
    flex: 1,
    marginRight: 8
  },
  actionsGap: {
    gap: SPACE.md,
  },
  wideActions: { flexDirection: 'row', flexWrap: 'wrap' },
  comparison: { flexDirection: 'row', gap: 12, marginBottom: 12 },
  compactComparison: { flexDirection: 'column' },
  wideCopy: { flex: 1 },
  copy: { minWidth: 0, borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS.button, padding: 12, gap: 8 },
  comparisonRow: { padding: 8, gap: 2, borderRadius: RADIUS.small },
  comparisonValue: { ...TYPE.label },
  action: { minWidth: 0, gap: SPACE.xs },
  // In the wide row the three choices share the width and wrap when it gets narrow.
  actionWide: { flexGrow: 1, flexBasis: 180 },
  actionNote: { ...TYPE.caption, paddingHorizontal: SPACE.xs },
});
