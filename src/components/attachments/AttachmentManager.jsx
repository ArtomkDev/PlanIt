import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Image,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import TextInput from '../ui/AppTextInput';
import {
  ArrowUpRight,
  Camera,
  Check,
  DownloadSimple,
  Files,
  Image as ImageIcon,
  Paperclip,
  PencilSimple,
  ShareNetwork,
  Trash,
  WarningCircle,
  X,
} from "phosphor-react-native";

import {
  captureAttachmentPhoto,
  buildAttachmentPickResultFromWebFiles,
  checkAttachmentStorage,
  deleteStoredAttachments,
  formatAttachmentError,
  makeAttachmentError,
  formatFileSize,
  getAttachmentShareLabel,
  getAttachmentCacheState,
  isImageAttachment,
  MAX_ATTACHMENT_SIZE_BYTES,
  MAX_ATTACHMENTS_PER_ENTITY,
  createAttachmentReference,
  getAttachmentLibraryUsage,
  getAttachmentOpenHint,
  getAttachmentTypeLabel,
  normalizeAttachmentDraftList,
  normalizeAttachmentLibrary,
  openAttachment,
  pickAttachmentFiles,
  pickAttachmentMedia,
  renameAttachmentDisplayName,
  resolveAttachmentList,
  shareAttachment,
  upsertAttachmentLibraryFiles,
  storeAttachmentDrafts,
} from "../../services/attachmentService";
import MorphingLoader from "../ui/MorphingLoader";
import TabSwitcher from "../ui/TabSwitcher";
import useAttachmentOpening from "../../hooks/useAttachmentOpening";
import { t, formatText as interpolate } from "../../utils/i18n";
import { triggerHaptic } from "../../utils/haptics";
import { useScheduleSync } from "../../context/ScheduleProvider";
import { getAccountStorageLimit } from "../../config/attachmentQuota";
import { useAccountAccess } from "../../pages/Settings/AccountAccessContext";
import { useAttachmentImagePreview } from "../../context/AttachmentImagePreviewContext";
import { getAttachmentIcon } from "./attachmentIcon";

const getCacheLabel = (status, isOnline, lang) => {
  if (!status) return null;
  const available = status === "local" || status === "source";
  if (!isOnline) return t(available ? "attachments.available_offline" : "attachments.unavailable_offline", lang);
  if (available) return t("attachments.local_ready", lang);
  if (status === "stale") return t("attachments.needs_update", lang);
  return status === "remote" ? t("attachments.cloud_ready", lang) : null;
};

const hasFinePointer = () => typeof window !== "undefined" && !!window.matchMedia?.("(pointer: fine)").matches;

export default function AttachmentManager({
  attachments,
  onChange,
  onRemoveStoredAttachment,
  onUploadedAttachments,
  onUploadStateChange,
  fileLibrary,
  onFileLibraryChange,
  userId,
  disabled = false,
  uploadState,
  themeColors,
  lang,
  enableFileDrop = false,
}) {
  const [localError, setLocalError] = useState("");
  const [internalUploadState, setInternalUploadState] = useState({ uploading: false });
  const [cacheStates, setCacheStates] = useState({});
  const [renameSource, setRenameSource] = useState(null);
  const [renameValue, setRenameValue] = useState("");
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [librarySearch, setLibrarySearch] = useState("");
  const [libraryLimit, setLibraryLimit] = useState(20);
  const { isOnline } = useScheduleSync();
  const { isPremium } = useAccountAccess();
  const storageLimitBytes = getAccountStorageLimit(isPremium);
  const [preferredStorageMode, setStorageMode] = useState("cloud");
  const storageMode = userId && isOnline ? preferredStorageMode : "local";
  const [dropActive, setDropActive] = useState(false);
  const pickerBusyRef = useRef(false);
  const { openingIds, trackOpening } = useAttachmentOpening();
  const { openImagePreview } = useAttachmentImagePreview();
  const activeUploadState = uploadState || internalUploadState;
  const normalizedAttachments = useMemo(
    () => normalizeAttachmentDraftList(attachments),
    [attachments]
  );
  const normalizedFileLibrary = useMemo(
    () => normalizeAttachmentLibrary(fileLibrary),
    [fileLibrary]
  );
  const displayAttachments = useMemo(
    () => resolveAttachmentList(normalizedAttachments, normalizedFileLibrary),
    [normalizedAttachments, normalizedFileLibrary]
  );
  const attachedFileIds = useMemo(() => new Set(
    normalizedAttachments
      .map((attachment) => attachment.fileId || attachment.libraryId || null)
      .filter(Boolean)
  ), [normalizedAttachments]);
  const availableLibraryFiles = useMemo(() => {
    if (!libraryOpen) return [];
    const search = librarySearch.trim().toLocaleLowerCase();
    return normalizedFileLibrary.filter(file => !attachedFileIds.has(file.id)
      && (!search || file.name.toLocaleLowerCase().includes(search)));
  }, [attachedFileIds, normalizedFileLibrary, libraryOpen, librarySearch]);
  const cloudStorageUsed = useMemo(
    () => getAttachmentLibraryUsage(normalizedFileLibrary),
    [normalizedFileLibrary]
  );

  const mountedRef = useRef(true);
  const latestAttachmentsRef = useRef(normalizedAttachments);
  const latestFileLibraryRef = useRef(normalizedFileLibrary);
  const displayAttachmentsRef = useRef(displayAttachments);
  latestAttachmentsRef.current = normalizedAttachments;
  latestFileLibraryRef.current = normalizedFileLibrary;
  displayAttachmentsRef.current = displayAttachments;
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const displayAttachmentsCacheKey = useMemo(() => (
    displayAttachments
      .map((attachment) => [
        attachment?.id || "",
        attachment?.cacheKey || "",
        attachment?.cloudRevision || "",
        attachment?.size || "",
        attachment?.storageMode || "",
        attachment?.storagePath || "",
        attachment?.localUri || "",
      ].join("|"))
      .join("\n")
  ), [displayAttachments]);

  const refreshAttachmentCacheState = useCallback(async (attachment) => {
    if (!attachment?.id) return;
    try {
      const nextState = await getAttachmentCacheState(attachment);
      if (!mountedRef.current) return;
      setCacheStates((prev) => ({
        ...prev,
        [attachment.id]: nextState,
      }));
    } catch (error) {}
  }, []);

  useEffect(() => {
    let active = true;
    const targets = displayAttachmentsRef.current;

    const loadCacheStates = async () => {
      const entries = await Promise.all(
        targets.map(async (attachment) => {
          try {
            return [attachment.id, await getAttachmentCacheState(attachment)];
          } catch (error) {
            return [attachment.id, { status: "remote", uri: attachment.storagePath ? null : attachment.downloadURL || attachment.url || null }];
          }
        })
      );

      if (!active) return;
      setCacheStates(Object.fromEntries(entries.filter(([id]) => !!id)));
    };

    if (targets.length) loadCacheStates();
    return () => {
      active = false;
    };
  }, [displayAttachmentsCacheKey, isOnline]);

  useEffect(() => {
    if (!renameSource) return;
    const stillExists = normalizedAttachments.some((attachment) => attachment.id === renameSource.id);
    if (!stillExists) {
      setRenameSource(null);
      setRenameValue("");
    }
  }, [normalizedAttachments, renameSource]);

  const updateUploadState = (nextState) => {
    if (mountedRef.current) setInternalUploadState(nextState);
    onUploadStateChange?.(nextState);
  };

  const setErrorFromResult = (errors = []) => {
    if (!errors.length) {
      setLocalError("");
      return;
    }

    setLocalError(errors.slice(0, 2).map((error) => formatAttachmentError(error, lang)).join("\n"));
  };

  // An upload can finish between a sync commit and the next render of this editor.
  const updateFileLibrary = (update) => {
    let applied = false;
    onFileLibraryChange(files => {
      const next = update(files);
      applied = true;
      return next;
    });
    if (!applied) throw makeAttachmentError("library_changed");
  };

  const addPickedAttachments = async (result) => {
    if (!mountedRef.current) return;
    setErrorFromResult(result?.errors);
    const pickedAttachments = result?.attachments || [];
    if (!pickedAttachments.length) return;

    if (onFileLibraryChange && storageMode === "cloud") {
      const limitError = checkAttachmentStorage(latestFileLibraryRef.current, pickedAttachments, storageLimitBytes, true);
      if (limitError) {
        triggerHaptic("error");
        setLocalError(formatAttachmentError(limitError, lang));
        return;
      }
    }

    const pickedIds = new Set(pickedAttachments.map((item) => item.id));
    onChange?.([...latestAttachmentsRef.current, ...pickedAttachments]);
    const attachmentProgress = {};
    const updateAttachmentProgress = (attachment, progress) => {
      attachmentProgress[attachment.id] = progress;
      updateUploadState({ uploading: true, attachmentId: attachment.id, progress, attachmentProgress: { ...attachmentProgress }, error: "" });
    };

    try {
      updateUploadState({ uploading: true, attachmentId: null, progress: 0, error: "" });
      const uploadedAttachments = await storeAttachmentDrafts(pickedAttachments, {
        userId,
        storageMode,
        fileLibrary: onFileLibraryChange ? latestFileLibraryRef.current : undefined,
        onAttachmentStart: (attachment) => updateAttachmentProgress(attachment, 0),
        onAttachmentProgress: updateAttachmentProgress,
      });

      if (!mountedRef.current) {
        await deleteStoredAttachments(uploadedAttachments).catch(() => {});
        updateUploadState({ uploading: false });
        return;
      }

      if (onFileLibraryChange) {
        try {
          updateFileLibrary(files => {
            const limitError = checkAttachmentStorage(files, uploadedAttachments, storageLimitBytes);
            if (limitError) throw limitError;
            return upsertAttachmentLibraryFiles(files, uploadedAttachments);
          });
        } catch (error) {
          await deleteStoredAttachments(uploadedAttachments);
          throw error;
        }
      }

      const remainingAttachments = latestAttachmentsRef.current.filter((item) => !pickedIds.has(item.id));
      onUploadedAttachments?.(uploadedAttachments.filter(file => !file.reused));
      if (onFileLibraryChange) {
        onChange?.([
          ...remainingAttachments,
          ...uploadedAttachments
            .filter(file => !remainingAttachments.some(item => (item.fileId || item.id) === file.id))
            .map(createAttachmentReference),
        ]);
      } else {
        onChange?.([...remainingAttachments, ...uploadedAttachments]);
      }
      updateUploadState({ uploading: false });
      triggerHaptic("success");
    } catch (error) {
      const formattedError = formatAttachmentError(error, lang);
      triggerHaptic("error");
      if (mountedRef.current) {
        onChange?.(latestAttachmentsRef.current.filter((item) => !pickedIds.has(item.id)));
        setLocalError(formattedError);
      }
      updateUploadState({
        uploading: false,
        attachmentId: null,
        progress: 0,
        error: formattedError,
      });
    }
  };

  const runPicker = async (picker) => {
    if (disabled || activeUploadState?.uploading || pickerBusyRef.current) return;
    pickerBusyRef.current = true;

    try {
      setLocalError("");
      const result = await picker({ currentCount: normalizedAttachments.length });
      await addPickedAttachments(result);
    } catch (error) {
      triggerHaptic("error");
      setLocalError(formatAttachmentError(error, lang));
    } finally {
      pickerBusyRef.current = false;
    }
  };

  const removeAttachment = (attachment) => {
    if (disabled || activeUploadState?.uploading) return;

    triggerHaptic("warning");
    if (attachment?.storagePath && !attachment?.fileId) {
      onRemoveStoredAttachment?.(attachment);
    }
    onChange?.(normalizedAttachments.filter((item) => item.id !== attachment.id));
  };

  const attachLibraryFile = (file) => {
    if (disabled || activeUploadState?.uploading || !file?.id) return;
    if (normalizedAttachments.length >= MAX_ATTACHMENTS_PER_ENTITY) {
      setLocalError(t("attachments.errors.too_many", lang, { max: MAX_ATTACHMENTS_PER_ENTITY }));
      return;
    }

    triggerHaptic("success");
    onChange?.([...normalizedAttachments, createAttachmentReference(file)]);
    setLibraryOpen(false);
  };

  const startRenamingAttachment = (attachment) => {
    if (disabled || activeUploadState?.uploading || !attachment?.id) return;
    triggerHaptic("selection");
    setRenameSource({ id: attachment.id, fileId: attachment.fileId, name: attachment.name });
    setRenameValue(attachment.name || "");
    setLocalError("");
  };

  const cancelRenamingAttachment = () => {
    setRenameSource(null);
    setRenameValue("");
  };

  const saveRenamedAttachment = (attachment) => {
    if (disabled || activeUploadState?.uploading || !attachment?.id) return;
    if (renameSource?.id !== attachment.id || renameSource.fileId !== attachment.fileId || renameSource.name !== attachment.name) {
      setLocalError(t("attachments.errors.library_changed", lang));
      triggerHaptic("error");
      return;
    }

    const renamedAttachment = renameAttachmentDisplayName(attachment, renameValue);
    if (attachment.fileId && onFileLibraryChange) {
      try {
        updateFileLibrary(files => {
          const current = files.find(file => file.id === attachment.fileId);
          if (!current || current.name !== attachment.name) throw makeAttachmentError("library_changed");
          return upsertAttachmentLibraryFiles(files, [{ ...current, name: renamedAttachment.name }]);
        });
      } catch (error) {
        setLocalError(formatAttachmentError(error, lang));
        triggerHaptic("error");
        return;
      }
    } else {
      onChange?.(normalizedAttachments.map((item) => (
        item.id === attachment.id
          ? {
            ...item,
            name: renamedAttachment.name,
          }
          : item
      )));
    }
    setRenameSource(null);
    setRenameValue("");
    setLocalError("");
    triggerHaptic("success");
  };

  const handleOpen = async (attachment, download = false) => {
    try {
      triggerHaptic("open");
      if (!download && isImageAttachment(attachment)) {
        openImagePreview({
          attachment,
          attachments: displayAttachments,
          onCacheStateChange: handlePreviewCacheStateChange,
          themeColors,
          lang,
        });
        return;
      }
      await trackOpening(attachment.id, () => openAttachment(attachment, { download, lang }));
      await refreshAttachmentCacheState(attachment);
    } catch (error) {
      triggerHaptic("error");
      setLocalError(formatAttachmentError(error, lang));
    }
  };

  const handleShare = async (attachment) => {
    try {
      triggerHaptic("open");
      await trackOpening(attachment.id, () => shareAttachment(attachment));
      await refreshAttachmentCacheState(attachment);
    } catch (error) {
      triggerHaptic("error");
      setLocalError(formatAttachmentError(error, lang));
    }
  };

  const handlePreviewCacheStateChange = useCallback((attachment) => {
    refreshAttachmentCacheState(attachment);
  }, [refreshAttachmentCacheState]);

  const renderActionButton = ({ label, icon: Icon, onPress }) => (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || activeUploadState?.uploading, busy: !!activeUploadState?.uploading }} aria-disabled={disabled || activeUploadState?.uploading} aria-busy={!!activeUploadState?.uploading}
      activeOpacity={0.75}
      disabled={disabled || activeUploadState?.uploading}
      onPress={onPress}
      style={[
        styles.actionButton,
        {
          backgroundColor: themeColors.backgroundColor,
          borderColor: themeColors.borderColor,
          opacity: disabled || activeUploadState?.uploading ? 0.55 : 1,
        },
      ]}
    >
      <Icon size={17} color={themeColors.accentTextColor} weight="bold" />
      <Text style={[styles.actionButtonText, { color: themeColors.textColor }]} numberOfLines={1}>
        {label}
      </Text>
    </TouchableOpacity>
  );

  const renderAttachment = (attachment) => {
    const Icon = getAttachmentIcon(attachment?.mimeType);
    const attachmentProgress = activeUploadState?.attachmentProgress?.[attachment.id]
      ?? (activeUploadState?.attachmentId === attachment.id ? activeUploadState.progress : undefined);
    const isUploading = activeUploadState?.uploading && attachmentProgress !== undefined;
    const isOpening = openingIds.includes(attachment.id);
    const isRenaming = renameSource?.id === attachment.id;
    const progress = Math.round((attachmentProgress || 0) * 100);
    const cacheState = cacheStates[attachment.id]?.status;
    const cacheDetail = attachment?.status === "pending" ? null : getCacheLabel(cacheState, isOnline, lang);
    const details = isUploading
      ? `${t("attachments.uploading", lang)} ${progress}%`
      : [
        attachment?.status === "pending" ? t("attachments.pending", lang) : null,
        getAttachmentTypeLabel(attachment),
        formatFileSize(attachment?.size, lang),
        cacheDetail,
      ].filter(Boolean).join(" · ");

    return (
      <View
        key={attachment.id}
        style={[
          styles.attachmentRow,
          {
            backgroundColor: themeColors.backgroundColor,
            borderColor: isUploading ? themeColors.accentColor : themeColors.borderColor,
          },
        ]}
      >
        <View style={[styles.fileIcon, { backgroundColor: themeColors.accentColor + "15" }]}>
          {isOpening ? <MorphingLoader size={18} color={themeColors.accentTextColor} />
            : attachment.imagePreview?.uri ? <Image source={{ uri: attachment.imagePreview.uri }} style={styles.thumbnail} fadeDuration={0} />
              : <Icon size={20} color={themeColors.accentTextColor} weight="bold" />}
        </View>

        {isRenaming ? (
          <View style={styles.attachmentBody}>
            <TextInput
              value={renameValue}
              onChangeText={setRenameValue}
              onSubmitEditing={() => saveRenamedAttachment(attachment)}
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
                  backgroundColor: themeColors.backgroundColor2 || themeColors.backgroundColor,
                },
              ]}
            />
            {!!details && (
              <Text style={[styles.attachmentDetails, { color: themeColors.textColor2 }]} numberOfLines={1}>
                {details}
              </Text>
            )}
          </View>
        ) : (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`${attachment.name || t("attachments.file", lang)}${details ? `. ${details}` : ""}`}
            accessibilityHint={getAttachmentOpenHint(attachment, lang)}
            accessibilityState={{ disabled: isUploading, busy: isUploading || isOpening }} aria-disabled={isUploading} aria-busy={isUploading || isOpening}
            activeOpacity={0.72}
            style={styles.attachmentBody}
            onPress={() => handleOpen(attachment)}
            disabled={isUploading}
          >
            <Text style={[styles.attachmentName, { color: themeColors.textColor }]} numberOfLines={2}>
              {attachment.name || t("attachments.file", lang)}
            </Text>
            {!!details && (
              <Text style={[styles.attachmentDetails, { color: themeColors.textColor2 }]} numberOfLines={1}>
                {details}
              </Text>
            )}
          </TouchableOpacity>
        )}

        <View style={styles.attachmentActions}>
          {isRenaming ? (
            <>
              <TouchableOpacity
                activeOpacity={0.7}
                disabled={isUploading || activeUploadState?.uploading || disabled}
                onPress={(event) => {
                  event?.stopPropagation?.();
                  saveRenamedAttachment(attachment);
                }}
                style={styles.iconButton}
                accessibilityRole="button"
                accessibilityLabel={t("attachments.rename_save", lang)}
                accessibilityState={{ disabled: isUploading || activeUploadState?.uploading || disabled }} aria-disabled={isUploading || activeUploadState?.uploading || disabled}
              >
                <Check size={18} color={themeColors.accentTextColor} weight="bold" />
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.7}
                disabled={isUploading || disabled}
                onPress={(event) => {
                  event?.stopPropagation?.();
                  cancelRenamingAttachment();
                }}
                style={styles.iconButton}
                accessibilityRole="button"
                accessibilityLabel={t("attachments.rename_cancel", lang)}
                accessibilityState={{ disabled: isUploading || disabled }} aria-disabled={isUploading || disabled}
              >
                <X size={18} color={themeColors.textColor2} weight="bold" />
              </TouchableOpacity>
            </>
          ) : (
            <>
              <TouchableOpacity
                activeOpacity={0.7}
                disabled={isUploading || disabled}
                onPress={(event) => {
                  event?.stopPropagation?.();
                  startRenamingAttachment(attachment);
                }}
                style={styles.iconButton}
                accessibilityRole="button"
                accessibilityLabel={t("attachments.rename", lang)}
                accessibilityState={{ disabled: isUploading || disabled }} aria-disabled={isUploading || disabled}
              >
                <PencilSimple size={18} color={themeColors.textColor2} weight="bold" />
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.7}
                disabled={isUploading}
                onPress={(event) => {
                  event?.stopPropagation?.();
                  handleOpen(attachment);
                }}
                style={styles.iconButton}
                accessibilityRole="button"
                accessibilityLabel={t("attachments.open", lang)}
                accessibilityState={{ disabled: isUploading }} aria-disabled={isUploading}
              >
                <ArrowUpRight size={18} color={themeColors.textColor2} weight="bold" />
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.7}
                disabled={isUploading}
                onPress={(event) => {
                  event?.stopPropagation?.();
                  handleOpen(attachment, true);
                }}
                style={styles.iconButton}
                accessibilityRole="button"
                accessibilityLabel={t("attachments.download", lang)}
                accessibilityState={{ disabled: isUploading }} aria-disabled={isUploading}
              >
                <DownloadSimple size={18} color={themeColors.textColor2} weight="bold" />
              </TouchableOpacity>
              {Platform.OS === "android" && (
                <TouchableOpacity
                  activeOpacity={0.7}
                  disabled={isUploading}
                  onPress={(event) => {
                    event?.stopPropagation?.();
                    handleShare(attachment);
                  }}
                  style={styles.iconButton}
                  accessibilityRole="button"
                  accessibilityLabel={getAttachmentShareLabel(lang)}
                  accessibilityState={{ disabled: isUploading }} aria-disabled={isUploading}
                >
                  <ShareNetwork size={18} color={themeColors.textColor2} weight="bold" />
                </TouchableOpacity>
              )}
              <TouchableOpacity
                activeOpacity={0.7}
                disabled={isUploading || disabled}
                onPress={(event) => {
                  event?.stopPropagation?.();
                  removeAttachment(attachment);
                }}
                style={styles.iconButton}
                accessibilityRole="button"
                accessibilityLabel={t("attachments.delete", lang)}
                accessibilityState={{ disabled: isUploading || disabled }} aria-disabled={isUploading || disabled}
              >
                <Trash size={18} color={themeColors.dangerColor} weight="bold" />
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>
    );
  };

  const displayError = localError || activeUploadState?.error || "";

  return (
    <View style={styles.container}>
      {!!userId && isOnline && (
        <TabSwitcher
          tabs={[{ id: "local", label: t("attachments.save_local", lang) }, { id: "cloud", label: t("attachments.save_cloud", lang) }]}
          activeTab={storageMode}
          onTabPress={(value) => { if (!activeUploadState?.uploading && !disabled) setStorageMode(value); }}
          themeColors={themeColors}
        />
      )}
      {!!userId && (
        <Text style={[styles.hintText, styles.storageHint, { color: themeColors.textColor2 }]}>
          {t(!isOnline ? "attachments.offline_hint" : storageMode === "local" ? "attachments.local_hint" : "attachments.cloud_hint", lang)}
        </Text>
      )}
      <View style={styles.actionRow}>
        {renderActionButton({
          label: t("attachments.file", lang),
          icon: Paperclip,
          onPress: () => runPicker(pickAttachmentFiles),
        })}
        {renderActionButton({
          label: t("attachments.add_media", lang),
          icon: ImageIcon,
          onPress: () => runPicker(pickAttachmentMedia),
        })}
        {Platform.OS !== "web" && renderActionButton({
          label: t("attachments.take_photo", lang),
          icon: Camera,
          onPress: () => runPicker(captureAttachmentPhoto),
        })}
        {!!onFileLibraryChange && renderActionButton({
          label: t("attachments.library", lang),
          icon: Files,
          onPress: () => {
            setLibrarySearch("");
            setLibraryLimit(20);
            setLibraryOpen(value => !value);
          },
        })}
      </View>
      {/* Files can only be dragged with a mouse, so a touch screen gets no drop area. */}
      {Platform.OS === "web" && enableFileDrop && hasFinePointer() && React.createElement("div", {
        onDragOver: event => {
          event.preventDefault();
          event.dataTransfer.dropEffect = disabled || activeUploadState.uploading ? "none" : "copy";
          setDropActive(!disabled && !activeUploadState.uploading);
        },
        onDragLeave: event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setDropActive(false);
        },
        onDrop: event => {
          event.preventDefault();
          setDropActive(false);
          const files = Array.from(event.dataTransfer.files);
          if (files.length) runPicker(({ currentCount }) => buildAttachmentPickResultFromWebFiles(files, currentCount));
        },
        style: {
          padding: 14, textAlign: "center", borderRadius: 10,
          border: `1px dashed ${dropActive ? themeColors.accentColor : themeColors.borderColor}`,
          backgroundColor: dropActive ? themeColors.accentColor + "18" : themeColors.backgroundColor2,
        },
      }, <Text style={[styles.hintText, { color: themeColors.textColor2 }]}>{t("settings.files.web_drop_title", lang)}</Text>)}

      {!!displayError && (
        <View accessibilityRole="alert" style={[styles.errorBox, { backgroundColor: themeColors.dangerSoft, borderColor: themeColors.dangerColor + "30" }]}>
          <WarningCircle size={17} color={themeColors.dangerColor} weight="bold" />
          <Text style={[styles.errorText, { color: themeColors.dangerColor }]}>{displayError}</Text>
        </View>
      )}

      {libraryOpen && onFileLibraryChange && (
        <View style={[styles.libraryPanel, { borderColor: themeColors.borderColor, backgroundColor: themeColors.backgroundColor }]}>
          {normalizedFileLibrary.length > 10 && (
            <TextInput
              value={librarySearch}
              onChangeText={value => { setLibrarySearch(value); setLibraryLimit(20); }}
              accessibilityLabel={t("settings.files.search", lang)}
              placeholder={t("settings.files.search", lang)}
              placeholderTextColor={themeColors.textColor2}
              style={[styles.renameInput, { color: themeColors.textColor, borderColor: themeColors.borderColor }]}
              autoCorrect={false}
            />
          )}
          {availableLibraryFiles.length === 0 ? (
            <Text accessibilityRole="text" style={[styles.libraryEmptyText, { color: themeColors.textColor2 }]}>
              {t(librarySearch.trim() ? "settings.files.no_results" : "attachments.library_empty", lang)}
            </Text>
          ) : (
            availableLibraryFiles.slice(0, libraryLimit).map((file) => {
              const Icon = getAttachmentIcon(file?.mimeType);
              return (
                <TouchableOpacity
                  key={file.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${file.name || t("attachments.file", lang)}${formatFileSize(file.size, lang) ? `. ${formatFileSize(file.size, lang)}` : ""}`}
                  activeOpacity={0.72}
                  style={styles.libraryFileRow}
                  onPress={() => attachLibraryFile(file)}
                >
                  {file.imagePreview?.uri
                    ? <Image source={{ uri: file.imagePreview.uri }} style={styles.thumbnail} fadeDuration={0} />
                    : <Icon size={18} color={themeColors.accentTextColor} weight="bold" />}
                  <View style={styles.libraryFileBody}>
                    <Text style={[styles.libraryFileName, { color: themeColors.textColor }]} numberOfLines={1}>
                      {file.name || t("attachments.file", lang)}
                    </Text>
                    <Text style={[styles.libraryFileMeta, { color: themeColors.textColor2 }]} numberOfLines={1}>
                      {[getAttachmentTypeLabel(file), formatFileSize(file.size, lang),
                        file.storageMode === "local" ? t("attachments.local_only", lang) : t("attachments.cloud_ready", lang),
                      ].filter(Boolean).join(" · ")}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })
          )}
          {availableLibraryFiles.length > libraryLimit && renderActionButton({
            label: t("settings.files.show_more", lang),
            icon: Files,
            onPress: () => setLibraryLimit(limit => limit + 20),
          })}
        </View>
      )}

      {displayAttachments.length === 0 ? (
        <View accessibilityRole="text" style={styles.emptyContainer}>
          <Text style={[styles.emptyText, { color: themeColors.textColor2 }]}>
            {t("attachments.empty", lang)}
          </Text>
          <Text style={[styles.hintText, { color: themeColors.textColor3 || themeColors.textColor2 }]}>
            {onFileLibraryChange && userId && storageMode === "cloud"
              ? interpolate(t("attachments.storage_hint", lang), {
                used: formatFileSize(cloudStorageUsed, lang, true),
                limit: formatFileSize(storageLimitBytes, lang),
              })
              : interpolate(t("attachments.size_hint", lang), {
                limit: formatFileSize(MAX_ATTACHMENT_SIZE_BYTES, lang),
              })}
          </Text>
        </View>
      ) : (
        <View style={styles.list}>
          {displayAttachments.map(renderAttachment)}
        </View>
      )}

    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  actionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 10,
  },
  actionButton: {
    minHeight: 44,
    maxWidth: "100%",
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  actionButtonText: {
    flexShrink: 1,
    minWidth: 0,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: "800",
    marginLeft: 6,
  },
  emptyContainer: {
    minHeight: 58,
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  emptyText: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "600",
  },
  hintText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "600",
    marginTop: 3,
  },
  storageHint: {
    marginBottom: 10,
  },
  list: {
    gap: 8,
  },
  libraryPanel: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
    gap: 4,
  },
  libraryEmptyText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "700",
    paddingVertical: 6,
  },
  libraryFileRow: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 6,
  },
  libraryFileBody: {
    flex: 1,
    minWidth: 0,
    marginLeft: 8,
  },
  libraryFileName: {
    fontSize: 13,
    lineHeight: 17,
    fontWeight: "800",
  },
  libraryFileMeta: {
    fontSize: 11,
    lineHeight: 15,
    fontWeight: "600",
    marginTop: 1,
  },
  thumbnail: { width: 36, height: 36, borderRadius: 9 },
  attachmentRow: {
    minHeight: 58,
    flexWrap: "wrap",
    rowGap: 4,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  fileIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
  },
  attachmentBody: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 146,
    minWidth: 0,
  },
  attachmentName: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: "800",
  },
  renameInput: {
    minHeight: 44,
    maxWidth: "100%",
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 9,
    paddingVertical: Platform.OS === "web" ? 5 : 0,
    fontSize: 14,
    lineHeight: 18,
    fontWeight: "800",
  },
  attachmentDetails: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "600",
    marginTop: 2,
  },
  attachmentActions: {
    flexDirection: "row",
    alignItems: "center",
    marginLeft: "auto",
    flexWrap: "wrap",
    gap: Platform.OS === "web" ? 2 : 0,
  },
  iconButton: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
  },
  errorBox: {
    minHeight: 42,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "flex-start",
    marginBottom: 10,
  },
  errorText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "700",
    marginLeft: 7,
  },
});
