import React, { useState, useEffect, useRef } from 'react';
import SelectionButton from '../ui/SelectionButton';
import {
  View, Text, StyleSheet, useWindowDimensions
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CloudArrowUp, CheckSquare, Square } from 'phosphor-react-native';

import { saveSchedule } from '../../config/firestore';
import { generateId } from '../../utils/idGenerator';
import { assignScheduleId } from '../../utils/scheduleIdentity';
import { getLocalSchedule, saveLocalSchedule } from '../../utils/storage';
import {
  consumeCloudMigrationOffers,
  finalizeCloudMigration,
  getPendingCloudMigrationSchedules,
  markScheduleAsAccountOwned,
} from '../../utils/scheduleOwnership';
import { useScheduleActions, useScheduleData } from '../../context/ScheduleProvider';
import { useBottomSheetPresentation } from '../../context/BottomSheetPresentationContext';
import { getFittedSheetSnapPoints, getSafeBottomPadding, SHEET_HANDLE_HEIGHT } from '../../config/layoutMetrics';
import { copyScheduleAttachments, deleteLocalAttachmentCaches, upsertAttachmentLibraryFiles } from '../../services/attachmentService';
import useAppTheme from '../../hooks/useAppTheme';
import { t } from '../../utils/i18n';
import { getScheduleDisplayName } from '../../utils/scheduleDisplay';
import AppButton from '../ui/AppButton';
import BottomSheet, { SheetFlatList } from '../ui/BottomSheet';
import { triggerHaptic } from '../../utils/haptics';

export default function MigrationModal({ userId, onComplete = () => {} }) {
  const { global, lang } = useScheduleData();
  const { setGlobalDraft } = useScheduleActions();
  const { usesDialogs } = useBottomSheetPresentation();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  
  const { colors: themeColors } = useAppTheme();

  const [isVisible, setIsVisible] = useState(false);
  const [localSchedules, setLocalSchedules] = useState([]);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [isMigrating, setIsMigrating] = useState(false);
  const [migrationError, setMigrationError] = useState(false);
  const [localDataFull, setLocalDataFull] = useState(null);
  const [migrationTargetIds, setMigrationTargetIds] = useState({});
  const committedTargetIdsRef = useRef(new Set());
  const attachmentCopiesRef = useRef(new Map());
  const migratingRef = useRef(false);
  const sessionRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    sessionRef.current += 1;
    migratingRef.current = false;
    setIsVisible(false);
    setLocalSchedules([]);
    setSelectedIds(new Set());
    setLocalDataFull(null);
    setMigrationTargetIds({});
    committedTargetIdsRef.current = new Set();
    attachmentCopiesRef.current = new Map();

    const checkLocalData = async () => {
      if (!userId) return;
      try {
        const localData = await getLocalSchedule(null);
        if (cancelled) return;
        const needsMigration = getPendingCloudMigrationSchedules(localData);
        if (needsMigration.length === 0) {
          onComplete();
          return;
        }

        // Consume the offer before showing it. Closing, skipping, signing out,
        // or an app crash must never make the same schedule prompt again.
        const consumedData = consumeCloudMigrationOffers(localData);
        await saveLocalSchedule(consumedData, null);
        if (cancelled) return;

        setLocalDataFull(consumedData);
        setLocalSchedules(needsMigration);
        setSelectedIds(new Set(needsMigration.map((schedule) => schedule.id)));
        setMigrationTargetIds(Object.fromEntries(
          needsMigration.map((schedule) => [schedule.id, generateId()]),
        ));
        setIsVisible(true);
      } catch (error) {
        console.warn('Migration check error:', error);
        onComplete();
      }
    };

    checkLocalData();
    return () => {
      cancelled = true;
      sessionRef.current += 1;
    };
  }, [userId]);

  const toggleSelection = (id) => {
    const newSelected = new Set(selectedIds);
    if (newSelected.has(id)) {
      triggerHaptic("toggleOff");
      newSelected.delete(id);
    } else {
      triggerHaptic("toggleOn");
      newSelected.add(id);
    }
    setSelectedIds(newSelected);
  };

  const cleanupUncommittedAttachmentCopies = () => {
    const uncommittedFiles = [];
    attachmentCopiesRef.current.forEach((transferred, sourceId) => {
      const targetId = migrationTargetIds[sourceId];
      if (!targetId || !committedTargetIdsRef.current.has(targetId)) {
        if (transferred?.files?.length) uncommittedFiles.push(...transferred.files);
      }
    });
    attachmentCopiesRef.current.clear();
    if (uncommittedFiles.length > 0) {
      deleteLocalAttachmentCaches(uncommittedFiles).catch(() => {});
    }
  };

  const handleSkip = () => {
    triggerHaptic("warning");
    cleanupUncommittedAttachmentCopies();
    setMigrationError(false);
    setIsVisible(false);
    onComplete();
  };

  const handleMigrate = async () => {
    if (migratingRef.current) return;
    if (selectedIds.size === 0) {
      handleSkip();
      return;
    }

    const session = sessionRef.current;
    migratingRef.current = true;
    triggerHaptic("selection");
    setMigrationError(false);
    setIsMigrating(true);
    try {
      const selectedSourceIds = [...selectedIds];
      const schedulesToMigrate = localSchedules.filter(
        (schedule) => selectedIds.has(schedule.id),
      );
      for (const schedule of schedulesToMigrate) {
        if (session !== sessionRef.current) return;
        if (attachmentCopiesRef.current.has(schedule.id)) continue;
        const transferred = await copyScheduleAttachments(schedule, localDataFull?.global?.fileLibrary);
        if (session !== sessionRef.current) {
          if (transferred?.files?.length) deleteLocalAttachmentCaches(transferred.files).catch(() => {});
          return;
        }
        attachmentCopiesRef.current.set(schedule.id, transferred);
      }
      const pendingCopies = schedulesToMigrate
        .map((localSchedule) => {
          const copy = assignScheduleId(
            markScheduleAsAccountOwned(attachmentCopiesRef.current.get(localSchedule.id).schedule),
            migrationTargetIds[localSchedule.id] || generateId(),
          );
          copy.version = 0;
          copy.baseVersion = 0;
          copy.lastSynced = 0;
          copy.lastModified = Date.now();
          return copy;
        })
        .filter((copy) => !committedTargetIdsRef.current.has(copy.id));

      const sourceByTargetId = new Map(
        schedulesToMigrate.map((schedule) => [migrationTargetIds[schedule.id], schedule.id]),
      );
      let latestGlobal = global;
      const recordCommittedFiles = (committedList = [], committedGlobal = null) => {
        if (committedGlobal) latestGlobal = committedGlobal;
        const filesToRegister = [];
        committedList.forEach((schedule) => {
          committedTargetIdsRef.current.add(schedule.id);
          const sourceId = sourceByTargetId.get(schedule.id);
          const transferred = sourceId ? attachmentCopiesRef.current.get(sourceId) : null;
          if (transferred?.files?.length) filesToRegister.push(...transferred.files);
        });
        if (filesToRegister.length > 0 && session === sessionRef.current) {
          setGlobalDraft((prev) => ({ ...prev, fileLibrary: upsertAttachmentLibraryFiles(prev.fileLibrary, filesToRegister) }));
        }
      };

      for (let index = 0; index < pendingCopies.length; index += 400) {
        if (session !== sessionRef.current) return;
        const batch = pendingCopies.slice(index, index + 400);
        const batchFiles = batch.flatMap((copy) => {
          const sourceId = sourceByTargetId.get(copy.id);
          return (sourceId ? attachmentCopiesRef.current.get(sourceId)?.files : null) || [];
        });
        const payload = { schedules: batch };
        if (batchFiles.length > 0 && latestGlobal) {
          payload.global = {
            ...latestGlobal,
            fileLibrary: upsertAttachmentLibraryFiles(latestGlobal.fileLibrary, batchFiles),
            lastModified: Date.now(),
          };
        }
        try {
          const committed = await saveSchedule(
            userId,
            payload,
            true,
          );
          recordCommittedFiles(committed?.schedules, committed?.global);
        } catch (cloudError) {
          recordCommittedFiles(cloudError?.committed?.schedules, cloudError?.committed?.global);
          throw cloudError;
        }
      }

      if (session !== sessionRef.current) return;
      const allSelectedWereCommitted = schedulesToMigrate.every((schedule) => (
        committedTargetIdsRef.current.has(migrationTargetIds[schedule.id])
      ));
      if (!allSelectedWereCommitted) {
        throw new Error('Not all selected schedules were transferred.');
      }

      const finalizedLocalData = finalizeCloudMigration(
        localDataFull,
        new Set(selectedSourceIds),
        Date.now(),
      );
      await saveLocalSchedule(finalizedLocalData, null);
      if (session !== sessionRef.current) return;
      setLocalDataFull(finalizedLocalData);
      setIsVisible(false);
      triggerHaptic("success");
      onComplete();
    } catch (err) {
      if (session !== sessionRef.current) return;
      triggerHaptic("error");
      console.warn('Migration error:', err);
      setMigrationError(true);
      // Target ids and committed ids survive retries in this session, so a
      // partial cloud write can be completed without creating duplicates.
      setIsVisible(true);
    } finally {
      if (session === sessionRef.current) {
        migratingRef.current = false;
        setIsMigrating(false);
      }
    }
  };
  const phoneBottomPadding = getSafeBottomPadding(insets.bottom, 24, 10);
  const migrationSizing = getFittedSheetSnapPoints({
    contentHeight: SHEET_HANDLE_HEIGHT + 312 + localSchedules.length * 64 + (migrationError ? 36 : 0) + phoneBottomPadding,
    windowHeight: height,
    topInset: insets.top,
    minHeight: 360,
    expandedRatio: 0.9,
  });

  return (
    <BottomSheet
      visible={isVisible}
      onClose={handleSkip}
      onRequestClose={isMigrating ? () => {} : undefined}
      snapPoints={usesDialogs ? ["58%", "82%"] : migrationSizing.snapPoints}
      initialSnapIndex={usesDialogs ? 0 : migrationSizing.initialSnapIndex}
      maxWidth={600}
      backgroundColor={themeColors.backgroundColor}
      handleColor={themeColors.textColor3}
      closeOnBackdropPress={false}
      enablePanDownToClose={false}
      accessibilityLabel={t('migration_modal.title', lang)}
      closeAccessibilityLabel={t('common.close', lang)}
      testID="migration-sheet"
      contentStyle={[styles.container, !usesDialogs && { paddingBottom: phoneBottomPadding }]}
    >
          <View style={[styles.iconContainer, { backgroundColor: themeColors.accentColor + '20' }]}>
            <CloudArrowUp size={40} color={themeColors.accentTextColor} weight="fill" />
          </View>
          
          <Text style={[styles.title, { color: themeColors.textColor }]}>
            {t('migration_modal.title', lang)}
          </Text>
          <Text style={[styles.subtitle, { color: themeColors.textColor2 }]}>
            {t('migration_modal.subtitle', lang)}
          </Text>

          <View style={styles.listContainer}>
            <SheetFlatList
              data={localSchedules}
              keyExtractor={item => item.id}
              renderItem={({ item }) => {
                const isSelected = selectedIds.has(item.id);
                const scheduleName = getScheduleDisplayName(item, lang);
                return (
                  <SelectionButton
                    accessibilityRole="checkbox"
                    accessibilityLabel={scheduleName}
                    accessibilityState={{ checked: isSelected, disabled: isMigrating }} aria-checked={isSelected} aria-disabled={isMigrating}
                    disabled={isMigrating}
                    style={[
                      styles.scheduleItem, 
                      { backgroundColor: themeColors.backgroundColor2 },
                      isSelected && { borderColor: themeColors.accentColor, backgroundColor: themeColors.accentColor + '15' }
                    ]}
                    onPress={() => toggleSelection(item.id)}
                  >
                    {isSelected ? (
                      <CheckSquare size={24} color={themeColors.accentTextColor} weight="fill" />
                    ) : (
                      <Square size={24} color={themeColors.textColor2} weight="regular" />
                    )}
                    <Text style={[styles.scheduleName, { color: themeColors.textColor }]} numberOfLines={1}>
                      {scheduleName}
                    </Text>
                  </SelectionButton>
                );
              }}
            />
          </View>

          {migrationError && (
            <Text accessibilityRole="alert" style={[styles.subtitle, { color: themeColors.dangerColor, marginBottom: 12 }]}>
              {t('common.action_failed', lang)}
            </Text>
          )}

          <View style={styles.buttonRow}>
            <AppButton
              variant="secondary" size="lg" themeColors={themeColors} style={{ flex: 1 }}
              label={t('common.skip', lang)}
              accessibilityLabel={t('common.skip', lang)}
              disabled={isMigrating}
              onPress={handleSkip}
            />
            <AppButton
              variant="primary" size="lg" themeColors={themeColors} style={{ flex: 1 }}
              label={t('migration_modal.migrate', lang)}
              accessibilityLabel={t('migration_modal.migrate', lang)}
              loading={isMigrating}
              disabled={isMigrating || selectedIds.size === 0}
              onPress={handleMigrate}
            />
          </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 24,
    alignItems: 'center',
  },
  iconContainer: {
    width: 80,
    height: 80,
    borderRadius: 40,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    marginBottom: 12,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 14,
    textAlign: 'center',
    marginBottom: 24,
    lineHeight: 20,
  },
  listContainer: {
    width: '100%',
    flexShrink: 1,
    minHeight: 0,
    marginBottom: 20,
  },
  scheduleItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderRadius: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  scheduleName: {
    marginLeft: 12,
    fontSize: 16,
    fontWeight: '500',
    flex: 1,
  },
  buttonRow: {
    flexDirection: 'row',
    width: '100%',
    gap: 12,
  },
});
