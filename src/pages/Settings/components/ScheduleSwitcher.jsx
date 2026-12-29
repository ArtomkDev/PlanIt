import React, { useCallback, useState, useEffect, useRef } from "react";
import {
  View,
  Text,
  StyleSheet,
  Animated,
  Easing,
  Platform,
} from "react-native";
import {
  Check,
  CloudArrowUp,
  CloudArrowDown,
  PencilSimple,
  Copy,
  Trash,
  Plus,
  DotsThree,
  CalendarBlank,
  ShareNetwork,
  DownloadSimple,
  Scan,
  ArrowCounterClockwise,
  SignIn
} from "phosphor-react-native";
import { useNavigation } from "@react-navigation/native";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";

import { useScheduleActions, useScheduleData } from "../../../context/ScheduleProvider";
import { useAppDialog } from "../../../context/AppDialogContext";
import useGuestSignIn from "../../../hooks/useGuestSignIn";
import SettingsScreenLayout from "../../../layouts/SettingsScreenLayout";
import { useSettingsPresentation } from "../../../layouts/SettingsPresentationContext";
import AppButton from "../../../components/ui/AppButton";
import IconButton from "../../../components/ui/IconButton";
import SelectionButton from "../../../components/ui/SelectionButton";
import MorphingLoader from "../../../components/ui/MorphingLoader";
import ScheduleIcon from "../../../components/ScheduleIcon";
import LiveScheduleBadge from "../../../components/schedule/LiveScheduleBadge";
import useAppTheme from "../../../hooks/useAppTheme";
import { TYPE } from "../../../config/uiTokens";
import { showScheduleRecognition } from "../../../config/scheduleRecognition";
import { t } from "../../../utils/i18n";
import { canEditLiveSchedule } from "../../../../functions/src/livePermissions.cjs";
import { generateId } from "../../../utils/idGenerator";
import { createScheduleCopy } from "../../../utils/scheduleCopy";
import { assignScheduleId } from "../../../utils/scheduleIdentity";
import { copyScheduleAttachments, deleteLocalAttachmentCaches, upsertAttachmentLibraryFiles } from "../../../services/attachmentService";
import { getLocalSchedule, getLocalScheduleCopies, saveLocalSchedule } from "../../../utils/storage";
import { triggerHaptic } from "../../../utils/haptics";
import { getScheduleDisplayName, getScheduleListLabels } from "../../../utils/scheduleDisplay";
import {
  markScheduleAsAccountOwned,
  markScheduleAsDeviceLocal,
} from "../../../utils/scheduleOwnership";
import {
  resolveScheduleColor,
  scheduleColorWithAlpha,
} from "../../../utils/scheduleColors";

import TabSwitcher from "../../../components/ui/TabSwitcher";
import AppSwitch from "../../../components/ui/AppSwitch";
import SettingsRow from "../../../components/ui/SettingsKit/SettingsRow";

import ShareScheduleModal from "../../../components/modals/ShareScheduleModal";
import ImportScheduleModal from "../../../components/modals/ImportScheduleModal";

const PAGE_PADDING = 16;
const GRID_GAP = 12;
const MIN_CARD_WIDTH = 320;

let storageOperationQueue = Promise.resolve();

const ScheduleSwitcher = () => {
  const { embedded } = useSettingsPresentation();
  const guestSignIn = useGuestSignIn();
  const data = useScheduleData();
  const preview = typeof __DEV__ !== 'undefined' && __DEV__ && data.contentPreview;
  const {
    user,
    guest,
    global,
    schedules,
    publishedScheduleIds,
    deletedSchedules = [],
    lang
  } = data;
  const {
    setGlobalDraft,
    addSchedule,
    copyLiveSchedule,
    followSchedule,
    unfollowSchedule,
    removeSchedule,
    restoreSchedule,
  } = useScheduleActions();
  const dialog = useAppDialog();

  const navigation = useNavigation();
  const { colors: themeColors } = useAppTheme();

  const [activeTab, setActiveTab] = useState('account');
  const [guestSchedulesList, setGuestSchedulesList] = useState([]);
  const [processingIds, setProcessingIds] = useState(new Set());
  const [expandedId, setExpandedId] = useState(null);
  // A schedule's actions open below its card, so on the web the page brings them into view.
  const revealActions = useCallback((node) => {
    node?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, []);
  const [localLoading, setLocalLoading] = useState(!guest);
  const [localError, setLocalError] = useState(false);
  const [operationError, setOperationError] = useState(false);
  const [pageWidth, setPageWidth] = useState(0);
  const processingRef = useRef(new Set());
  const reduceMotion = useReducedMotionPreference();
  const listOpacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    listOpacity.stopAnimation();
    if (reduceMotion) {
      listOpacity.setValue(1);
      return;
    }
    listOpacity.setValue(0.65);
    const animation = Animated.timing(listOpacity, {
      toValue: 1,
      duration: 140,
      easing: Easing.out(Easing.quad),
      useNativeDriver: Platform.OS !== 'web',
    });
    animation.start();
    return () => animation.stop();
  }, [activeTab, reduceMotion, listOpacity]);

  const [shareModalVisible, setShareModalVisible] = useState(false);
  const [scheduleToShare, setScheduleToShare] = useState(null);
  const [importMode, setImportMode] = useState(null);

  const schedulesRef = useRef(schedules);
  useEffect(() => {
    schedulesRef.current = schedules;
  }, [schedules]);
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);

  useEffect(() => {
    if (!guest && !preview) {
      loadGuestSchedules();
    }
  }, [guest, preview]);

  const loadGuestSchedules = async () => {
    setLocalLoading(true);
    setLocalError(false);
    try {
      const data = await getLocalSchedule(null);
      if (mountedRef.current) setGuestSchedulesList((data?.schedules || []).filter(s => !s.isDeleted));
    } catch {
      if (mountedRef.current) setLocalError(true);
    } finally {
      if (mountedRef.current) setLocalLoading(false);
    }
  };

  if (!global) return null;

  const handleChange = (newId) => {
    setGlobalDraft((prev) => ({ ...prev, currentScheduleId: newId }));
  };

  const handleEdit = (scheduleId, withHaptic = true) => {
    if (withHaptic) triggerHaptic("open");
    navigation.navigate("ScheduleEditorScreen", { scheduleId });
  };

  const handleAddNew = () => {
    navigation.navigate("ScheduleEditorScreen", { isNew: true });
  };

  const handleShare = (scheduleData) => {
    triggerHaptic("open");
    setScheduleToShare(scheduleData);
    setShareModalVisible(true);
  };

  const handleDelete = async (scheduleId, scheduleName) => {
    if (schedules.filter(schedule => !schedule.isDeleted).length <= 1) {
      triggerHaptic("warning");
      dialog.alert({ title: t('common.warning', lang), message: t('settings.schedule_switcher.last_schedule_error', lang) });
      return;
    }

    triggerHaptic("warning");
    const message = label('delete_confirm_msg', { name: scheduleName || t('common.untitled', lang) });

    const confirmed = await dialog.confirm({
      title: t('settings.schedule_switcher.delete_title', lang),
      message,
      confirmLabel: t('common.delete', lang),
      destructive: true,
    });
    if (!confirmed) return;
    enqueueOperation(scheduleId, async () => {
      if (schedulesRef.current.filter(schedule => !schedule.isDeleted).length <= 1) {
        triggerHaptic("warning");
        dialog.alert({ title: t('common.warning', lang), message: t('settings.schedule_switcher.last_schedule_error', lang) });
        return;
      }
      await removeSchedule(scheduleId);
      triggerHaptic("success");
    });
  };

  const startProcessing = (id) => setProcessingIds(prev => new Set(prev).add(id));
  const stopProcessing = (id) => setProcessingIds(prev => {
    const next = new Set(prev);
    next.delete(id);
    return next;
  });

  const enqueueOperation = (id, operation) => {
    if (processingRef.current.size) return;
    processingRef.current.add(id);
    startProcessing(id);
    setOperationError(false);
    storageOperationQueue = storageOperationQueue.then(operation).catch(() => {
      triggerHaptic("error");
      if (mountedRef.current) setOperationError(true);
    }).finally(() => {
      processingRef.current.delete(id);
      if (mountedRef.current) stopProcessing(id);
    });
  };

  const handleUnfollow = async (schedule, name) => {
    if (!await dialog.confirm({
      title: t('share.unfollow', lang), message: t('share.unfollow_confirm', lang, { name }),
      confirmLabel: t('share.unfollow', lang), destructive: true,
    })) return;
    enqueueOperation(schedule.id, () => unfollowSchedule(schedule.id));
  };

  const handleCopy = (schedule, localOnly) => {
    enqueueOperation(schedule.id, async () => {
      if (localOnly) {
        const data = await getLocalSchedule(null) || { global: {}, schedules: [] };
        const copy = markScheduleAsDeviceLocal(
          createScheduleCopy(schedule, data.schedules || [], lang),
          { offerCloudMigration: false },
        );
        const nextSchedules = [...(data.schedules || []), copy];
        await saveLocalSchedule({ ...data, schedules: nextSchedules }, null);
        setGuestSchedulesList(nextSchedules.filter(item => !item.isDeleted));
      } else if (schedule.liveCode) {
        await copyLiveSchedule(schedule.id);
      } else {
        await addSchedule(createScheduleCopy(schedule, schedulesRef.current, lang));
      }
      triggerHaptic("success");
    });
  };

  const cleanupTransferredIfNotPersisted = async (scopeUserId, targetScheduleId, files) => {
    if (!files?.length || !targetScheduleId) return;
    try {
      const copies = await getLocalScheduleCopies(scopeUserId);
      const isRecoverable = Array.isArray(copies) && copies.some((copy) => (
        Array.isArray(copy?.schedules) && copy.schedules.some((item) => item?.id === targetScheduleId)
      ));
      if (!isRecoverable) {
        await deleteLocalAttachmentCaches(files).catch(() => {});
      }
    } catch {}
  };

  const handleMoveToCloud = (guestSchedule) => {
    triggerHaptic("selection");
    enqueueOperation(guestSchedule.id, async () => {
      let transferred = null;
      let addedToAccount = false;
      let targetScheduleId = null;
      try {
        const guestData = await getLocalSchedule(null);
        transferred = await copyScheduleAttachments(guestSchedule, guestData?.global?.fileLibrary);
        let scheduleCopy = markScheduleAsAccountOwned(
          transferred.schedule,
        );

        const oldId = scheduleCopy.id;
        scheduleCopy = assignScheduleId(scheduleCopy, generateId());
        targetScheduleId = scheduleCopy.id;
        scheduleCopy.lastModified = Date.now();
        scheduleCopy.lastSynced = 0;

        await addSchedule(scheduleCopy, { persistLocally: true });
        addedToAccount = true;
        if (transferred.files?.length) {
          setGlobalDraft((prev) => ({ ...prev, fileLibrary: upsertAttachmentLibraryFiles(prev.fileLibrary, transferred.files) }));
        }

        if (guestData) {
          guestData.schedules = guestData.schedules.map(s => {
            if (s.id === oldId) {
              const movedAt = Date.now();
              return {
                ...markScheduleAsAccountOwned(s),
                isDeleted: true,
                deletedAt: movedAt,
                lastModified: movedAt,
              };
            }
            return s;
          });

          await saveLocalSchedule(guestData, null);

          const filtered = guestData.schedules.filter(s => !s.isDeleted);
          if (mountedRef.current) setGuestSchedulesList(filtered);
          triggerHaptic("success");
        }
      } catch {
        if (!addedToAccount && transferred?.files?.length) {
          await cleanupTransferredIfNotPersisted(guest ? null : user?.uid || null, targetScheduleId, transferred.files);
        }
        triggerHaptic("error");
        if (mountedRef.current) setOperationError(true);
      }
    });
  };

  const handleMoveToLocal = (accountSchedule) => {
    triggerHaptic("selection");
    enqueueOperation(accountSchedule.id, async () => {
      let transferred = null;
      let savedToGuest = false;
      let targetScheduleId = null;
      try {
        if (schedulesRef.current.filter(schedule => !schedule.isDeleted).length <= 1) {
          triggerHaptic("warning");
          dialog.alert({ title: t('common.warning', lang), message: t('settings.schedule_switcher.last_schedule_error', lang) });
          return;
        }

        transferred = await copyScheduleAttachments(accountSchedule, global?.fileLibrary);
        let scheduleCopy = markScheduleAsDeviceLocal(
          transferred.schedule,
          { offerCloudMigration: false },
        );

        const oldId = scheduleCopy.id;
        scheduleCopy = assignScheduleId(scheduleCopy, generateId());
        targetScheduleId = scheduleCopy.id;
        scheduleCopy.lastModified = Date.now();
        scheduleCopy.lastSynced = 0;

        let guestData = await getLocalSchedule(null) || { global: {}, schedules: [] };

        if (!guestData.schedules) guestData.schedules = [];
        guestData.schedules.push(scheduleCopy);
        guestData.global = {
          ...guestData.global,
          fileLibrary: upsertAttachmentLibraryFiles(guestData.global?.fileLibrary, transferred.files),
        };

        await saveLocalSchedule(guestData, null);
        savedToGuest = true;

        const filtered = guestData.schedules.filter(s => !s.isDeleted);
        if (mountedRef.current) setGuestSchedulesList(filtered);

        await removeSchedule(oldId);
        triggerHaptic("success");
      } catch {
        if (!savedToGuest && transferred?.files?.length) {
          await cleanupTransferredIfNotPersisted(null, targetScheduleId, transferred.files);
        }
        triggerHaptic("error");
        if (mountedRef.current) setOperationError(true);
      }
    });
  };

  const handleDeleteGuest = async (scheduleId, scheduleName) => {
    triggerHaptic("warning");
    const untitledName = t('common.untitled', lang);
    const name = scheduleName || untitledName;
    const message = t('settings.schedule_switcher.delete_guest_msg', lang, { name: name });

    const confirmed = await dialog.confirm({
      title: t('common.delete', lang),
      message,
      confirmLabel: t('common.delete', lang),
      destructive: true,
    });
    if (!confirmed) return;
    enqueueOperation(scheduleId, async () => {
      const guestData = await getLocalSchedule(null);
      if (guestData) {
        guestData.schedules = guestData.schedules.map(s => {
          if (s.id === scheduleId) {
            const deletedAt = Date.now();
            return {
              ...s,
              isDeleted: true,
              deletedAt,
              lastModified: deletedAt,
            };
          }
          return s;
        });
        await saveLocalSchedule(guestData, null);
        setGuestSchedulesList(guestData.schedules.filter(s => !s.isDeleted));
        triggerHaptic("success");
      }
    });
  };

  const isAccountTab = guest || preview || activeTab === 'account';
  const publishedIds = isAccountTab && !guest && !preview ? publishedScheduleIds : undefined;
  const displaySchedules = (isAccountTab ? schedules : guestSchedulesList)
    .filter(schedule => !schedule.isDeleted && (isAccountTab || !schedule.liveCode));
  const busy = processingIds.size > 0;
  const gridWidth = pageWidth - 2 * PAGE_PADDING;
  const columns = Math.max(1, Math.floor((gridWidth + GRID_GAP) / (MIN_CARD_WIDTH + GRID_GAP)));
  const gridCardStyle = embedded && [styles.gridCard, {
    width: gridWidth > 0 ? Math.floor((gridWidth - GRID_GAP * (columns - 1)) / columns) : '100%',
  }];
  const label = (key, params) => t(`settings.schedule_switcher.${key}`, lang, params);
  const tabs = [
    { id: 'account', label: label('tab_account') },
    { id: 'guest', label: label('on_device') },
  ];

  const changeTab = (id) => {
    setExpandedId(null);
    setActiveTab(id);
  };

  const runAction = (action) => {
    if (busy) return;
    setExpandedId(null);
    action();
  };

  const openImport = (source) => {
    changeTab('account');
    setImportMode(source);
  };
  const createButton = (
    <AppButton size="lg" icon={Plus} label={label('create_schedule')} themeColors={themeColors} fullWidth={!embedded}
      onPress={() => { changeTab('account'); handleAddNew(); }} />
  );
  const recognitionButton = showScheduleRecognition && (
    <AppButton size="lg" variant="tinted" icon={Scan} label={t('recognition.add_schedule', lang)} themeColors={themeColors}
      fullWidth={!embedded} onPress={() => openImport('recognition')} />
  );
  const importButton = !preview && (
    <AppButton size="lg" variant="secondary" icon={DownloadSimple} label={t('share.import_new', lang)} themeColors={themeColors}
      fullWidth={!embedded} onPress={() => openImport('code')} />
  );
  const tabSwitcher = (
    <TabSwitcher
      tabs={tabs}
      activeTab={activeTab}
      onTabPress={changeTab}
      themeColors={themeColors}
      activeTabBackgroundColor={themeColors.backgroundColor}
      activeTextColor={themeColors.textColor}
      containerBorderColor={themeColors.borderColor}
    />
  );
  const devButtons = __DEV__ && !preview && (
    <View style={embedded && styles.devGrid}>
      {React.createElement(require('../../../components/development/CreateTestScheduleButton').default, {
        themeColors,
        onCreated: () => changeTab('account'),
        cardStyle: gridCardStyle,
      })}
    </View>
  );

  return (
    <>
      <SettingsScreenLayout wideContent>
        <View style={styles.container} onLayout={embedded ? event => setPageWidth(event.nativeEvent.layout.width) : undefined}>
          <Text style={[styles.intro, { color: themeColors.textColor2 }]}>{label('selection_hint')}</Text>
          {embedded ? (
            <View style={styles.wideBar}>
              {!guest && !preview && <View style={styles.wideTabs}>{tabSwitcher}</View>}
              <View style={styles.wideActions}>
                {importButton}
                {recognitionButton}
                {createButton}
              </View>
            </View>
          ) : (
            <>
              <View style={styles.toolbar}>
                {createButton}
                {recognitionButton}
                {importButton}
              </View>
              {devButtons}
              {!guest && !preview && tabSwitcher}
            </>
          )}
          <View style={styles.listHeader}>
            <Text accessibilityRole="header" style={[styles.sectionTitle, { color: themeColors.textColor }]}>
              {guest ? label('on_device') : isAccountTab ? label('your_schedules') : label('on_device')}
            </Text>
            <Text style={[styles.count, { color: themeColors.textColor2, backgroundColor: themeColors.backgroundColor2 }]}>{displaySchedules.length}</Text>
          </View>
          <Text style={[styles.description, { color: themeColors.textColor2 }]}>
            {guest ? label('description_guest') : isAccountTab ? label('description_account') : label('local_hint')}
          </Text>
          {guest && guestSignIn && (
            <AppButton variant="tinted" icon={SignIn} label={t('settings.menu.login.title', lang)} themeColors={themeColors}
              style={styles.guestSignIn} onPress={() => guestSignIn()} />
          )}
          {operationError && <Text accessibilityRole="alert" style={[styles.description, { color: themeColors.dangerColor }]}>{label('operation_error')}</Text>}
          <Animated.View style={[{ opacity: listOpacity }, embedded && displaySchedules.length > 0 && styles.cardGrid]}>
            {!isAccountTab && localLoading ? (
              <View style={styles.emptyState}><MorphingLoader size={36} color={themeColors.textColor2} /></View>
            ) : !isAccountTab && localError ? (
              <View style={styles.emptyState}>
                <Text accessibilityRole="alert" style={[styles.emptyDescription, { color: themeColors.dangerColor }]}>{label('load_error')}</Text>
                <AppButton variant="ghost" label={label('retry')} accessibilityLabel={t('common.retry', lang)} themeColors={themeColors}
                  style={styles.retryButton} onPress={loadGuestSchedules} />
              </View>
            ) : displaySchedules.length === 0 && (
              <View style={[styles.emptyState, { backgroundColor: themeColors.backgroundColor2 }]}>
                <CalendarBlank size={36} color={themeColors.textColor2} />
                <Text style={[styles.emptyTitle, { color: themeColors.textColor }]}>{isAccountTab ? label('no_schedules') : label('no_local')}</Text>
                <Text style={[styles.emptyDescription, { color: themeColors.textColor2 }]}>{isAccountTab ? label('empty_hint') : label('local_empty_hint')}</Text>
              </View>
            )}
            {displaySchedules.map((schedule) => {
              const selected = isAccountTab && schedule.id === global.currentScheduleId;
              const expanded = expandedId === schedule.id;
              const editor = schedule.editAccess === 'editor';
              const processing = processingIds.has(schedule.id);
              const { name, label: displayName, published } = getScheduleListLabels(schedule, lang, publishedIds);
              const color = resolveScheduleColor(schedule, themeColors.accentColor);
              const subjectCount = (schedule.subjects || []).filter(subject => !subject.isDeleted).length;
              const Selection = isAccountTab ? SelectionButton : View;
              return (
                <View key={schedule.id}
                  style={[styles.card, gridCardStyle, {
                  backgroundColor: themeColors.backgroundColor2,
                  borderColor: selected ? color : themeColors.borderColor,
                }]}>
                  <View style={styles.cardTop}>
                    <Selection
                      {...(isAccountTab ? {
                        accessibilityRole: 'radio',
                        accessibilityLabel: displayName,
                        accessibilityState: { checked: selected, disabled: busy },
                        'aria-checked': selected,
                        disabled: busy,
                        onPress: () => {
                          if (!selected) {
                            triggerHaptic('selection');
                            handleChange(schedule.id);
                          }
                        },
                        style: ({ pressed }) => [styles.selection, { opacity: pressed ? 0.7 : 1 }],
                      } : { style: styles.selection })}
                    >
                      <ScheduleIcon icon={schedule.icon} name={name} size={46} color={color} backgroundColor={scheduleColorWithAlpha(color, 0.13)} />
                      <View style={styles.scheduleText}>
                        <Text style={[styles.scheduleName, { color: themeColors.textColor }]}>{name}</Text>
                        <View style={styles.liveMeta}>
                          {(schedule.liveCode || published) && <LiveScheduleBadge lang={lang} themeColors={themeColors} published={published} />}
                          <Text style={[styles.metadata, { color: themeColors.textColor2 }]}>
                            {schedule.liveCode ? t(editor ? 'share.collaboration.editor' : 'share.read_only', lang)
                              : label('subject_count', { count: subjectCount })}
                          </Text>
                        </View>
                        <View style={styles.currentLabel}>
                          {selected && <Check size={14} color={themeColors.accentColor} weight="bold" />}
                          <Text style={[styles.currentText, { color: selected ? themeColors.accentTextColor : themeColors.textColor2 }]}>{selected ? label('current_schedule') : isAccountTab ? label('select_schedule') : label('on_device')}</Text>
                        </View>
                      </View>
                    </Selection>
                    <IconButton
                      icon={DotsThree}
                      iconSize={26}
                      iconWeight="bold"
                      iconColor={themeColors.textColor2}
                      themeColors={themeColors}
                      accessibilityLabel={label('manage_schedule', { name: displayName })}
                      accessibilityState={{ expanded }} aria-expanded={expanded}
                      disabled={busy}
                      loading={processing}
                      haptic="selection"
                      onPress={() => setExpandedId(expanded ? null : schedule.id)}
                      style={expanded && { backgroundColor: themeColors.pressedColor }}
                    />
                  </View>
                  {expanded && (
                    <View ref={revealActions} style={[styles.actionPanel, { borderTopColor: themeColors.borderColor }]}>
                      <SettingsRow
                        icon={Copy}
                        label={label('create_copy')}
                        desc={schedule.liveCode && !editor ? t('share.live_copy_hint', lang) : undefined}
                        onPress={() => runAction(() => handleCopy(schedule, !isAccountTab))}
                        themeColors={themeColors}
                        showCaret={false}
                        disabled={busy || (!!schedule.liveCode && !schedule.version)}
                      />
                      {schedule.liveCode ? <>
                        <SettingsRow icon={PencilSimple} themeColors={themeColors} disabled={busy}
                          label={t(canEditLiveSchedule(schedule, 'history') ? 'share.collaboration.history' : 'share.collaboration.access', lang)}
                          desc={schedule.editAccess === 'requested' ? t('share.collaboration.pending', lang) : undefined}
                          onPress={() => runAction(() => handleEdit(schedule.id, false))} />
                        {schedule.allowTasks && <SettingsRow icon={DownloadSimple} themeColors={themeColors}
                          label={t('share.follow_tasks', lang)} showCaret={false} disabled={busy}
                          accessibilityRole="switch" accessibilityState={{ checked: schedule.includeTasks, disabled: busy }}
                          rightContentPointerEvents="none" aria-checked={schedule.includeTasks}
                          rightContent={<AppSwitch interactive={false} themeColors={themeColors} disabled={busy} value={schedule.includeTasks} />}
                          onPress={() => enqueueOperation(schedule.id, () => followSchedule(schedule.liveCode, !schedule.includeTasks, { select: false }))} />}
                        <SettingsRow icon={Trash} label={t('share.unfollow', lang)} danger themeColors={themeColors}
                          disabled={busy} showCaret={false} onPress={() => runAction(() => handleUnfollow(schedule, displayName))} />
                      </> : <>
                        {isAccountTab && <SettingsRow icon={PencilSimple} label={t('common.edit', lang)} onPress={() => runAction(() => handleEdit(schedule.id, false))} themeColors={themeColors} showCaret={false} disabled={busy} />}
                        <SettingsRow icon={ShareNetwork} label={t('common.share', lang)} onPress={() => runAction(() => handleShare(schedule))} themeColors={themeColors} showCaret={false} disabled={busy} />
                        {!guest && !preview && <SettingsRow
                          icon={isAccountTab ? CloudArrowDown : CloudArrowUp}
                          label={isAccountTab ? label('move_to_device') : label('move_to_account')}
                          onPress={() => runAction(() => isAccountTab ? handleMoveToLocal(schedule) : handleMoveToCloud(schedule))}
                          themeColors={themeColors} showCaret={false} disabled={busy}
                        />}
                        <SettingsRow icon={Trash} label={t('common.delete', lang)} danger onPress={() => runAction(() => isAccountTab ? handleDelete(schedule.id, name) : handleDeleteGuest(schedule.id, name))} themeColors={themeColors} showCaret={false} disabled={busy} />
                      </>}
                    </View>
                  )}
                </View>
              );
            })}
          </Animated.View>
          {isAccountTab && deletedSchedules.length > 0 && (
            <View style={styles.deletedSection}>
              <Text accessibilityRole="header" style={[styles.sectionTitle, { color: themeColors.textColor }]}>{label('deleted_schedules')}</Text>
              {deletedSchedules.map((item) => (
                <SettingsRow
                  key={item.id}
                  icon={ArrowCounterClockwise}
                  label={label('restore_schedule', { name: getScheduleDisplayName(item, lang) })}
                  onPress={() => enqueueOperation(item.id, () => restoreSchedule(item.id))}
                  themeColors={themeColors}
                  showCaret={false}
                  disabled={busy}
                />
              ))}
            </View>
          )}
          {embedded && devButtons}
        </View>
      </SettingsScreenLayout>
      <ShareScheduleModal visible={shareModalVisible} onClose={() => setShareModalVisible(false)} scheduleToShare={scheduleToShare} />
      <ImportScheduleModal visible={!!importMode} initialRecognition={importMode === 'recognition'}
        onClose={() => setImportMode(null)} />
    </>
  );
};

const styles = StyleSheet.create({
  // Every card on the page, including the development ones, takes one equal column of the measured page width.
  cardGrid: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', gap: GRID_GAP },
  devGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: GRID_GAP, marginTop: 28 },
  gridCard: { marginBottom: 0 },
  container: { width: '100%', paddingHorizontal: PAGE_PADDING },
  intro: { fontSize: 15, lineHeight: 22, marginBottom: 20 },
  wideBar: { flexDirection: 'row', alignItems: 'stretch', flexWrap: 'wrap', gap: 12, marginBottom: 20 },
  wideTabs: { width: 320, maxWidth: '100%' },
  wideActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', maxWidth: '100%', gap: 10, marginLeft: 'auto' },
  toolbar: { gap: 10, marginBottom: 24 },
  deletedSection: { gap: 8, marginTop: 24 },
  listHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
  sectionTitle: { ...TYPE.subtitle, flexShrink: 1 },
  count: { fontSize: 13, fontWeight: '600', paddingHorizontal: 9, paddingVertical: 3, borderRadius: 8, overflow: 'hidden' },
  description: { fontSize: 13, lineHeight: 20, marginBottom: 18 },
  guestSignIn: { alignSelf: "flex-start", marginTop: -8, marginBottom: 18 },
  card: { borderWidth: 1.5, borderRadius: 18, marginBottom: 12, overflow: 'hidden' },
  cardTop: { flexDirection: 'row', alignItems: 'center', paddingRight: 8, gap: 2 },
  selection: { flex: 1, minWidth: 0, minHeight: 100, flexDirection: 'row', alignItems: 'center', padding: 16, gap: 14 },
  scheduleText: { flex: 1, minWidth: 0, gap: 4 },
  scheduleName: { fontSize: 17, lineHeight: 23, fontWeight: '600' },
  metadata: { fontSize: 13, lineHeight: 19 },
  liveMeta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  currentLabel: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 },
  currentText: { fontSize: 12, lineHeight: 18, fontWeight: '600', flexShrink: 1 },
  actionPanel: { borderTopWidth: StyleSheet.hairlineWidth, padding: 6 },
  retryButton: { alignSelf: 'center' },
  emptyState: { borderRadius: 18, paddingHorizontal: 24, paddingVertical: 32, alignItems: 'center', gap: 12 },
  emptyTitle: { fontSize: 17, lineHeight: 24, fontWeight: '600', textAlign: 'center' },
  emptyDescription: { fontSize: 14, lineHeight: 21, textAlign: 'center' },
});

export default ScheduleSwitcher;
