import { orbitEnabled } from '../../../config/storeEdition.cjs';
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  findNodeHandle,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import TextInput from '../../../components/ui/AppTextInput';
import {
  Check,
  Cloud,
  CloudArrowUp,
  CloudSlash,
  DownloadSimple,
  File,
  Image as ImageIcon,
  Camera,
  Paperclip,
  PencilSimple,
  ShareNetwork,
  Trash,
  WarningCircle,
  X,
} from "phosphor-react-native";

import SettingsScreenLayout from "../../../layouts/SettingsScreenLayout";
import { useSettingsPresentation } from "../../../layouts/SettingsPresentationContext";
import useAttachmentOpening from "../../../hooks/useAttachmentOpening";
import useWindowClass from "../../../hooks/useWindowClass";
import SettingsGroup from "../../../components/ui/SettingsKit/SettingsGroup";
import StagedAttachmentImage from "../../../components/attachments/StagedAttachmentImage";
import TabSwitcher from "../../../components/ui/TabSwitcher";
import AppButton from "../../../components/ui/AppButton";
import SelectionButton from "../../../components/ui/SelectionButton";
import IconButton from "../../../components/ui/IconButton";
import MorphingLoader from "../../../components/ui/MorphingLoader";
import { useScheduleActions, useScheduleData, useScheduleSync } from "../../../context/ScheduleProvider";
import { useAttachmentImagePreview } from "../../../context/AttachmentImagePreviewContext";
import { useAppDialog } from "../../../context/AppDialogContext";
import themes from "../../../config/themes";
import { getAccountStorageLimit } from "../../../config/attachmentQuota";
import { useAccountAccess } from "../AccountAccessContext";
import {
  cacheAttachmentFromLocalUri,
  buildAttachmentPickResultFromWebFiles,
  checkAttachmentStorage,
  deleteCloudAttachmentObject,
  deleteLocalAttachmentCaches,
  findCloudDuplicates,
  deleteStoredAttachments,
  ensureLocalAttachment,
  formatAttachmentError,
  formatFileSize,
  getAttachmentShareLabel,
  getAttachmentCacheState,
  getAttachmentLibraryUsage,
  getAttachmentOpenHint,
  getAttachmentRevision,
  isImageAttachment,
  normalizeAttachmentDisplayNameForMimeType,
  normalizeAttachmentDraftList,
  normalizeAttachmentLibrary,
  openAttachment,
  captureAttachmentPhoto,
  pickAttachmentFiles,
  pickAttachmentPhotos,
  renameAttachmentDisplayName,
  shareAttachment,
  uploadAttachmentDraft,
  storeAttachmentDrafts,
  upsertAttachmentLibraryFiles,
} from "../../../services/attachmentService";
import { getLocale, t, formatText as interpolate } from "../../../utils/i18n";
import { getScheduleAttachmentLists } from "../../../utils/scheduleAttachments";
import { getScheduleDisplayName } from "../../../utils/scheduleDisplay";
import { triggerHaptic } from "../../../utils/haptics";
import { getAttachmentIcon } from "../../../components/attachments/attachmentIcon";

const queueCloudDeletion = (pending = [], file) => {
  if (!file?.storagePath) return pending;
  return [
    ...pending.filter((item) => item?.storagePath !== file.storagePath),
    { storagePath: file.storagePath, fileId: file.id },
  ];
};

const getAttachmentPreviewUri = (file) => (
  file?.localUri || file?.uri || (!file?.storagePath && (file?.downloadURL || file?.url)) || ""
);

const createFileIdResolver = files => {
  const byPath = new Map(files.filter(file => file.storagePath).map(file => [file.storagePath, file.id]));
  // Older inline attachments can have a different ID from the library record.
  return attachment => attachment.fileId || attachment.libraryId || byPath.get(attachment.storagePath) || attachment.id;
};

const getFileUsage = (schedules, resolveId, lang) => {
  const usage = new Map();
  for (const schedule of schedules) {
    const name = getScheduleDisplayName(schedule, lang);
    for (const attachments of getScheduleAttachmentLists(schedule)) {
      for (const attachment of normalizeAttachmentDraftList(attachments)) {
        const fileId = resolveId(attachment);
        if (!fileId) continue;
        if (!usage.has(fileId)) usage.set(fileId, new Set());
        usage.get(fileId).add(name);
      }
    }
  }
  return usage;
};

const makeFileLibraryAttachmentError = (code, params = {}) => {
  const error = new Error(code);
  error.attachmentCode = code;
  error.params = params;
  return error;
};

const withoutFileReferences = (attachments, isRemoved) => {
  const cleanList = normalizeAttachmentDraftList(attachments);
  const nextList = cleanList.filter(attachment => !isRemoved(attachment));

  return {
    changed: nextList.length !== cleanList.length,
    attachments: nextList,
  };
};

const withAttachmentList = (item, attachments) => {
  const nextItem = { ...item };
  if (attachments.length > 0) {
    nextItem.attachments = attachments;
  } else {
    delete nextItem.attachments;
  }
  return nextItem;
};

const removeFileReferencesFromSchedule = (schedule, isRemoved, now) => {
  if (!schedule || typeof schedule !== "object") return schedule;

  let changed = false;

  const nextSubjects = Array.isArray(schedule.subjects)
    ? schedule.subjects.map((subject) => {
      const result = withoutFileReferences(subject?.attachments, isRemoved);
      if (!result.changed) return subject;
      changed = true;
      return withAttachmentList(subject, result.attachments);
    })
    : schedule.subjects;

  const nextTasks = Array.isArray(schedule.tasks)
    ? schedule.tasks.map((task) => {
      const result = withoutFileReferences(task?.attachments, isRemoved);
      if (!result.changed) return task;
      changed = true;
      return withAttachmentList(task, result.attachments);
    })
    : schedule.tasks;

  const nextScheduleGrid = Array.isArray(schedule.schedule)
    ? schedule.schedule.map((day) => {
      if (!day || typeof day !== "object") return day;

      let dayChanged = false;
      const nextDay = Object.keys(day).reduce((acc, weekKey) => {
        const lessons = day[weekKey];
        if (!Array.isArray(lessons)) {
          acc[weekKey] = lessons;
          return acc;
        }

        const nextLessons = lessons.map((lesson) => {
          const result = withoutFileReferences(lesson?.attachments, isRemoved);
          if (!result.changed) return lesson;
          dayChanged = true;
          changed = true;
          return withAttachmentList(lesson, result.attachments);
        });

        acc[weekKey] = nextLessons;
        return acc;
      }, {});

      return dayChanged ? nextDay : day;
    })
    : schedule.schedule;

  if (!changed) return schedule;

  return {
    ...schedule,
    subjects: nextSubjects,
    tasks: nextTasks,
    schedule: nextScheduleGrid,
    lastModified: now,
  };
};

export default function FileLibraryScreen({ navigation }) {
  const { global, lang, user, schedules, deletedSchedules } = useScheduleData();
  const { isPremium } = useAccountAccess();
  const storageLimitBytes = getAccountStorageLimit(isPremium);
  const { split } = useSettingsPresentation();
  const { isCompact } = useWindowClass();
  const dialog = useAppDialog();
  const { setData } = useScheduleActions();
  const [mode, accent] = global?.theme || ["light", "blue"];
  const themeColors = themes.getColors(mode, accent);
  const [busyFileId, setBusyFileId] = useState(null);
  const { openingIds, trackOpening } = useAttachmentOpening();
  const [error, setError] = useState("");
  const [renamingFileId, setRenamingFileId] = useState(null);
  const [renameValue, setRenameValue] = useState("");
  const [activeFileTab, setActiveFileTab] = useState("photos");
  const [fileCacheState, setFileCacheState] = useState({});
  const [addingSource, setAddingSource] = useState(null);
  const { isOnline } = useScheduleSync();
  const [preferredStorageMode, setStorageMode] = useState("cloud");
  const storageMode = user?.uid && isOnline ? preferredStorageMode : "local";
  const [cleanup, setCleanup] = useState(null);
  const [duplicates, setDuplicates] = useState([]);
  const [checked, setChecked] = useState(new Map());
  const [scanning, setScanning] = useState(false);
  const [search, setSearch] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(30);
  const [selectedFileId, setSelectedFileId] = useState(null);
  const fileCacheStateRef = useRef({});
  const addingRef = useRef(false);
  const webDropDepthRef = useRef(0);
  const webDropZoneRef = useRef(null);
  const [webDropActive, setWebDropActive] = useState(false);
  const isWebLayout = Platform.OS === "web";
  const { openImagePreview } = useAttachmentImagePreview();
  const showCloudUsage = !!user?.uid && storageMode === "cloud";

  useEffect(() => { setVisibleLimit(30); }, [search, activeFileTab]);

  const files = useMemo(
    () => normalizeAttachmentLibrary(global?.fileLibrary),
    [global?.fileLibrary, user?.uid]
  );
  const latestFilesRef = useRef(files);
  useEffect(() => {
    latestFilesRef.current = files;
    return () => { latestFilesRef.current = null; };
  }, [files]);
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const visibleCacheTargets = useMemo(() => {
    const photos = activeFileTab === "photos";
    if (!photos && isOnline) return [];
    return files.filter((file) => isImageAttachment(file) === photos
      && (!normalizedSearch || file.name.toLocaleLowerCase().includes(normalizedSearch))
    ).slice(0, visibleLimit);
  }, [activeFileTab, files, normalizedSearch, visibleLimit, isOnline]);
  const filesWithPreviewUris = useMemo(() => (
    files.map((file) => {
      const cachedPreview = fileCacheState[file.id];
      const revision = getAttachmentRevision(file);
      return cachedPreview?.uri && cachedPreview.revision === revision
        ? { ...file, localUri: cachedPreview.uri }
        : file;
    })
  ), [files, fileCacheState]);
  const photoFiles = useMemo(() => filesWithPreviewUris.filter(isImageAttachment), [filesWithPreviewUris]);
  const otherFiles = useMemo(() => filesWithPreviewUris.filter((file) => !isImageAttachment(file)), [filesWithPreviewUris]);
  const matches = (activeFileTab === "photos" ? photoFiles : otherFiles)
    .filter((file) => file.name.toLocaleLowerCase().includes(normalizedSearch));
  const fileUsage = useMemo(() => split || cleanup
    ? getFileUsage([...(schedules || []), ...(deletedSchedules || [])], createFileIdResolver(files), lang)
    : new Map(), [lang, schedules, deletedSchedules, files, split, cleanup]);

  const duplicateGroup = useMemo(() => {
    const groups = new Map();
    duplicates.forEach((ids, index) => ids.forEach(id => groups.set(id, index + 1)));
    return groups;
  }, [duplicates]);
  const visibleFiles = cleanup ? files.filter(file => file.storagePath && (
    cleanup === "largest" || (cleanup === "unused" && !fileUsage.has(file.id)) ||
    (cleanup === "duplicates" && duplicateGroup.has(file.id))
  ) && file.name.toLocaleLowerCase().includes(normalizedSearch)).sort((a, b) =>
    cleanup === "duplicates" ? duplicateGroup.get(a.id) - duplicateGroup.get(b.id) : b.size - a.size
  ) : matches;
  const selectedFile = visibleFiles.find(file => file.id === selectedFileId) || visibleFiles[0];
  // A link added on another device must not turn an unused-file selection into a linked one.
  const isChecked = file => checked.has(file.id) && (checked.get(file.id) || !fileUsage.has(file.id));
  const selection = cleanup ? visibleFiles.filter(isChecked) : [];
  const retainedCopies = useMemo(() => new Set(duplicates.map(ids =>
    ids.find(id => fileUsage.has(id)) ?? ids[0]
  )), [duplicates, fileUsage]);
  const extraCopies = cleanup === "duplicates" && visibleFiles.filter(file =>
    !retainedCopies.has(file.id) && !fileUsage.has(file.id));

  useEffect(() => {
    setCleanup(null);
    setChecked(new Map());
    setDuplicates([]);
  }, [user?.uid, global?.fileLibrary]);
  const chooseFilter = async filter => {
    setCleanup(filter);
    setChecked(new Map());
    setError("");
    setVisibleLimit(30);
    if (filter !== "duplicates") return;
    setDuplicates([]);
    setScanning(true);
    try {
      const groups = await findCloudDuplicates(files, user.uid);
      if (latestFilesRef.current === files) setDuplicates(groups);
    } catch {
      setFileError(t("settings.files.scan_error", lang));
    } finally {
      setScanning(false);
    }
  };
  const localUsage = files.filter((file) => file.storageMode === "local")
    .reduce((total, file) => total + file.size, 0);
  const cloudUsage = useMemo(() => getAttachmentLibraryUsage(files), [files]);
  const cloudFilesCount = files.filter((file) => file.storageMode !== "local").length;
  const localFilesCount = files.filter((file) => file.storageMode === "local").length;
  const usageRatio = Math.min(1, cloudUsage / storageLimitBytes);
  const usagePercent = Math.round(usageRatio * 100);
  const fileTabs = useMemo(() => ([
    {
      id: "photos",
      label: `${t("settings.files.photos_tab", lang)} (${photoFiles.length})`,
    },
    {
      id: "files",
      label: `${t("settings.files.other_files_tab", lang)} (${otherFiles.length})`,
    },
  ]), [lang, otherFiles.length, photoFiles.length]);

  const rememberPhotoPreview = useCallback((file) => {
    if (!file?.id || !isImageAttachment(file)) return;
    const previewUri = getAttachmentPreviewUri(file);
    if (!previewUri) return;

    const revision = getAttachmentRevision(file);
    setFileCacheState((currentCache) => {
      const currentEntry = currentCache[file.id];
      if (currentEntry?.uri === previewUri && currentEntry?.revision === revision) return currentCache;
      return {
        ...currentCache,
        [file.id]: { uri: previewUri, revision },
      };
    });
  }, []);

  useEffect(() => {
    fileCacheStateRef.current = fileCacheState;
  }, [fileCacheState]);

  useEffect(() => {
    let active = true;

    const loadVisibleCacheState = async () => {
      if (!visibleCacheTargets.length) return;
      const photos = activeFileTab === "photos";

      const missing = [];
      // Resolve on-device previews first. A slow download must not block
      // cached thumbnails further down the visible list.
      const batchSize = 10;
      for (let offset = 0; active && offset < visibleCacheTargets.length; offset += batchSize) {
        const batch = visibleCacheTargets.slice(offset, offset + batchSize);
        const updates = {};
        await Promise.all(batch.map(async (file) => {
          const revision = getAttachmentRevision(file);
          const current = fileCacheStateRef.current[file.id];
          if (!file.id || (isOnline && current?.uri && current.revision === revision)) return;
          const state = await getAttachmentCacheState(file, { includeUri: photos }).catch(() => null);
          const available = state?.status === "local" || state?.status === "source";
          if (!isOnline || available) {
            updates[file.id] = { uri: photos && available ? state.uri : "", revision, available };
          } else if (file.storageMode !== "local") {
            missing.push(file);
          }
        }));
        if (active && Object.keys(updates).length) {
          setFileCacheState((current) => ({ ...current, ...updates }));
        }
      }

      let index = 0;
      const downloadNext = async () => {
        while (active && index < missing.length) {
          const file = missing[index++];
          try {
            const prepared = await ensureLocalAttachment(file);
            if (active) rememberPhotoPreview(prepared);
          } catch {
            // The embedded preview remains usable. Opening the photo can retry.
          }
        }
      };
      await Promise.all([downloadNext(), downloadNext()]);
    };

    loadVisibleCacheState();
    return () => {
      active = false;
    };
  }, [activeFileTab, visibleCacheTargets, isOnline, rememberPhotoPreview]);

  const setLibraryFiles = useCallback((updater, deletedCloudFile = null) => {
    return setData((prev) => {
      if (!prev) return prev;
      const currentFiles = normalizeAttachmentLibrary(prev.global?.fileLibrary);
      const nextFiles = typeof updater === "function" ? updater(currentFiles) : updater;

      return {
        ...prev,
        global: {
          ...(prev.global || {}),
          fileLibrary: normalizeAttachmentLibrary(nextFiles),
          ...(deletedCloudFile?.storagePath ? {
            attachmentDeletionQueue: queueCloudDeletion(prev.global?.attachmentDeletionQueue, deletedCloudFile),
          } : {}),
          lastModified: Date.now(),
        },
      };
    }, { persistLocally: true });
  }, [setData]);

  const setLibraryAndRemoveReferences = useCallback((targets) => {
    const byId = new Map(targets.map(file => [file.id, file]));
    const now = Date.now();
    return setData((prev) => {
      if (!prev || latestFilesRef.current !== files) throw makeFileLibraryAttachmentError("library_changed");
      const current = normalizeAttachmentLibrary(prev.global?.fileLibrary);
      const removed = current.filter(file => {
        const selected = byId.get(file.id);
        return selected && file.storagePath === selected.storagePath && file.name === selected.name
          && file.size === selected.size && getAttachmentRevision(file) === getAttachmentRevision(selected);
      });
      if (removed.length !== targets.length) throw makeFileLibraryAttachmentError("library_changed");
      const resolveId = createFileIdResolver(current);
      if (cleanup) {
        const currentUsage = getFileUsage(prev.schedules || [], resolveId, lang);
        if (removed.some(file => currentUsage.has(file.id) && !fileUsage.has(file.id))) {
          throw makeFileLibraryAttachmentError("library_changed");
        }
      }
      const nextFiles = current.filter(file => !byId.has(file.id));
      const isRemoved = attachment => byId.has(resolveId(attachment));

      return {
        ...prev,
        global: {
          ...(prev.global || {}),
          fileLibrary: nextFiles,
          attachmentDeletionQueue: removed.reduce(queueCloudDeletion, prev.global?.attachmentDeletionQueue || []),
          lastModified: now,
        },
        schedules: Array.isArray(prev.schedules)
          ? prev.schedules.map((schedule) => removeFileReferencesFromSchedule(schedule, isRemoved, now))
          : prev.schedules,
      };
    }, { persistLocally: true });
  }, [setData, files, cleanup, fileUsage, lang]);

  const setFileError = useCallback((nextError) => {
    triggerHaptic("error");
    setError(nextError);
  }, []);

  const updateFileRecord = useCallback((file, deletedCloudFile = null) => {
    return setLibraryFiles((currentFiles) => upsertAttachmentLibraryFiles(currentFiles, [file]), deletedCloudFile);
  }, [setLibraryFiles]);

  const handleOpen = async (file, download = false) => {
    try {
      triggerHaptic("open");
      setError("");
      if (!download && isImageAttachment(file)) {
        openImagePreview({
          attachment: file,
          attachments: filesWithPreviewUris,
          onCacheStateChange: handlePreviewCacheStateChange,
          themeColors,
          lang,
        });
        return;
      }
      await trackOpening(file.id, () => openAttachment(file, { download }));
    } catch (openError) {
      setFileError(formatAttachmentError(openError, lang));
    }
  };

  const handleShare = async (file) => {
    try {
      triggerHaptic("open");
      setError("");
      await trackOpening(file.id, () => shareAttachment(file));
    } catch (shareError) {
      setFileError(formatAttachmentError(shareError, lang));
    }
  };

  const handlePreviewCacheStateChange = useCallback((file) => {
    rememberPhotoPreview(file);
  }, [rememberPhotoPreview]);

  const uploadLibraryPickResult = async (pickResult, fallbackTab = "files") => {
    const pickedFiles = pickResult?.attachments || [];
    const pickErrors = pickResult?.errors || [];

    if (!pickedFiles.length) {
      if (pickErrors.length) {
        setFileError(pickErrors.slice(0, 2).map((item) => formatAttachmentError(item, lang)).join("\n"));
      }
      return;
    }

    if (storageMode === "cloud") {
      const limitError = checkAttachmentStorage(latestFilesRef.current, pickedFiles, storageLimitBytes, true);
      if (limitError) throw limitError;
    }

    const uploadedFiles = await storeAttachmentDrafts(pickedFiles, {
      userId: user?.uid,
      storageMode,
    });
    const limitError = checkAttachmentStorage(latestFilesRef.current, uploadedFiles, storageLimitBytes);
    if (limitError) {
      await deleteStoredAttachments(uploadedFiles);
      throw limitError;
    }

    await setLibraryFiles((currentFiles) => upsertAttachmentLibraryFiles(currentFiles, uploadedFiles));
    uploadedFiles.forEach(rememberPhotoPreview);
    setActiveFileTab(uploadedFiles.some(isImageAttachment) ? "photos" : fallbackTab);

    if (pickErrors.length) {
      setError(pickErrors.slice(0, 2).map((item) => formatAttachmentError(item, lang)).join("\n"));
    } else {
      setError("");
    }
    triggerHaptic("success");
  };

  const handleAddLibraryFiles = async (picker, sourceId, fallbackTab = "files") => {
    if (addingRef.current || addingSource || busyFileId) return;

    addingRef.current = true;
    setAddingSource(sourceId);
    setError("");

    try {
      const pickResult = await picker({ currentCount: 0 });
      await uploadLibraryPickResult(pickResult, fallbackTab);
    } catch (addError) {
      setFileError(formatAttachmentError(addError, lang));
    } finally {
      addingRef.current = false;
      setAddingSource(null);
    }
  };

  const stopWebDropEvent = (event) => {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    event?.nativeEvent?.preventDefault?.();
    event?.nativeEvent?.stopPropagation?.();

    const dataTransfer = event?.dataTransfer || event?.nativeEvent?.dataTransfer;
    if (dataTransfer) dataTransfer.dropEffect = "copy";
  };

  const getWebDroppedFiles = (event) => (
    Array.from((event?.dataTransfer || event?.nativeEvent?.dataTransfer)?.files || [])
  );

  const handleWebDropEnter = (event) => {
    if (!isWebLayout) return;
    stopWebDropEvent(event);
    webDropDepthRef.current += 1;
    if (!addingSource && !busyFileId) setWebDropActive(true);
  };

  const handleWebDropLeave = (event) => {
    if (!isWebLayout) return;
    stopWebDropEvent(event);
    webDropDepthRef.current = Math.max(0, webDropDepthRef.current - 1);
    if (webDropDepthRef.current === 0) setWebDropActive(false);
  };

  const handleWebDrop = async (event) => {
    if (!isWebLayout) return;
    stopWebDropEvent(event);
    webDropDepthRef.current = 0;
    setWebDropActive(false);

    if (addingRef.current || addingSource || busyFileId) return;

    const droppedFiles = getWebDroppedFiles(event);
    if (!droppedFiles.length) return;

    addingRef.current = true;
    setAddingSource("drop");
    setError("");

    try {
      const pickResult = buildAttachmentPickResultFromWebFiles(droppedFiles, 0);
      await uploadLibraryPickResult(pickResult, "files");
    } catch (dropError) {
      setFileError(formatAttachmentError(dropError, lang));
    } finally {
      addingRef.current = false;
      setAddingSource(null);
    }
  };

  const webDropHandlersRef = useRef({ handleWebDropEnter, handleWebDropLeave, handleWebDrop });
  webDropHandlersRef.current = { handleWebDropEnter, handleWebDropLeave, handleWebDrop };

  useEffect(() => {
    if (!isWebLayout || typeof window === "undefined") return undefined;

    const preventBrowserFileOpen = (event) => {
      const types = Array.from(event?.dataTransfer?.types || []);
      if (!types.includes("Files")) return;
      event.preventDefault();
    };

    window.addEventListener("dragover", preventBrowserFileOpen, true);
    window.addEventListener("drop", preventBrowserFileOpen, true);

    return () => {
      window.removeEventListener("dragover", preventBrowserFileOpen, true);
      window.removeEventListener("drop", preventBrowserFileOpen, true);
    };
  }, [isWebLayout]);

  useEffect(() => {
    if (!isWebLayout) return undefined;

    const refNode = webDropZoneRef.current;
    const dropNode = typeof refNode?.addEventListener === "function"
      ? refNode
      : findNodeHandle(refNode);

    if (!dropNode || typeof dropNode.addEventListener !== "function") return undefined;

    const onDragEnter = (event) => webDropHandlersRef.current.handleWebDropEnter(event);
    const onDragLeave = (event) => webDropHandlersRef.current.handleWebDropLeave(event);
    const onDrop = (event) => webDropHandlersRef.current.handleWebDrop(event);

    dropNode.addEventListener("dragenter", onDragEnter);
    dropNode.addEventListener("dragover", stopWebDropEvent);
    dropNode.addEventListener("dragleave", onDragLeave);
    dropNode.addEventListener("drop", onDrop);

    return () => {
      dropNode.removeEventListener("dragenter", onDragEnter);
      dropNode.removeEventListener("dragover", stopWebDropEvent);
      dropNode.removeEventListener("dragleave", onDragLeave);
      dropNode.removeEventListener("drop", onDrop);
    };
  }, [isWebLayout]);

  const renderAddLibraryButton = ({ id, icon: Icon, label, picker, fallbackTab }) => {
    const isAdding = addingSource === id;
    const isDisabled = !!addingSource || !!busyFileId;

    return (
      <AppButton
        variant={isAdding ? "primary" : "secondary"}
        fullWidth
        icon={Icon}
        themeColors={themeColors}
        label={label}
        accessibilityLabel={label}
        disabled={isDisabled}
        loading={isAdding}
        onPress={() => handleAddLibraryFiles(picker, id, fallbackTab)}
        style={styles.addLibraryButton}
      />
    );
  };

  const startRename = (file) => {
    if (!file?.id || busyFileId) return;
    triggerHaptic("selection");
    setRenamingFileId(file.id);
    setRenameValue(file.name || "");
    setError("");
  };

  const cancelRename = () => {
    setRenamingFileId(null);
    setRenameValue("");
  };

  const saveRename = async (file) => {
    if (!file?.id || busyFileId) return;
    setBusyFileId(file.id);
    try {
      await updateFileRecord(renameAttachmentDisplayName(file, renameValue));
      cancelRename();
      setError("");
      triggerHaptic("success");
    } catch {
      setFileError(t("attachments.errors.cache_unavailable", lang));
    } finally {
      setBusyFileId(null);
    }
  };

  const makeLocalOnly = async (file) => {
    if (!file?.id || file.storageMode === "local") return;

    setBusyFileId(file.id);
    setError("");
    try {
      const prepared = await ensureLocalAttachment(file, { forceDownload: true });
      const localFile = {
        ...file,
        storageMode: "local",
        storagePath: null,
        downloadURL: null,
        cloudRevision: getAttachmentRevision(file) || Date.now(),
      };
      delete localFile.cacheState;
      delete localFile.cacheRevision;
      delete localFile.localUri;
      delete localFile.openUri;
      delete localFile.uri;
      const cachedLocalFile = await cacheAttachmentFromLocalUri(
        localFile,
        prepared.localUri || prepared.openUri,
        { required: true },
      );
      const cacheState = await getAttachmentCacheState(localFile, { includeUri: true });
      if (!cacheState?.uri || (cacheState.status !== "local" && cacheState.status !== "source")) {
        throw makeFileLibraryAttachmentError("cache_unavailable", { name: file.name });
      }
      await updateFileRecord(cachedLocalFile, file);
      rememberPhotoPreview(cachedLocalFile);
      triggerHaptic("success");
    } catch (localError) {
      setFileError(formatAttachmentError(localError, lang));
    } finally {
      setBusyFileId(null);
    }
  };

  const confirmMakeLocalOnly = async (file) => {
    const confirmed = await dialog.confirm({
      title: t("settings.files.local_only_title", lang),
      message: t("settings.files.local_only_confirm", lang),
      confirmLabel: t("settings.files.make_local", lang),
      destructive: true,
    });
    if (confirmed) makeLocalOnly(file);
  };

  const makeCloudSynced = async (file) => {
    if (!file?.id || file.storageMode !== "local") return;

    if (!user?.uid) {
      setFileError(t("attachments.errors.auth_required", lang));
      return;
    }

    setBusyFileId(file.id);
    setError("");
    try {
      const limitError = checkAttachmentStorage(latestFilesRef.current, [file], storageLimitBytes, true);
      if (limitError) throw limitError;

      const prepared = await ensureLocalAttachment(file);
      const uploadSource = { ...file };
      delete uploadSource.cacheKey;
      delete uploadSource.cacheState;
      delete uploadSource.cacheRevision;
      delete uploadSource.localUri;
      delete uploadSource.openUri;
      delete uploadSource.uri;
      const draft = {
        ...uploadSource,
        id: file.id,
        fileId: file.id,
        storageMode: "cloud",
        storagePath: null,
        downloadURL: null,
        localUri: prepared.localUri || prepared.openUri || file.localUri || file.uri,
        uri: prepared.openUri || prepared.localUri || file.uri,
        status: "pending",
      };
      const uploaded = await uploadAttachmentDraft(draft, { userId: user.uid });
      const finalError = checkAttachmentStorage(latestFilesRef.current, [uploaded], storageLimitBytes);
      if (finalError) {
        await deleteCloudAttachmentObject(uploaded);
        throw finalError;
      }

      const cloudFile = {
        ...uploaded,
        id: file.id,
        fileId: file.id,
        name: normalizeAttachmentDisplayNameForMimeType(file.name, uploaded.mimeType),
        createdAt: file.createdAt,
        storageMode: "cloud",
      };
      await updateFileRecord(cloudFile);
      rememberPhotoPreview(cloudFile);
      triggerHaptic("success");
    } catch (cloudError) {
      setFileError(formatAttachmentError(cloudError, lang));
    } finally {
      setBusyFileId(null);
    }
  };

  const deleteFiles = async targets => {
    if (!targets.length || busyFileId) return;
    setBusyFileId(targets[0].id);
    setError("");
    try {
      await setLibraryAndRemoveReferences(targets);
      await deleteLocalAttachmentCaches(targets);
      triggerHaptic("success");
    } catch (deleteError) {
      setFileError(formatAttachmentError(deleteError, lang));
    } finally {
      setBusyFileId(null);
    }
  };

  const confirmDeleteFile = async (file) => {
    const confirmed = await dialog.confirm({
      title: t("settings.files.delete_title", lang),
      message: interpolate(t("settings.files.delete_confirm", lang), {
        name: file?.name || t("attachments.file", lang),
      }),
      confirmLabel: t("common.delete", lang),
      destructive: true,
    });
    if (confirmed) deleteFiles([file]);
  };

  const confirmCleanup = async () => {
    const confirmed = await dialog.confirm({
      title: t("settings.files.bulk_title", lang, { count: selection.length }),
      message: t("settings.files.bulk_warning", lang),
      confirmLabel: t("common.delete", lang),
      destructive: true,
    });
    if (confirmed) await deleteFiles(selection);
  };

  const renderIconButton = ({ icon: Icon, color, onPress, disabled, label, danger }) => (
    <IconButton
      icon={Icon}
      iconSize={18}
      iconWeight="bold"
      iconColor={danger ? themeColors.dangerColor : color || themeColors.textColor2}
      themeColors={themeColors}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={{ backgroundColor: danger ? themeColors.dangerSoft : themeColors.backgroundColor3 }}
    />
  );

  const getFileLocationLabel = (file) => {
    const state = fileCacheState[file.id];
    if (!isOnline && state?.revision === getAttachmentRevision(file) && state.available !== undefined) {
      return t(state.available ? "attachments.available_offline" : "attachments.unavailable_offline", lang);
    }
    return t(file.storageMode === "local" ? "attachments.local_only" : "attachments.cloud_ready", lang);
  };

  const renderFileRow = (file) => {
    const Icon = getAttachmentIcon(file?.mimeType);
    const isBusy = !!busyFileId || !!addingSource;
    const isWorking = busyFileId === file.id || openingIds.includes(file.id);
    const isRenaming = renamingFileId === file.id;
    const modeLabel = getFileLocationLabel(file);
    const details = [
      formatFileSize(file.size, lang),
      modeLabel,
    ].filter(Boolean).join(" - ");

    return (
      <View
        key={file.id}
        style={[
          styles.fileRow,
          {
            borderBottomColor: themeColors.borderColor,
            opacity: isBusy && !isWorking ? 0.58 : 1,
          },
        ]}
      >
        <View style={[styles.fileIcon, { backgroundColor: themeColors.accentColor + "18" }]}>
          {isWorking ? <MorphingLoader size={18} color={themeColors.accentColor} />
            : <Icon size={20} color={themeColors.accentColor} weight="bold" />}
        </View>

        {isRenaming ? (
          <View style={styles.fileBody}>
            <TextInput
              value={renameValue}
              onChangeText={setRenameValue}
              onSubmitEditing={() => saveRename(file)}
              placeholder={t("attachments.rename_placeholder", lang)}
              placeholderTextColor={themeColors.textColor2 + "80"}
              returnKeyType="done"
              selectTextOnFocus
              maxLength={140}
              accessibilityLabel={t("attachments.rename_placeholder", lang)}
              autoCorrect={false}
              style={[
                styles.renameInput,
                {
                  color: themeColors.textColor,
                  borderColor: themeColors.borderColor,
                  backgroundColor: themeColors.backgroundColor,
                },
              ]}
            />
            {!!details && (
              <Text style={[styles.fileDetails, { color: themeColors.textColor2 }]} numberOfLines={1}>
                {details}
              </Text>
            )}
          </View>
        ) : (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`${file.name || t("attachments.file", lang)}${details ? `. ${details}` : ""}`}
            accessibilityHint={getAttachmentOpenHint(file, lang)}
            accessibilityState={{ disabled: isBusy, busy: isWorking }} aria-disabled={isBusy} aria-busy={isWorking}
            activeOpacity={0.72}
            style={styles.fileBody}
            disabled={isBusy}
            onPress={() => handleOpen(file)}
          >
            <Text style={[styles.fileName, { color: themeColors.textColor }]} numberOfLines={1}>
              {file.name || t("attachments.file", lang)}
            </Text>
            {!!details && (
              <Text style={[styles.fileDetails, { color: themeColors.textColor2 }]} numberOfLines={1}>
                {details}
              </Text>
            )}
          </TouchableOpacity>
        )}

        <View style={styles.actions}>
          {isRenaming ? (
            <>
              {renderIconButton({
                icon: Check,
                color: themeColors.accentTextColor,
                disabled: isBusy,
                label: t("attachments.rename_save", lang),
                onPress: () => saveRename(file),
              })}
              {renderIconButton({
                icon: X,
                disabled: isBusy,
                label: t("attachments.rename_cancel", lang),
                onPress: cancelRename,
              })}
            </>
          ) : (
            <>
              {renderIconButton({
                icon: PencilSimple,
                disabled: isBusy,
                label: t("attachments.rename", lang),
                onPress: () => startRename(file),
              })}
              {renderIconButton({
                icon: DownloadSimple,
                disabled: isBusy,
                label: t("attachments.download", lang),
                onPress: () => handleOpen(file, true),
              })}
              {Platform.OS === "android" && renderIconButton({
                icon: ShareNetwork,
                disabled: isBusy,
                label: getAttachmentShareLabel(lang),
                onPress: () => handleShare(file),
              })}
              {renderIconButton({
                icon: file.storageMode === "local" ? CloudArrowUp : CloudSlash,
                color: file.storageMode === "local" ? themeColors.accentTextColor : themeColors.textColor2,
                disabled: isBusy || !isOnline || (file.storageMode === "local" && !user?.uid),
                label: file.storageMode === "local"
                  ? t("settings.files.make_cloud", lang)
                  : t("settings.files.make_local", lang),
                onPress: () => (
                  file.storageMode === "local"
                    ? makeCloudSynced(file)
                    : confirmMakeLocalOnly(file)
                ),
              })}
              {renderIconButton({
                icon: Trash,
                disabled: isBusy,
                danger: true,
                label: t("attachments.delete", lang),
                onPress: () => confirmDeleteFile(file),
              })}
            </>
          )}
        </View>
      </View>
    );
  };

  const renderPhotoRow = (file) => {
    const isBusy = !!busyFileId || !!addingSource;
    const isWorking = busyFileId === file.id || openingIds.includes(file.id);
    const isRenaming = renamingFileId === file.id;
    const previewUri = getAttachmentPreviewUri(file);
    const modeLabel = getFileLocationLabel(file);
    const details = [
      formatFileSize(file.size, lang),
      modeLabel,
    ].filter(Boolean).join(" - ");

    return (
      <View
        key={file.id}
        style={[
          styles.photoRow,
          {
            borderBottomColor: themeColors.borderColor,
            opacity: isBusy && !isWorking ? 0.58 : 1,
          },
        ]}
      >
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={`${file.name || t("attachments.file", lang)} ${t("attachments.open", lang)}`}
          accessibilityState={{ disabled: isBusy, busy: isWorking }} aria-disabled={isBusy} aria-busy={isWorking}
          activeOpacity={0.74}
          disabled={isBusy}
          onPress={() => handleOpen(file)}
          style={[
            styles.photoThumb,
            { backgroundColor: themeColors.backgroundColor3 },
          ]}
        >
          <StagedAttachmentImage
            uri={previewUri}
            attachment={file}
            resizeMode="cover"
            baseColor={themeColors.backgroundColor3}
            style={styles.photoThumbImage}
          />
          {isWorking && <View style={[styles.photoThumbLoader, { backgroundColor: themeColors.scrimColor }]}>
            <MorphingLoader size={28} color="#FFFFFF" />
          </View>}
        </TouchableOpacity>

        <View style={styles.photoSide}>
          {isRenaming ? (
            <View style={styles.fileBody}>
              <TextInput
                value={renameValue}
                accessibilityLabel={t('attachments.rename_placeholder', lang)}
                onChangeText={setRenameValue}
                onSubmitEditing={() => saveRename(file)}
                placeholder={t("attachments.rename_placeholder", lang)}
                placeholderTextColor={themeColors.textColor2 + "80"}
                returnKeyType="done"
                selectTextOnFocus
                maxLength={140}
                style={[
                  styles.renameInput,
                  {
                    color: themeColors.textColor,
                    borderColor: themeColors.borderColor,
                    backgroundColor: themeColors.backgroundColor,
                  },
                ]}
              />
              {!!details && (
                <Text style={[styles.fileDetails, { color: themeColors.textColor2 }]} numberOfLines={1}>
                  {details}
                </Text>
              )}
            </View>
          ) : (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`${file.name || t("attachments.file", lang)}${details ? `. ${details}` : ""}`}
              accessibilityState={{ disabled: isBusy, busy: isWorking }} aria-disabled={isBusy} aria-busy={isWorking}
              activeOpacity={0.72}
              disabled={isBusy}
              onPress={() => handleOpen(file)}
              style={styles.fileBody}
            >
              <Text style={[styles.fileName, { color: themeColors.textColor }]} numberOfLines={1}>
                {file.name || t("attachments.file", lang)}
              </Text>
              {!!details && (
                <Text style={[styles.fileDetails, { color: themeColors.textColor2 }]} numberOfLines={1}>
                  {details}
                </Text>
              )}
            </TouchableOpacity>
          )}

          <View style={[styles.actions, styles.photoActions]}>
            {isRenaming ? (
              <>
                {renderIconButton({
                  icon: Check,
                  color: themeColors.accentTextColor,
                  disabled: isBusy,
                  label: t("attachments.rename_save", lang),
                  onPress: () => saveRename(file),
                })}
                {renderIconButton({
                  icon: X,
                  disabled: isBusy,
                  label: t("attachments.rename_cancel", lang),
                  onPress: cancelRename,
                })}
              </>
            ) : (
              <>
                {renderIconButton({
                  icon: PencilSimple,
                  disabled: isBusy,
                  label: t("attachments.rename", lang),
                  onPress: () => startRename(file),
                })}
                {renderIconButton({
                  icon: DownloadSimple,
                  disabled: isBusy,
                  label: t("attachments.download", lang),
                  onPress: () => handleOpen(file, true),
                })}
                {Platform.OS === "android" && renderIconButton({
                  icon: ShareNetwork,
                  disabled: isBusy,
                  label: getAttachmentShareLabel(lang),
                  onPress: () => handleShare(file),
                })}
                {renderIconButton({
                  icon: file.storageMode === "local" ? CloudArrowUp : CloudSlash,
                  color: file.storageMode === "local" ? themeColors.accentTextColor : themeColors.textColor2,
                  disabled: isBusy || !isOnline || (file.storageMode === "local" && !user?.uid),
                  label: file.storageMode === "local"
                    ? t("settings.files.make_cloud", lang)
                    : t("settings.files.make_local", lang),
                  onPress: () => (
                    file.storageMode === "local"
                      ? makeCloudSynced(file)
                      : confirmMakeLocalOnly(file)
                  ),
                })}
                {renderIconButton({
                  icon: Trash,
                  disabled: isBusy,
                  danger: true,
                  label: t("attachments.delete", lang),
                  onPress: () => confirmDeleteFile(file),
                })}
              </>
            )}
          </View>
        </View>
      </View>
    );
  };

  const renderEmptyState = () => {
    if (search.trim()) return <View style={styles.emptyState}>
      <Text style={[styles.emptyText, { color: themeColors.textColor2 }]}>{t("settings.files.no_results", lang)}</Text>
    </View>;
    const emptyTitle = files.length === 0
      ? t("settings.files.empty_title", lang)
      : activeFileTab === "photos"
        ? t("settings.files.empty_photos_title", lang)
        : t("settings.files.empty_other_title", lang);
    const emptyDesc = files.length === 0
      ? t("settings.files.empty_desc", lang)
      : activeFileTab === "photos"
        ? t("settings.files.empty_photos_desc", lang)
        : t("settings.files.empty_other_desc", lang);

    const EmptyIcon = files.length > 0 && activeFileTab !== "photos" ? File : ImageIcon;

    return (
      <View accessibilityRole="text" style={[styles.emptyState, styles.emptyLibrary]}>
        <EmptyIcon size={36} color={themeColors.accentTextColor} weight="duotone" />
        <Text style={[styles.emptyTitle, { color: themeColors.textColor }]}>
          {emptyTitle}
        </Text>
        <Text style={[styles.emptyText, styles.emptyDescription, { color: themeColors.textColor2 }]}>
          {emptyDesc}
        </Text>
      </View>
    );
  };

  const searchInput = (
    <TextInput
      value={search}
      onChangeText={setSearch}
      accessibilityLabel={t("settings.files.search", lang)}
      placeholder={t("settings.files.search", lang)}
      placeholderTextColor={themeColors.textColor2}
      autoCorrect={false}
      style={[styles.renameInput, styles.searchInput, split && styles.toolbarSearch,
        { color: themeColors.textColor, backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor, minHeight: 44 }]}
    />
  );

  return (
    <SettingsScreenLayout contentContainerStyle={styles.container} wideContent>
      <SettingsGroup
        themeColors={themeColors}
        title={t("settings.files.storage_title", lang)}
      >
        <View style={styles.storagePanel}>
          <View style={styles.storageHeader}>
            <View style={[styles.storageIcon, { backgroundColor: themeColors.accentColor + "18" }]}>
              {showCloudUsage ? <Cloud size={22} color={themeColors.accentColor} weight="bold" /> : <File size={22} color={themeColors.accentColor} weight="bold" />}
            </View>
            <View style={styles.storageTextBlock}>
              <Text style={[styles.storageValue, { color: themeColors.textColor }]}>
                {showCloudUsage ? interpolate(t("settings.files.storage_used", lang), {
                  used: formatFileSize(cloudUsage, lang) || formatFileSize(0, lang, true),
                  limit: formatFileSize(storageLimitBytes, lang),
                }) : t("settings.files.local_usage", lang, { used: formatFileSize(localUsage, lang) || formatFileSize(0, lang, true) })}
              </Text>
              <Text style={[styles.storageMeta, { color: themeColors.textColor2 }]}>
                {user?.uid ? interpolate(t("settings.files.storage_counts", lang), {
                  cloud: cloudFilesCount,
                  local: localFilesCount,
                }) : t("settings.files.file_count", lang, { count: localFilesCount })}
              </Text>
            </View>
            {showCloudUsage && <Text
              style={[
                styles.storagePercent,
                {
                  color: usageRatio >= 0.9 ? themeColors.dangerColor : themeColors.accentTextColor,
                  backgroundColor: usageRatio >= 0.9 ? themeColors.dangerSoft : themeColors.accentColor + "14",
                },
              ]}
              numberOfLines={1}
            >
              {usagePercent}%
            </Text>}
          </View>

          {showCloudUsage && <View style={[styles.usageTrack, { backgroundColor: themeColors.backgroundColor3 }]}>
            <View
              style={[
                styles.usageFill,
                {
                  width: `${Math.round(usageRatio * 100)}%`,
                  backgroundColor: usageRatio >= 0.9 ? themeColors.dangerFill : themeColors.accentColor,
                },
              ]}
            />
          </View>}
          {showCloudUsage && usageRatio >= 0.8 && <>
            <Text accessibilityRole="alert" style={{ color: usageRatio >= 0.9 ? themeColors.dangerColor : themeColors.textColor }}>
              {t(usageRatio >= 1 ? "premium.storage_full" : "premium.storage_warning", lang)}
            </Text>
            {orbitEnabled && !isPremium && <AppButton label={t("premium.storage", lang)} themeColors={themeColors} variant="tinted"
              onPress={() => navigation.navigate("Premium")} />}
          </>}
          {!!user?.uid && cloudFilesCount > 0 && <View style={styles.filters}>
            {["largest", "unused", "duplicates"].map(key => <AppButton key={key}
              themeColors={themeColors} variant={cleanup === key ? "tinted" : "secondary"}
              disabled={scanning || !!busyFileId || (key === "duplicates" && !isOnline)}
              label={t("settings.files." + key, lang)} onPress={() => chooseFilter(cleanup === key ? null : key)} />)}
          </View>}
        </View>
      </SettingsGroup>

      {!!user?.uid && isOnline && <TabSwitcher
        tabs={[{ id: "local", label: t("attachments.save_local", lang) }, { id: "cloud", label: t("attachments.save_cloud", lang) }]}
        activeTab={storageMode}
        onTabPress={(value) => { if (!addingSource) setStorageMode(value); }}
        themeColors={themeColors}
      />}
      <Text style={[styles.emptyText, styles.uploadHint, { color: themeColors.textColor2 }]}>
        {t(user?.uid && !isOnline ? "attachments.offline_hint" : storageMode === "local" ? "attachments.local_hint"
          : cloudUsage >= storageLimitBytes ? "attachments.cloud_full_hint" : "attachments.cloud_hint", lang)}
      </Text>

      {isWebLayout ? (
        <View
          ref={webDropZoneRef}
          style={[
            styles.webUploadPanel,
            isCompact && styles.webUploadPanelCompact,
            {
              backgroundColor: webDropActive ? themeColors.accentColor + "14" : themeColors.backgroundColor2,
              borderColor: webDropActive ? themeColors.accentColor : themeColors.borderColor,
              borderWidth: webDropActive ? 2 : 1,
              boxShadow: webDropActive ? `0 12px 28px ${themeColors.accentColor}26` : "none",
              transform: [{ scale: webDropActive ? 1.01 : 1 }],
            },
          ]}
        >
          <View
            style={[
              styles.webUploadIcon,
              { backgroundColor: webDropActive ? themeColors.accentColor : themeColors.accentColor + "18" },
            ]}
          >
            {addingSource === "drop" ? <MorphingLoader size={22} color={themeColors.accentColor} />
              : <CloudArrowUp size={24} color={webDropActive ? themeColors.textOnAccent : themeColors.accentColor} weight="bold" />}
          </View>
          <View style={[styles.webUploadTextBlock, isCompact && styles.webUploadTextBlockCompact]}>
            <Text style={[styles.webUploadTitle, { color: themeColors.textColor }]} numberOfLines={1}>
              {addingSource === "drop"
                ? t("settings.files.adding_file", lang)
                : webDropActive
                  ? t("settings.files.web_drop_active", lang)
                  : t("settings.files.web_drop_title", lang)}
            </Text>
            <Text style={[styles.webUploadDesc, { color: themeColors.textColor2 }]} numberOfLines={2}>
              {t("settings.files.web_drop_desc", lang)}
            </Text>
          </View>
          <View style={[styles.webUploadButtonWrap, isCompact && styles.webUploadButtonWrapCompact]}>
            {renderAddLibraryButton({
              id: "files",
              icon: Paperclip,
              label: t("settings.files.web_upload_action", lang),
              picker: pickAttachmentFiles,
              fallbackTab: "files",
            })}
          </View>
        </View>
      ) : (
        <View style={styles.addActionRow}>
          {renderAddLibraryButton({
            id: "files",
            icon: Paperclip,
            label: t("settings.files.add_files", lang),
            picker: pickAttachmentFiles,
            fallbackTab: "files",
          })}
          {renderAddLibraryButton({
            id: "photo",
            icon: Camera,
            label: t("attachments.add_photo", lang),
            picker: captureAttachmentPhoto,
            fallbackTab: "photos",
          })}
          {renderAddLibraryButton({
            id: "gallery",
            icon: ImageIcon,
            label: t("settings.files.add_gallery", lang),
            picker: pickAttachmentPhotos,
            fallbackTab: "photos",
          })}
        </View>
      )}

      {/* Beside the settings menu the file type and the search share one toolbar row. */}
      <View style={[styles.libraryTabs, split && styles.libraryToolbar]}>
        <View style={split && styles.toolbarTabs}>
          <TabSwitcher
            tabs={fileTabs}
            activeTab={activeFileTab}
            onTabPress={value => { setActiveFileTab(value); chooseFilter(null); }}
            themeColors={themeColors}
            containerBorderColor={themeColors.borderColor}
            style={styles.libraryTabSwitcher}
          />
        </View>
        {searchInput}
      </View>

      {activeFileTab === "files" && <Text style={[styles.emptyText, styles.libraryHint, { color: themeColors.textColor2 }]}>
        {t(Platform.OS === "web" ? "attachments.documents_web_hint" : "attachments.documents_native_hint", lang)}
      </Text>}

      {!!error && (
        <View accessibilityRole="alert" style={[styles.errorBox, { borderColor: themeColors.dangerColor + "30", backgroundColor: themeColors.dangerSoft }]}>
          <WarningCircle size={18} color={themeColors.dangerColor} weight="bold" />
          <Text style={[styles.errorText, { color: themeColors.dangerColor }]}>{error}</Text>
        </View>
      )}

      <SettingsGroup
        themeColors={themeColors}
        title={cleanup ? t("settings.files." + cleanup, lang) : activeFileTab === "photos"
          ? t("settings.files.photos_tab", lang)
          : t("settings.files.other_files_tab", lang)}
      >
        {cleanup ? <View style={styles.storagePanel}>
          {scanning ? <View accessibilityRole="progressbar" accessibilityLabel={t("settings.files.scanning", lang)} style={styles.scanning}>
            <MorphingLoader size={22} color={themeColors.textColor2} />
            <Text style={{ color: themeColors.textColor2 }}>{t("settings.files.scanning", lang)}</Text>
          </View> : visibleFiles.length === 0 ? <Text style={{ color: themeColors.textColor2 }}>
            {t("settings.files.no_matches", lang)}
          </Text> : <>
            <View style={styles.filters}>
              <AppButton variant="secondary" themeColors={themeColors} disabled={!!busyFileId}
                label={t("common.close", lang)} onPress={() => chooseFilter(null)} />
              {cleanup === "unused" && <AppButton variant="secondary" themeColors={themeColors}
                label={t("settings.files.select_unused", lang)} disabled={!!busyFileId}
                onPress={() => setChecked(new Map(visibleFiles.map(file => [file.id, false])))} />}
              {cleanup === "duplicates" && <AppButton variant="secondary" themeColors={themeColors}
                label={t("settings.files.select_copies", lang)} disabled={!!busyFileId || !extraCopies.length}
                onPress={() => setChecked(new Map(extraCopies.map(file => [file.id, false])))} />}
              <AppButton variant="dangerSoft" themeColors={themeColors} disabled={!selection.length || !!busyFileId} loading={!!busyFileId}
                label={t("settings.files.bulk_remove", lang, { size: formatFileSize(getAttachmentLibraryUsage(selection), lang, true) })}
                onPress={confirmCleanup} />
            </View>
            {visibleFiles.slice(0, visibleLimit).map(file => {
              const on = isChecked(file);
              const info = [cleanup === "duplicates" && "#" + duplicateGroup.get(file.id),
                formatFileSize(file.size, lang), ...(fileUsage.get(file.id) || [])].filter(Boolean).join(" · ");
              return <SelectionButton key={file.id} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
                accessibilityLabel={[file.name, info].join(", ")}
                disabled={!!busyFileId} style={[styles.cleanupRow, { backgroundColor: on ? themeColors.accentSoft : themeColors.backgroundColor }]}
                onPress={() => setChecked(previous => {
                  const next = new Map(previous);
                  if (on) next.delete(file.id);
                  else next.set(file.id, fileUsage.has(file.id));
                  return next;
                })}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: themeColors.textColor }}>{file.name}</Text>
                  <Text style={{ color: themeColors.textColor2 }}>{info}</Text>
                </View>
                {on && <Check size={20} color={themeColors.accentTextColor} />}
              </SelectionButton>;
            })}
          </>}
        </View> : visibleFiles.length === 0 ? (
          renderEmptyState()
        ) : split ? (
          <View style={styles.fileSplit}>
            <View accessibilityRole="table" style={styles.fileTable}>
              <View accessibilityRole="row" style={styles.tableRow}>
                {["file_name", "file_type", "file_size", "file_used_in", "file_date"].map((key, index) => (
                  <Text key={key} accessibilityRole="columnheader" style={[
                    styles.tableCell, index === 0 && styles.nameCell, { color: themeColors.textColor2, fontWeight: "700" },
                  ]}>{t(`settings.layer.${key}`, lang)}</Text>
                ))}
              </View>
              {visibleFiles.slice(0, visibleLimit).map(file => (
                <View key={file.id} accessibilityRole="row" style={[styles.tableRow, {
                  borderTopColor: themeColors.borderColor,
                  backgroundColor: file.id === selectedFile?.id ? themeColors.accentColor + "18" : "transparent",
                }]}>
                  <View accessibilityRole="cell" style={[styles.tableCell, styles.nameCell]}>
                    <TouchableOpacity accessibilityRole="button" aria-current={file.id === selectedFile?.id ? "true" : undefined}
                      onPress={() => setSelectedFileId(file.id)} style={styles.fileSelect}>
                      <Text numberOfLines={2} style={{ color: themeColors.textColor, fontWeight: "600" }}>{file.name}</Text>
                    </TouchableOpacity>
                  </View>
                  {[
                    file.mimeType?.split("/")[1],
                    formatFileSize(file.size, lang),
                    [...(fileUsage.get(file.id) || [])].join(", "),
                    file.createdAt && new Date(file.createdAt).toLocaleDateString(getLocale(lang)),
                  ].map((value, index) => (
                    <Text key={index} accessibilityRole="cell" numberOfLines={2}
                      style={[styles.tableCell, { color: themeColors.textColor2 }]}>{value || "—"}</Text>
                  ))}
                </View>
              ))}
            </View>
            {selectedFile && <View style={[styles.fileInspector, { backgroundColor: themeColors.backgroundColor }]}>
              {isImageAttachment(selectedFile) && <StagedAttachmentImage
                uri={getAttachmentPreviewUri(selectedFile)} attachment={selectedFile} resizeMode="contain"
                baseColor={themeColors.backgroundColor3} style={styles.filePreview} />}
              {renderFileRow(selectedFile)}
            </View>}
          </View>
        ) : (
          visibleFiles.slice(0, visibleLimit).map((file) => (
            activeFileTab === "photos" ? renderPhotoRow(file) : renderFileRow(file)
          ))
        )}
      </SettingsGroup>
      {visibleFiles.length > visibleLimit && (
        <AppButton
          variant="ghost"
          fullWidth
          themeColors={themeColors}
          label={t("settings.files.show_more", lang)}
          onPress={() => setVisibleLimit((limit) => limit + 30)}
        />
      )}
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  filters: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  scanning: { flexDirection: "row", alignItems: "center", gap: 10 },
  cleanupRow: { flexDirection: "row", alignItems: "center", padding: 12, gap: 8, borderRadius: 12 },
  fileSplit: { flexDirection: 'row', alignItems: 'flex-start', padding: 12, gap: 12 },
  fileTable: { flex: 2, minWidth: 0 },
  tableRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 6, minHeight: 42, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'transparent' },
  tableCell: { flex: 1, minWidth: 0, fontSize: 12 },
  nameCell: { flex: 1.8 },
  fileSelect: { minHeight: 44, justifyContent: 'center' },
  fileInspector: { flex: 1, minWidth: 0, borderRadius: 12, overflow: 'hidden' },
  filePreview: { width: '100%', height: 180 },
  container: {
    paddingHorizontal: 16,
  },
  storagePanel: {
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  storageHeader: {
    flexDirection: "row",
    alignItems: "center",
  },
  storageIcon: {
    width: 38,
    height: 38,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  storageTextBlock: {
    flex: 1,
    minWidth: 0,
  },
  storageValue: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: "800",
  },
  storageMeta: {
    marginTop: 2,
    fontSize: 13,
    lineHeight: 18,
  },
  storagePercent: {
    flexShrink: 0,
    minWidth: 54,
    marginLeft: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    overflow: "hidden",
    textAlign: "center",
    fontSize: 13,
    lineHeight: 17,
    fontWeight: "900",
  },
  usageTrack: {
    height: 8,
    borderRadius: 4,
    overflow: "hidden",
    marginTop: 14,
  },
  usageFill: {
    height: "100%",
    borderRadius: 4,
  },
  addActionRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 12,
  },
  addLibraryButton: {
    flex: 1,
  },
  webUploadPanel: {
    minHeight: 92,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderStyle: "dashed",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    marginBottom: 12,
  },
  webUploadIcon: {
    width: 46,
    height: 46,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  webUploadTextBlock: {
    flex: 1,
    minWidth: 0,
    marginRight: 12,
  },
  webUploadTitle: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "700",
  },
  webUploadDesc: {
    marginTop: 3,
    fontSize: 13,
    lineHeight: 18,
  },
  webUploadButtonWrap: {
    width: 184,
    maxWidth: "34%",
  },
  // A phone-width window has no room for the button beside the text, so it moves to its own line.
  webUploadPanelCompact: {
    flexWrap: "wrap",
  },
  webUploadTextBlockCompact: {
    marginRight: 0,
  },
  webUploadButtonWrapCompact: {
    width: "100%",
    maxWidth: "100%",
    marginTop: 12,
  },
  libraryTabs: {
    gap: 12,
    marginBottom: 16,
  },
  libraryToolbar: {
    flexDirection: "row",
    alignItems: "stretch",
  },
  toolbarTabs: {
    width: 360,
    maxWidth: "50%",
  },
  libraryHint: {
    marginTop: 0,
    marginBottom: 16,
  },
  libraryTabSwitcher: {
    marginBottom: 0,
  },
  searchInput: {
    borderRadius: 12,
    fontWeight: "400",
  },
  // Stretches to the switcher's height.
  toolbarSearch: {
    flex: 1,
    minWidth: 0,
  },
  errorBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 14,
  },
  errorText: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "700",
    marginLeft: 8,
  },
  emptyState: {
    minHeight: 92,
    justifyContent: "center",
    paddingHorizontal: 16,
    paddingVertical: 18,
  },
  emptyLibrary: { alignItems: "center", paddingVertical: 28 },
  emptyDescription: { textAlign: "center" },
  emptyTitle: {
    marginTop: 10,
    fontSize: 16,
    lineHeight: 21,
    fontWeight: "800",
  },
  uploadHint: { marginBottom: 12 },
  emptyText: {
    marginTop: 4,
    fontSize: 13,
    lineHeight: 18,
  },
  fileRow: {
    minHeight: 78,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  fileIcon: {
    width: 36,
    height: 36,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
  },
  fileBody: {
    flex: 1,
    minWidth: 0,
    marginRight: 10,
  },
  fileName: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "800",
  },
  fileDetails: {
    marginTop: 2,
    fontSize: 13,
    lineHeight: 18,
  },
  renameInput: {
    minHeight: 44,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: Platform.OS === "web" ? 5 : 0,
    fontSize: 15,
    lineHeight: 19,
    fontWeight: "700",
  },
  actions: {
    flexShrink: 0,
    maxWidth: 220,
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: Platform.OS === "web" ? 6 : 4,
  },
  photoRow: {
    minHeight: 116,
    flexDirection: "row",
    alignItems: "stretch",
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  photoThumb: {
    width: 92,
    height: 92,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    marginRight: 12,
  },
  photoThumbImage: {
    width: "100%",
    height: "100%",
  },
  photoThumbLoader: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  photoSide: {
    flex: 1,
    minWidth: 0,
    justifyContent: "space-between",
  },
  photoActions: {
    alignSelf: "flex-end",
    marginTop: 10,
  },
});
