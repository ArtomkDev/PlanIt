import { Platform, Linking, Image as NativeImage } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Crypto from "expo-crypto";
import * as DocumentPicker from "expo-document-picker";
import { File as NativeFile, FileMode } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import {
  deleteObject,
  getBytes,
  getMetadata,
  ref,
  uploadBytesResumable,
  uploadString,
} from "firebase/storage";

import { MAX_ATTACHMENT_SIZE_BYTES, MAX_ATTACHMENTS_PER_ENTITY } from "../../shared/attachmentLimits.cjs";
import { scheduleFileSharing } from "../../shared/sharedFileRefs.cjs";
import { MIME_BY_EXTENSION, EXTENSION_BY_MIME } from "../../shared/attachmentTypes.cjs";
import { getAccountStorageLimit } from "../config/attachmentQuota";
import { auth, storage, storageBucketName } from "../config/firebase";
import { generateId } from "../utils/idGenerator";
import { getScheduleAttachmentLists, mapScheduleAttachments } from "../utils/scheduleAttachments";
import { t, formatText as interpolate } from "../utils/i18n";
import { postAccountRequest } from "./accountAccessService";
import { downloadWebFile, shareLocalFile } from "./fileSharingService";

export { MAX_ATTACHMENT_SIZE_BYTES, MAX_ATTACHMENTS_PER_ENTITY };

const ATTACHMENT_HASH_LIMIT = 4 * 1024 * 1024;
const IMAGE_UPLOAD_COMPRESSION_TARGET_BYTES = 620 * 1024;
const IMAGE_UPLOAD_COMPRESSION_MAX_DIMENSION = 2048;
const IMAGE_UPLOAD_COMPRESSION_DIMENSION_STEPS = [2048, 1800, 1600, 1440];
const IMAGE_UPLOAD_WEBP_QUALITY_STEPS = [0.86, 0.8, 0.74, 0.68];
const IMAGE_UPLOAD_JPEG_FALLBACK_QUALITY_STEPS = [0.84, 0.78, 0.72, 0.66];
const IMAGE_PREVIEW_MAX_DIMENSION = 64;
const IMAGE_PREVIEW_JPEG_QUALITY = 0.48;
const IMAGE_PREVIEW_MAX_DATA_URI_LENGTH = 4200;
const COMPRESSIBLE_IMAGE_MIME_TYPES = new Set([
  "image/bmp",
  "image/heic",
  "image/heif",
  "image/jpg",
  "image/jpeg",
  "image/png",
  "image/webp",
]);
const IMAGE_UPLOAD_OUTPUT_FORMATS = [
  {
    codec: "webp",
    extension: "webp",
    mimeType: "image/webp",
    nativeFormat: ImageManipulator.SaveFormat?.WEBP || "webp",
    qualitySteps: IMAGE_UPLOAD_WEBP_QUALITY_STEPS,
  },
  {
    codec: "jpeg",
    extension: "jpg",
    mimeType: "image/jpeg",
    nativeFormat: ImageManipulator.SaveFormat?.JPEG || "jpeg",
    qualitySteps: IMAGE_UPLOAD_JPEG_FALLBACK_QUALITY_STEPS,
  },
];

const ATTACHMENT_CACHE_MANIFEST_KEY = "planit_attachment_cache_manifest_v1";
const ATTACHMENT_CACHE_DIR = FileSystem.documentDirectory
  ? `${FileSystem.documentDirectory}attachments/`
  : null;
const ANDROID_DOWNLOAD_DIRECTORY_URI_KEY = "planit_android_download_directory_uri_v1";
const ANDROID_DOWNLOAD_FOLDER_NAME = "Download";
const ANDROID_DOWNLOAD_CHUNK_BYTES = 1024 * 1024;
const WEB_ATTACHMENT_CACHE_DB_NAME = "planit_attachment_cache_v1";
const WEB_ATTACHMENT_CACHE_STORE = "attachments";
const CACHE_FRESH_STATUSES = new Set(["local", "source"]);

const MIME_ALIASES = new Map([
  ["application/x-pdf", "application/pdf"],
  ["image/pjpeg", "image/jpeg"],
  ["image/x-png", "image/png"],
  ["image/x-ms-bmp", "image/bmp"],
  ["text/x-csv", "text/csv"],
  ["application/csv", "text/csv"],
  ["text/x-markdown", "text/markdown"],
  ["audio/x-m4a", "audio/mp4"],
  ["audio/m4a", "audio/mp4"],
  ["audio/mp3", "audio/mpeg"],
  ["audio/x-wav", "audio/wav"],
  ["audio/wave", "audio/wav"],
  ["audio/vnd.wave", "audio/wav"],
  ["audio/x-aac", "audio/aac"],
  ["video/x-m4v", "video/mp4"],
  ["video/mov", "video/quicktime"],
]);

const PICKER_MIME_TYPES = [
  "image/*",
  "video/*",
  "audio/*",
  "text/*",
  ...Object.keys(EXTENSION_BY_MIME).filter((type) => type.startsWith("application/")),
  ...Array.from(MIME_ALIASES.keys()).filter((type) => type.startsWith("application/")),
  "application/octet-stream",
];

export const makeAttachmentError = (code, params = {}) => {
  const error = new Error(code);
  error.attachmentCode = code;
  error.params = params;
  return error;
};

const FIREBASE_STORAGE_ERROR_CODES = {
  "storage/bucket-not-found": "storage_not_configured",
  "storage/canceled": "upload_canceled",
  "storage/invalid-url": "storage_not_configured",
  "storage/no-default-bucket": "storage_not_configured",
  "storage/object-not-found": "open_failed",
  "storage/project-not-found": "storage_not_configured",
  "storage/quota-exceeded": "storage_quota_exceeded",
  "storage/retry-limit-exceeded": "network_failed",
  "storage/unauthenticated": "auth_required",
  "storage/unauthorized": "storage_unauthorized",
};

export const getAttachmentErrorCode = (error) => {
  if (error?.attachmentCode) return error.attachmentCode;
  if (FIREBASE_STORAGE_ERROR_CODES[error?.code]) return FIREBASE_STORAGE_ERROR_CODES[error.code];

  const message = String(error?.message || "").toLowerCase();
  if (message.includes("permission") || message.includes("unauthorized")) {
    return "storage_unauthorized";
  }
  if (message.includes("network") || message.includes("fetch")) {
    return "network_failed";
  }
  return "upload_failed";
};

const getExtension = (name = "") => {
  const match = String(name).toLowerCase().match(/\.([a-z0-9]+)$/);
  return match ? match[1] : "";
};

const getAssetFile = (asset) => (
  asset?.file
  || (asset?.output && asset.output[0])
  || null
);

const getAssetName = (asset = {}, fallbackPrefix = "attachment") => {
  const file = getAssetFile(asset);
  const name = file?.name || asset.name || asset.fileName;
  if (name) return name;

  const mime = inferAttachmentMimeType("", asset.mimeType || file?.type, "");
  const extension = Object.hasOwn(EXTENSION_BY_MIME, mime)
    ? EXTENSION_BY_MIME[mime]
    : fallbackPrefix === "photo" ? (asset.type === "video" ? "mp4" : "jpg") : "";
  return `${fallbackPrefix}-${Date.now()}${extension ? "." + extension : ""}`;
};

const getAssetSize = (asset = {}) => {
  const file = getAssetFile(asset);
  return Number(file?.size ?? asset.size ?? asset.fileSize ?? 0) || 0;
};

export const inferAttachmentMimeType = (name, mimeType, fallback = "application/octet-stream") => {
  if (mimeType !== "text/plain" && mimeType !== "application/vnd.ms-excel"
    && typeof mimeType === "string" && Object.hasOwn(EXTENSION_BY_MIME, mimeType)) return mimeType;
  const type = typeof mimeType === "string" ? mimeType.split(";", 1)[0].trim().toLowerCase() : "";
  const normalized = MIME_ALIASES.get(type) || type;
  if (normalized && normalized !== "application/octet-stream" && normalized !== "binary/octet-stream") {
    // Some providers identify CSV as Excel and Markdown as plain text.
    if (normalized === "text/plain" || normalized === "application/vnd.ms-excel") {
      const ext = getExtension(name);
      if (ext === "csv") return MIME_BY_EXTENSION.csv;
      if (ext === "md" && normalized === "text/plain") return MIME_BY_EXTENSION.md;
    }
    return normalized;
  }
  const ext = getExtension(name);
  return Object.hasOwn(MIME_BY_EXTENSION, ext) ? MIME_BY_EXTENSION[ext] : fallback;
};

export const isAttachmentMimeTypeAllowed = (name, mimeType) => {
  return Object.hasOwn(EXTENSION_BY_MIME, inferAttachmentMimeType(name, mimeType, ""));
};

const sanitizeFileName = (name = "attachment", maxLength = 140) => {
  const safe = String(name)
    .replace(/[\\/#?%*:|"<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "_")
    .replace(/\s+/g, " ")
    .trim() || "attachment";
  if (safe.length <= maxLength) return safe;

  const suffix = safe.match(/\.[a-z0-9]{1,10}$/i)?.[0] || "";
  const base = safe.slice(0, maxLength - suffix.length).replace(/[\ud800-\udbff]$/, "");
  return base + suffix;
};

const isAttachmentCacheSegment = (value) => (
  typeof value === "string" && /^[a-zA-Z0-9._-]+$/.test(value) && value !== "." && value !== ".."
);

const sanitizePathSegment = (value = "attachment") => {
  const segment = String(value)
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 120);
  return isAttachmentCacheSegment(segment) ? segment : "attachment";
};

export const normalizeAttachmentDisplayName = (name, attachment = {}) => {
  const requestedName = sanitizeFileName(name || attachment.name || "attachment")
    .replace(/^\.+/, "")
    .trim();
  return requestedName || "attachment";
};

export const normalizeAttachmentDisplayNameForMimeType = (name, mimeType) => {
  const displayName = normalizeAttachmentDisplayName(name || "attachment");
  const resolvedMimeType = inferAttachmentMimeType(displayName, mimeType, "");
  if (!Object.hasOwn(EXTENSION_BY_MIME, resolvedMimeType)) return displayName;
  const extension = EXTENSION_BY_MIME[resolvedMimeType];

  const currentExtension = getExtension(displayName);
  if (currentExtension === extension) return displayName;

  const baseName = displayName
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/\.+$/, "")
    .trim() || "attachment";
  return sanitizeFileName(`${baseName}.${extension}`);
};

export const renameAttachmentDisplayName = (attachment, nextName) => ({
  ...attachment,
  name: normalizeAttachmentDisplayNameForMimeType(nextName || attachment.name, attachment.mimeType),
});

const getAttachmentFileId = (attachment = {}) => (
  attachment.fileId
  || attachment.libraryId
  || attachment.id
  || sanitizePathSegment(attachment.storagePath || attachment.downloadURL || attachment.name || generateId())
);

const normalizeContentHash = (value) => (
  typeof value === "string" && /^[0-9a-f]{64}$/.test(value) ? { contentHash: value } : {}
);

export const normalizeAttachmentLibrary = (files) => (
  Array.isArray(files)
    ? files
      .filter((file) => file && typeof file === "object")
      .map((file) => {
        const id = getAttachmentFileId(file);
        const storageMode = file.storageMode === "local" ? "local" : "cloud";
        const compression = normalizeAttachmentCompression(file.compression);
        const imagePreview = normalizeAttachmentImagePreview(file.imagePreview);

        return {
          id,
          fileId: id,
          name: normalizeAttachmentDisplayName(file.name || "attachment", file),
          mimeType: inferAttachmentMimeType(file.name, file.mimeType),
          size: Number(file.size) || 0,
          storageMode,
          storagePath: storageMode === "local" ? null : file.storagePath || null,
          downloadURL: storageMode === "local" || file.storagePath ? null : file.downloadURL || file.url || null,
          cacheKey: getAttachmentCacheKey({ ...file, id }),
          cloudRevision: getAttachmentRevision(file),
          createdAt: Number(file.createdAt) || Date.now(),
          uploadedAt: Number(file.uploadedAt) || null,
          privacySanitized: file.privacySanitized === true,
          ...normalizeContentHash(file.contentHash),
          ...(storageMode === "cloud" && file.previewStored === true && { previewStored: true }),
          ...(compression ? { compression } : {}),
          ...(imagePreview ? { imagePreview } : {}),
        };
      })
      .filter((file) => file.id)
    : []
);

// Compare Storage checksums only for same-size candidates. A matching name alone is not a duplicate.
export async function findCloudDuplicates(files, uid) {
  const cloud = files.filter(file => file.storagePath?.startsWith('users/' + uid + '/attachments/'));
  const sizes = new Map();
  for (const file of cloud) sizes.set(file.size, (sizes.get(file.size) ?? 0) + 1);
  const candidates = cloud.filter(file => sizes.get(file.size) > 1);
  const groups = new Map();
  for (let i = 0; i < candidates.length; i += 4) {
    if (auth.currentUser?.uid !== uid) throw makeAttachmentError('auth_required');
    const batch = candidates.slice(i, i + 4);
    const metadata = await Promise.all(batch.map(async file => {
      try {
        return await getMetadata(ref(storage, file.storagePath));
      } catch (error) {
        if (error.code === "storage/object-not-found") return null;
        throw error;
      }
    }));
    if (auth.currentUser?.uid !== uid) throw makeAttachmentError('auth_required');
    // Keep the original library order even when metadata requests finish out of order.
    for (const [index, file] of batch.entries()) {
      const { md5Hash, size } = metadata[index] || {};
      if (!md5Hash || size !== file.size) continue;
      const key = size + ':' + md5Hash;
      if (!groups.has(key)) groups.set(key, new Map());
      groups.get(key).set(file.storagePath, file.id);
    }
  }
  return [...groups.values()].filter(group => group.size > 1).map(group => [...group.values()]);
}

export const getAttachmentLibraryUsage = (files) => (
  normalizeAttachmentLibrary(files).reduce((total, file) => (
    file.storageMode === "local" ? total : total + (Number(file.size) || 0)
  ), 0)
);

// Only the final image size is known after privacy cleanup and compression.
export const checkAttachmentStorage = (library, files, limit, beforeUpload = false) => {
  const used = getAttachmentLibraryUsage(library);
  let added;
  if (beforeUpload) {
    // A same-size candidate might be reusable. Its hash is checked before any reservation.
    const candidates = new Set((library || []).filter(file => file?.storagePath && file.contentHash).map(file => file.size));
    added = files.reduce((sum, file) => {
      if (isCompressibleImageAttachment(file)) return sum;
      const size = Math.max(0, Number(file.size) || 0);
      if (size <= ATTACHMENT_HASH_LIMIT && candidates.has(size)) return sum;
      candidates.add(size);
      return sum + size;
    }, 0);
  } else {
    added = getAttachmentLibraryUsage(files.filter(file => !file.reused));
  }
  if (added > 0 && used + added > limit) {
    return makeAttachmentError("storage_limit_reached", { limit });
  }
  return null;
};

export const upsertAttachmentLibraryFiles = (files, nextFiles) => {
  const byId = new Map(normalizeAttachmentLibrary(files).map((file) => [file.id, file]));

  const additions = (nextFiles || []).filter((file) => {
    if (!file?.reused) return true;
    const current = byId.get(file.id);
    if (!current || current.storagePath !== file.storagePath || current.contentHash !== file.contentHash) {
      throw makeAttachmentError("library_changed");
    }
    return false;
  });
  normalizeAttachmentLibrary(additions).forEach((file) => {
    byId.set(file.id, {
      ...(byId.get(file.id) || {}),
      ...file,
      updatedAt: Date.now(),
    });
  });

  return Array.from(byId.values()).sort((a, b) => (
    (Number(b.updatedAt || b.uploadedAt || b.createdAt) || 0)
    - (Number(a.updatedAt || a.uploadedAt || a.createdAt) || 0)
  ));
};

export const createAttachmentReference = (file) => {
  const normalizedFile = normalizeAttachmentLibrary([file])[0];
  const fileId = normalizedFile?.id || getAttachmentFileId(file);

  return {
    id: generateId(),
    fileId,
    attachedAt: Date.now(),
  };
};

export const createAttachmentResolver = (fileLibrary) => {
  let fileById;
  return (attachments) => normalizeAttachmentDraftList(attachments)
    .map((attachment) => {
      const fileId = attachment.fileId || attachment.libraryId || null;
      if (fileId && !fileById) {
        fileById = new Map(normalizeAttachmentLibrary(fileLibrary).map((file) => [file.id, file]));
      }
      const libraryFile = fileId ? fileById.get(fileId) : null;

      if (!libraryFile) {
        const [legacyAttachment] = normalizeAttachmentList([attachment]);
        return legacyAttachment || attachment;
      }

      return {
        ...libraryFile,
        ...attachment,
        id: attachment.id || `${fileId}-ref`,
        fileId,
        name: libraryFile.name,
        mimeType: libraryFile.mimeType,
        size: libraryFile.size,
        storageMode: libraryFile.storageMode,
        storagePath: libraryFile.storagePath,
        downloadURL: libraryFile.downloadURL,
        cacheKey: libraryFile.cacheKey,
        cloudRevision: libraryFile.cloudRevision,
        privacySanitized: libraryFile.privacySanitized,
        compression: libraryFile.compression,
        imagePreview: libraryFile.imagePreview,
      };
    })
    .filter(Boolean);
};

export const resolveAttachmentList = (attachments, fileLibrary) => createAttachmentResolver(fileLibrary)(attachments);

export const getScheduleAttachmentFiles = (schedule, fileLibrary = []) => {
  const files = getScheduleAttachmentLists(schedule).flatMap(createAttachmentResolver(fileLibrary))
    .filter((file) => file.storageMode === "local" || file.storagePath);
  return upsertAttachmentLibraryFiles([], files.map((file) => ({ ...file, id: file.fileId || file.id })));
};

export const isCloudAttachmentReferenced = (draft, { storagePath, fileId }) => {
  const path = typeof storagePath === "string" && storagePath ? storagePath : null;
  const targetFileId = fileId || path?.split("/")[3];
  if (!path && !targetFileId) return false;
  const library = draft?.global?.fileLibrary || [];
  if (path && library.some((file) => file?.storagePath === path)) return true;

  const hasReplacement = targetFileId && library.some((file) => (
    (file?.fileId || file?.libraryId || file?.id) === targetFileId && (file.storageMode === "local" || file.storagePath)
  ));
  return (draft?.schedules || []).some((schedule) => getScheduleAttachmentLists(schedule).some((attachments) => (
    normalizeAttachmentDraftList(attachments).some((reference) => (
      (path && reference.storagePath === path)
      || (targetFileId && !hasReplacement && (reference.fileId || reference.libraryId || reference.id) === targetFileId)
    ))
  )));
};

export const resolveScheduleAttachments = (schedule, fileLibrary = []) => {
  const resolveAttachments = createAttachmentResolver(fileLibrary);
  return mapScheduleAttachments(schedule, (attachments) => normalizeAttachmentList(resolveAttachments(attachments)));
};

export const copyScheduleAttachments = async (schedule, fileLibrary = []) => {
  const resolved = resolveScheduleAttachments(schedule, fileLibrary);
  const copies = new Map();
  try {
    for (const file of getScheduleAttachmentFiles(resolved)) {
      const source = await ensureLocalAttachment(file);
      const id = generateId();
      const [copy] = normalizeAttachmentLibrary([{
        ...file, id, fileId: id, cacheKey: id,
        storageMode: "local", storagePath: null, downloadURL: null,
        cloudRevision: Date.now(), uploadedAt: null,
      }]);
      copies.set(file.id, copy);
      await cacheAttachmentFromLocalUri(copy, source.localUri || source.openUri, { required: true });
    }
    return {
      files: [...copies.values()],
      schedule: mapScheduleAttachments(resolved, (attachments) => attachments.map((attachment) => {
        const copy = copies.get(attachment.fileId || attachment.id);
        return copy ? { ...copy, id: attachment.id, fileId: copy.id } : attachment;
      })),
    };
  } catch (error) {
    await deleteLocalAttachmentCaches([...copies.values()]);
    throw error;
  }
};

const getAttachmentContentDisposition = (name = "attachment") => {
  const fileName = sanitizeFileName(name || "attachment");
  const asciiName = fileName.replace(/[^\x20-\x7E]/g, "_").replace(/"/g, "'");
  return `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
};

export const isImageAttachment = (attachment) => {
  if (!attachment) return false;
  const mimeType = getAttachmentMimeType(attachment);
  return mimeType.startsWith("image/") && Object.hasOwn(EXTENSION_BY_MIME, mimeType);
};

const getAttachmentMimeType = (attachment = {}) => (
  inferAttachmentMimeType(attachment.name, attachment.mimeType, "")
);

export const getAttachmentTypeLabel = (file) => {
  const mime = getAttachmentMimeType(file);
  return Object.hasOwn(EXTENSION_BY_MIME, mime) ? EXTENSION_BY_MIME[mime].toUpperCase() : "";
};

const isCompressibleImageAttachment = (attachment = {}) => (
  COMPRESSIBLE_IMAGE_MIME_TYPES.has(getAttachmentMimeType(attachment))
);

const getShortPrivateToken = (value = "") => {
  const source = String(value || generateId());
  let hash = 0x811c9dc5;

  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(36).padStart(6, "0").slice(0, 6);
};

const getPrivateImageAttachmentName = (attachment = {}, outputFormat = IMAGE_UPLOAD_OUTPUT_FORMATS[0]) => {
  const extension = outputFormat?.extension || "webp";
  return `photo-${getShortPrivateToken(attachment.id || attachment.name)}.${extension}`;
};

const getImageUploadQualitySteps = (outputFormat) => (
  Array.isArray(outputFormat?.qualitySteps) && outputFormat.qualitySteps.length
    ? outputFormat.qualitySteps
    : IMAGE_UPLOAD_JPEG_FALLBACK_QUALITY_STEPS
);

const isOversizedImageCompressionCandidate = (asset, source) => {
  const name = getAssetName(asset, source === "file" ? "attachment" : "photo");
  const mimeType = inferAttachmentMimeType(name, asset?.mimeType || getAssetFile(asset)?.type, "");
  return isCompressibleImageAttachment({ name, mimeType });
};

const getScaledImageDimensions = (
  width,
  height,
  maxDimension = IMAGE_UPLOAD_COMPRESSION_MAX_DIMENSION
) => {
  const sourceWidth = Number(width) || 0;
  const sourceHeight = Number(height) || 0;
  const targetMaxDimension = Number(maxDimension) || IMAGE_UPLOAD_COMPRESSION_MAX_DIMENSION;
  const longestSide = Math.max(sourceWidth, sourceHeight);

  if (!sourceWidth || !sourceHeight || longestSide <= targetMaxDimension) {
    return { width: sourceWidth, height: sourceHeight, resized: false };
  }

  const scale = targetMaxDimension / longestSide;
  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
    resized: true,
  };
};

const getImageCompressionPlans = (width, height) => {
  const sourceWidth = Number(width) || 0;
  const sourceHeight = Number(height) || 0;
  const longestSide = Math.max(sourceWidth, sourceHeight);

  if (!sourceWidth || !sourceHeight || !longestSide) {
    return [{ width: sourceWidth, height: sourceHeight, resized: false }];
  }

  const firstMaxDimension = Math.min(longestSide, IMAGE_UPLOAD_COMPRESSION_MAX_DIMENSION);
  const dimensionSteps = [
    firstMaxDimension,
    ...IMAGE_UPLOAD_COMPRESSION_DIMENSION_STEPS.filter((dimension) => (
      dimension < firstMaxDimension
      && dimension >= 900
    )),
  ];
  const uniqueDimensionSteps = Array.from(new Set(dimensionSteps));

  return uniqueDimensionSteps.map((dimension) => (
    getScaledImageDimensions(sourceWidth, sourceHeight, dimension)
  ));
};

const shouldAttemptImageCompression = (attachment = {}) => {
  if (!isCompressibleImageAttachment(attachment)) return false;
  if (!attachment.localUri && !attachment.uri && !attachment.file) return false;
  return true;
};

const getImageCompressionTargetBytes = (attachment = {}) => {
  const originalSize = Number(attachment.size) || 0;

  if (!originalSize) return IMAGE_UPLOAD_COMPRESSION_TARGET_BYTES;
  if (originalSize > 2 * 1024 * 1024) return 900 * 1024;
  if (originalSize > 1024 * 1024) return 650 * 1024;
  return Math.max(260 * 1024, Math.round(originalSize * 0.68));
};

const shouldUseCompressedImage = (originalAttachment, compressedSize) => {
  const nextSize = Number(compressedSize) || 0;

  if (!nextSize) return false;
  return isCompressibleImageAttachment(originalAttachment) && nextSize <= MAX_ATTACHMENT_SIZE_BYTES;
};

const withImageCompressionMetadata = (attachment, {
  originalAttachment,
  outputFormat,
  quality,
  width,
  height,
  resized,
}) => {
  const imagePreview = normalizeAttachmentImagePreview(
    attachment.imagePreview || originalAttachment?.imagePreview
  );

  return {
    ...attachment,
    privacySanitized: true,
    ...(imagePreview ? { imagePreview } : {}),
    compression: {
      codec: outputFormat?.codec || "webp",
      compressedSize: Number(attachment.size) || 0,
      originalSize: Number(originalAttachment?.size) || null,
      originalMimeType: getAttachmentMimeType(originalAttachment) || null,
      metadataStripped: true,
      quality,
      width: Number(width) || null,
      height: Number(height) || null,
      resized: Boolean(resized),
    },
  };
};

const normalizeAttachmentCompression = (compression) => {
  if (!compression || typeof compression !== "object") return null;

  const compressedSize = Number(compression.compressedSize) || 0;
  if (!compressedSize) return null;

  return {
    codec: String(compression.codec || "jpeg"),
    compressedSize,
    originalSize: Number(compression.originalSize) || null,
    originalMimeType: typeof compression.originalMimeType === "string"
      ? compression.originalMimeType
      : null,
    metadataStripped: compression.metadataStripped !== false,
    quality: Number(compression.quality) || null,
    width: Number(compression.width) || null,
    height: Number(compression.height) || null,
    resized: Boolean(compression.resized),
  };
};

const normalizePreviewColors = (colors) => (
  Array.isArray(colors)
    ? colors
      .filter((color) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color))
      .slice(0, 4)
    : []
);

const normalizeAttachmentImagePreview = (preview) => {
  if (!preview || typeof preview !== "object") return null;

  const uri = typeof preview.uri === "string"
    && preview.uri.length <= IMAGE_PREVIEW_MAX_DATA_URI_LENGTH
    && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(preview.uri)
    ? preview.uri
    : "";
  const colors = normalizePreviewColors(preview.colors);

  if (!uri && colors.length < 2) return null;

  return {
    type: uri ? "lqip" : "gradient",
    ...(uri ? { uri } : {}),
    ...(colors.length >= 2 ? { colors } : {}),
    width: Number(preview.width) || null,
    height: Number(preview.height) || null,
  };
};

export const getAttachmentRevision = (attachment = {}) => (
  Number(
    attachment.cloudRevision
    || attachment.uploadedAt
    || attachment.updatedAt
    || attachment.createdAt
    || 0
  ) || 0
);

const getAttachmentCacheKey = (attachment = {}) => (
  isAttachmentCacheSegment(attachment.cacheKey)
    ? attachment.cacheKey
    : (
    attachment.id
      ? `${sanitizePathSegment(attachment.id)}-${sanitizePathSegment(attachment.storagePath || attachment.name || "attachment").slice(0, 72)}`
      : sanitizePathSegment(attachment.storagePath || attachment.downloadURL || attachment.name)
  )
);

const canUseNativeAttachmentCache = () => Platform.OS !== "web" && !!ATTACHMENT_CACHE_DIR;

const canUseWebAttachmentCache = () => {
  if (Platform.OS !== "web" || typeof Blob === "undefined" || typeof globalThis.URL?.createObjectURL !== "function") return false;
  try {
    return !!globalThis.indexedDB;
  } catch {
    // Storage access may be disabled by the browser even when IndexedDB is present.
    return false;
  }
};

let webAttachmentCacheDbPromise = null;
let webCacheNeedsBytes = false;
const webAttachmentObjectUrls = new Map();
const inFlightAttachmentDownloads = new Map();

const cancelAttachmentDownloads = (matches) => {
  for (const [key, entry] of inFlightAttachmentDownloads) {
    if (!matches(entry.cacheKey, entry.storagePath)) continue;
    entry.cancelled = true;
    inFlightAttachmentDownloads.delete(key);
  }
};

const assertDownloadActive = (entry) => {
  if (entry?.cancelled) throw makeAttachmentError("download_failed");
};

// Use the same confirmed connectivity as schedule sync, including when an
// external picker stays open while the phone goes offline.
let networkAvailable = true;
export const setAttachmentNetworkAvailable = (available) => {
  networkAvailable = available;
};

const openWebAttachmentCacheDb = () => {
  if (!canUseWebAttachmentCache()) return Promise.resolve(null);
  if (webAttachmentCacheDbPromise) return webAttachmentCacheDbPromise;

  webAttachmentCacheDbPromise = new Promise((resolve, reject) => {
    let blocked = false;
    const request = indexedDB.open(WEB_ATTACHMENT_CACHE_DB_NAME, 1);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(WEB_ATTACHMENT_CACHE_STORE)) {
        db.createObjectStore(WEB_ATTACHMENT_CACHE_STORE, { keyPath: "cacheKey" });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) return db.close();
      db.onclose = () => { webAttachmentCacheDbPromise = null; };
      db.onversionchange = () => {
        webAttachmentCacheDbPromise = null;
        db.close();
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(makeAttachmentError("cache_unavailable"));
    };
  }).catch((error) => {
    webAttachmentCacheDbPromise = null;
    throw error;
  });

  return webAttachmentCacheDbPromise;
};

const runWebAttachmentCacheTransaction = async (mode, handler) => {
  const db = await openWebAttachmentCacheDb();
  if (!db) return null;

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(WEB_ATTACHMENT_CACHE_STORE, mode);
    const store = transaction.objectStore(WEB_ATTACHMENT_CACHE_STORE);
    let result = null;

    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);

    try {
      handler(store, (value) => { result = value; }, reject);
    } catch (error) {
      reject(error);
    }
  });
};

const getWebAttachmentObjectUrlKey = (entry = {}) => (
  [
    entry.cacheKey || "",
    entry.storagePath || "",
    Number(entry.revision) || 0,
    Number(entry.size) || 0,
    Number(entry.cachedAt) || 0,
  ].join("|")
);

const revokeWebObjectUrl = (objectUrl) => {
  if (!objectUrl || typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") return;
  try {
    URL.revokeObjectURL(objectUrl);
  } catch (error) {}
};

const revokeWebAttachmentObjectUrlsForCacheKey = (cacheKey) => {
  if (!cacheKey) return;

  Array.from(webAttachmentObjectUrls.entries()).forEach(([objectUrlKey, { uri }]) => {
    if (!objectUrlKey.startsWith(`${cacheKey}|`)) return;
    revokeWebObjectUrl(uri);
    webAttachmentObjectUrls.delete(objectUrlKey);
  });
};

export const releaseAttachmentObjectUrls = () => {
  webAttachmentObjectUrls.forEach(({ uri }) => revokeWebObjectUrl(uri));
  webAttachmentObjectUrls.clear();
};

const withSafeWebAttachmentMimeType = (blob, attachment) => {
  const mimeType = inferAttachmentMimeType(attachment.name, attachment.mimeType || blob.type);
  const contentType = isAttachmentMimeTypeAllowed(attachment.name, mimeType) ? mimeType : "application/octet-stream";
  return blob.type === contentType ? blob : blob.slice(0, blob.size, contentType);
};

const webAttachmentBlob = entry => entry.blob || new Blob([entry.bytes], { type: getAttachmentMimeType(entry) });

const getWebAttachmentCachedObjectUrl = (entry, replace = false) => {
  if (
    (!entry?.blob && !entry?.bytes)
    || typeof URL === "undefined"
    || typeof URL.createObjectURL !== "function"
  ) {
    return "";
  }

  const objectUrlKey = getWebAttachmentObjectUrlKey(entry);
  const cachedObjectUrl = webAttachmentObjectUrls.get(objectUrlKey);
  if (cachedObjectUrl && !replace) return cachedObjectUrl.uri;

  const objectUrl = URL.createObjectURL(withSafeWebAttachmentMimeType(webAttachmentBlob(entry), entry));
  if (cachedObjectUrl) revokeWebObjectUrl(cachedObjectUrl.uri);
  webAttachmentObjectUrls.set(objectUrlKey, { uri: objectUrl, storagePath: entry.storagePath });
  return objectUrl;
};

const getWebAttachmentCacheRecord = async (attachment) => {
  if (!canUseWebAttachmentCache()) return null;
  const cacheKey = getAttachmentCacheKey(attachment);

  return runWebAttachmentCacheTransaction("readonly", (store, resolve, reject) => {
    const request = store.get(cacheKey);
    request.onsuccess = () => {
      const entry = request.result;
      const size = entry?.blob?.size ?? (entry?.bytes instanceof ArrayBuffer ? entry.bytes.byteLength : 0);
      resolve(entry && matchesAttachmentCacheSource(attachment, entry)
        && hasValidAttachmentSize(size, entry.size) && hasValidAttachmentSize(size, attachment.size) ? entry : null);
    };
    request.onerror = () => reject(request.error);
    return null;
  });
};

const hasValidAttachmentSize = (actual, expected) => (
  Number.isSafeInteger(actual) && actual > 0 && actual <= MAX_ATTACHMENT_SIZE_BYTES
  && (!Number(expected) || actual === Number(expected))
);

const readNativeAttachmentBase64 = async (uri, attachment) => {
  const encoded = (await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 })).trimEnd();
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  if (!hasValidAttachmentSize(encoded.length * 3 / 4 - padding, attachment.size)) {
    throw makeAttachmentError("file_read_failed", { name: attachment.name });
  }
  return encoded;
};

const writeWebAttachmentCacheRecord = async (attachment, blob) => {
  if (!canUseWebAttachmentCache()) return null;
  if (!hasValidAttachmentSize(blob?.size, attachment.size)) {
    throw makeAttachmentError("file_read_failed", { name: attachment.name });
  }

  const cacheKey = getAttachmentCacheKey(attachment);
  const entry = {
    cacheKey,
    blob: withSafeWebAttachmentMimeType(blob, attachment),
    storagePath: attachment.storagePath || null,
    revision: getAttachmentRevision(attachment),
    size: blob.size,
    name: attachment.name || "attachment",
    mimeType: inferAttachmentMimeType(attachment.name, attachment.mimeType),
    ...(attachment.imagePreview?.uri && { imagePreview: attachment.imagePreview }),
    cachedAt: Date.now(),
  };

  const save = (record) => runWebAttachmentCacheTransaction("readwrite", (store, resolve, reject) => {
    const request = store.put(record);
    request.onsuccess = () => resolve(entry);
    request.onerror = () => reject(request.error);
  });
  const saveBytes = async () => save({ ...entry, blob: null, bytes: await blob.arrayBuffer() });
  if (webCacheNeedsBytes) {
    await saveBytes();
  } else {
    try {
      await save(entry);
    } catch (error) {
      // WebKit can reject Blob data asynchronously even though IndexedDB accepts byte arrays.
      const blobRejected = error?.name === "DataCloneError"
        || (error?.name === "UnknownError" && /\bBlob\b/i.test(error.message));
      if (!blobRejected || !blob.arrayBuffer) throw error;
      await saveBytes();
      webCacheNeedsBytes = true;
    }
  }

  revokeWebAttachmentObjectUrlsForCacheKey(cacheKey);
  return entry;
};

const deleteWebAttachmentCacheRecord = async (cacheKey) => {
  try {
    await runWebAttachmentCacheTransaction("readwrite", (store, resolve, reject) => {
      const request = store.delete(cacheKey);
      request.onsuccess = () => resolve(null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    revokeWebAttachmentObjectUrlsForCacheKey(cacheKey);
  }
};

const getWebAttachmentSourceBlob = async (attachment, sourceUri) => {
  if (typeof Blob !== "undefined" && attachment?.file instanceof Blob) {
    return attachment.file;
  }

  const uri = sourceUri || attachment?.localUri || attachment?.uri;
  if (!uri || typeof fetch !== "function") return null;

  const response = await fetch(uri);
  if (!response.ok) throw makeAttachmentError("download_failed", { name: attachment?.name });
  return response.blob();
};

const getAttachmentCacheDirectory = (attachment) => {
  if (!canUseNativeAttachmentCache()) return null;
  return `${ATTACHMENT_CACHE_DIR}${sanitizePathSegment(getAttachmentCacheKey(attachment))}/`;
};

const isDirectAttachmentCacheFile = (uri, directory) => {
  if (typeof uri !== "string" || !directory || !uri.startsWith(directory)) return false;
  const name = uri.slice(directory.length);
  return Boolean(name) && name !== "." && name !== ".." && !/[/%\\?#:\u0000-\u001f\u007f]/.test(name);
};

const getManifestFileUri = (entry, directory) => {
  if (isDirectAttachmentCacheFile(entry?.uri, directory)) return entry.uri;
  if (Platform.OS !== "ios" || !directory) return null;

  // The iOS app container can move during an update. Rebase only the same attachment's leaf name.
  let name = entry?.cacheFileName;
  if (!name && typeof entry?.uri === "string" && entry.uri.startsWith("file:///")) {
    const start = entry.uri.lastIndexOf("/") + 1;
    const folder = "/Documents/attachments/" + directory.slice(ATTACHMENT_CACHE_DIR.length);
    if (!entry.uri.slice(0, start).endsWith(folder)) return null;
    name = entry.uri.slice(start);
  }
  if (typeof name !== "string") return null;
  const uri = directory + name;
  return isDirectAttachmentCacheFile(uri, directory) ? uri : null;
};

const getAttachmentCacheFileUri = (attachment) => {
  const directory = getAttachmentCacheDirectory(attachment);
  if (!directory) return null;

  const revision = getAttachmentRevision(attachment) || "local";
  const fileName = sanitizeFileName(attachment?.name || "attachment");
  return `${directory}${sanitizePathSegment(revision)}-${fileName}`;
};

const ensureDirectory = async (directory) => {
  if (!directory) return;
  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
};

const loadAttachmentCacheManifest = async () => {
  if (!canUseNativeAttachmentCache()) return {};

  const raw = await AsyncStorage.getItem(ATTACHMENT_CACHE_MANIFEST_KEY);
  try {
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    return {};
  }
};

// A grid or list asks about several files in the same render. Share only
// overlapping reads so a later check still observes disk changes and failures.
let manifestRead = null;
const readAttachmentCacheManifest = () => {
  if (!manifestRead) {
    const pending = loadAttachmentCacheManifest().finally(() => {
      if (manifestRead === pending) manifestRead = null;
    });
    manifestRead = pending;
  }
  return manifestRead;
};

const saveAttachmentCacheManifest = async (manifest) => {
  if (!canUseNativeAttachmentCache()) return;
  await AsyncStorage.setItem(ATTACHMENT_CACHE_MANIFEST_KEY, JSON.stringify(manifest || {}));
  manifestRead = null;
};

let attachmentManifestQueue = Promise.resolve();
const updateAttachmentCacheManifest = (update) => {
  const operation = attachmentManifestQueue.then(async () => {
    const manifest = await loadAttachmentCacheManifest();
    await saveAttachmentCacheManifest(update(manifest));
  });
  attachmentManifestQueue = operation.catch(() => {});
  return operation;
};

const writeAttachmentCacheEntry = async (attachment, localUri, assertActive) => {
  if (!canUseNativeAttachmentCache() || !localUri) return null;

  const cacheKey = getAttachmentCacheKey(attachment);
  const directory = getAttachmentCacheDirectory(attachment);
  const entry = {
    cacheKey,
    ...(Platform.OS === "ios" ? { cacheFileName: localUri.slice(directory.length) } : { uri: localUri }),
    storagePath: attachment.storagePath || null,
    revision: getAttachmentRevision(attachment),
    size: Number(attachment.size) || 0,
    name: attachment.name || "attachment",
    mimeType: inferAttachmentMimeType(attachment.name, attachment.mimeType),
    ...(attachment.imagePreview?.uri && { imagePreview: attachment.imagePreview }),
    cachedAt: Date.now(),
  };

  let previousUri;
  await updateAttachmentCacheManifest((manifest) => {
    assertActive?.();
    previousUri = Object.hasOwn(manifest, cacheKey) ? getManifestFileUri(manifest[cacheKey], directory) : null;
    return { ...manifest, [cacheKey]: entry };
  });
  if (previousUri && previousUri !== localUri) {
    await FileSystem.deleteAsync(previousUri, { idempotent: true }).catch(() => {});
  }
  return entry;
};

const writeNativeAttachmentCache = async (attachment, writeFile, assertActive) => {
  const directory = getAttachmentCacheDirectory(attachment);
  await ensureDirectory(directory);
  // Publish a new file through the durable manifest only after it is complete.
  // Replacing the old path first can destroy the offline copy on a failed read.
  const revision = getAttachmentRevision(attachment) || "local";
  // Reserve space for the revision, UUID and multibyte characters on native filesystems.
  const name = normalizeAttachmentDisplayNameForMimeType(attachment?.name, attachment?.mimeType);
  const uri = `${directory}${revision}-${generateId()}-${sanitizeFileName(name, 60)}`;
  try {
    assertActive?.();
    await writeFile(uri);
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists || info.isDirectory || !hasValidAttachmentSize(info.size, attachment.size)) {
      throw makeAttachmentError("file_read_failed", { name: attachment?.name });
    }
    await writeAttachmentCacheEntry(attachment, uri, assertActive);
    return uri;
  } catch (error) {
    await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
    throw error;
  }
};

const canReadAttachment = (attachment) => {
  if (!attachment?.storagePath) return true;
  const user = auth.currentUser;
  return user?.emailVerified === true && !!user.uid
    && typeof attachment.storagePath === "string"
    && attachment.storagePath.startsWith(`users/${user.uid}/attachments/`)
    && /^users\/[^/]+\/attachments\/[^/]/.test(attachment.storagePath);
};

const assertAttachmentAccess = (attachment) => {
  if (!canReadAttachment(attachment)) throw makeAttachmentError("auth_required");
};

const requestAttachmentContent = async (uid, operation, signal) => {
  if (!networkAvailable) throw makeAttachmentError("offline_missing");
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort);
  const timeout = setTimeout(abort, 60000);
  try {
    return await postAccountRequest(uid, controller.signal, "attachmentContent", operation);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
  }
};

const getAuthorizedAttachmentBytes = async (attachment) => {
  assertAttachmentAccess(attachment);
  let bytes;
  try {
    bytes = await getBytes(ref(storage, attachment.storagePath), MAX_ATTACHMENT_SIZE_BYTES + 1);
  } catch (error) {
    const networkError = error?.code === "storage/retry-limit-exceeded" || error?.code === "storage/unknown"
      || (error instanceof TypeError && /network|fetch/i.test(error.message));
    if (Platform.OS !== "web" || !networkError) throw error;
    assertAttachmentAccess(attachment);
    bytes = await requestAttachmentContent(auth.currentUser.uid, { action: "owner", path: attachment.storagePath });
  }
  assertAttachmentAccess(attachment);
  if (!hasValidAttachmentSize(bytes.byteLength, attachment.size)) {
    throw makeAttachmentError("file_read_failed", { name: attachment.name });
  }
  const expected = normalizeContentHash(attachment.contentHash).contentHash;
  if (expected) {
    const actual = await getAttachmentContentHash(attachment, bytes);
    if (actual && actual !== expected) throw makeAttachmentError("file_read_failed", { name: attachment.name });
  }
  return bytes;
};

const getManifestCacheEntry = async (attachment) => {
  const cacheKey = getAttachmentCacheKey(attachment);
  const manifest = await readAttachmentCacheManifest();
  return Object.hasOwn(manifest, cacheKey) ? manifest[cacheKey] : null;
};

const matchesAttachmentCacheSource = (attachment, entry) => (
  (entry?.storagePath || null) === (attachment?.storagePath || null)
);

const isCacheEntryFresh = (attachment, entry) => {
  if (!entry?.uri && !entry?.blob && !entry?.bytes) return false;
  const attachmentRevision = getAttachmentRevision(attachment);
  const entryRevision = Number(entry.revision) || 0;
  if (attachmentRevision && entryRevision && entryRevision < attachmentRevision) return false;
  const attachmentSize = Number(attachment?.size) || 0;
  const entrySize = Number(entry.size) || 0;
  if (attachmentSize && entrySize && attachmentSize !== entrySize) return false;
  return true;
};

const canUseCachedAttachment = (attachment, cacheState) => (
  CACHE_FRESH_STATUSES.has(cacheState?.status)
  || (attachment?.storageMode === "local" && cacheState?.status === "stale")
);

const isRemoteUri = (uri = "") => /^https?:\/\//i.test(String(uri || ""));

const getLegacyAttachmentUrl = (attachment) => {
  if (attachment?.storagePath) return null;
  const sourceUri = attachment?.localUri || attachment?.uri;
  return attachment?.downloadURL || attachment?.url || (isRemoteUri(sourceUri) ? sourceUri : null);
};

export const getStoredAttachmentPreview = async (attachment) => {
  if (!attachment?.previewStored || !attachment.storagePath || !networkAvailable) return null;
  assertAttachmentAccess(attachment);
  const metadata = await getMetadata(ref(storage, attachment.storagePath));
  assertAttachmentAccess(attachment);
  const uri = metadata?.customMetadata?.previewUri;
  return uri ? normalizeAttachmentImagePreview({ uri }) : null;
};

export const getAttachmentCacheState = async (attachment, { includeUri = false, preferPreview = false } = {}) => {
  if (!canReadAttachment(attachment)) return { status: "remote", uri: null, stale: false };
  const state = await readAttachmentCacheState(attachment, includeUri, preferPreview);
  assertAttachmentAccess(attachment);
  return state;
};

const readAttachmentCacheState = async (attachment, includeUri, preferPreview) => {
  const localSourceUri = attachment?.storagePath ? null : attachment?.localUri || attachment?.uri || null;
  const remoteUri = getLegacyAttachmentUrl(attachment);
  if (localSourceUri && !isRemoteUri(localSourceUri) && attachment?.storageMode !== "local") {
    return { status: "source", uri: localSourceUri, stale: false };
  }

  if (canUseWebAttachmentCache()) {
    try {
      const webEntry = await getWebAttachmentCacheRecord(attachment);
      if (webEntry && canReadAttachment(attachment)) {
        const fresh = isCacheEntryFresh(attachment, webEntry);
        const preview = preferPreview && fresh && normalizeAttachmentImagePreview(webEntry.imagePreview);
        return {
          ...(preview && { preview }),
          status: fresh ? "local" : "stale",
          uri: includeUri && !preview ? getWebAttachmentCachedObjectUrl(webEntry) : "",
          stale: !fresh,
          cachedAt: webEntry.cachedAt || null,
        };
      }
    } catch (error) {}
  }

  if (!canUseNativeAttachmentCache()) {
    return {
      status: attachment?.storagePath || remoteUri || localSourceUri ? "remote" : "missing",
      uri: remoteUri || localSourceUri,
      stale: false,
    };
  }

  const candidates = [];
  const directory = getAttachmentCacheDirectory(attachment);
  const manifestEntry = await getManifestCacheEntry(attachment);
  const matchesSource = matchesAttachmentCacheSource(attachment, manifestEntry);
  const manifestUri = matchesSource && getManifestFileUri(manifestEntry, directory);
  if (manifestUri) candidates.push({ ...manifestEntry, uri: manifestUri });

  const deterministicUri = !attachment?.storagePath && matchesSource && getAttachmentCacheFileUri(attachment);
  if (deterministicUri) {
    candidates.push({
      ...manifestEntry,
      uri: deterministicUri,
      revision: getAttachmentRevision(attachment),
      storagePath: attachment?.storagePath || null,
      size: Number(attachment?.size) || 0,
    });
  }

  for (const entry of candidates) {
    try {
      const info = await FileSystem.getInfoAsync(entry.uri);
      if (info.exists && !info.isDirectory && hasValidAttachmentSize(info.size, attachment.size || entry.size)) {
        const fresh = isCacheEntryFresh(attachment, entry);
        const preview = preferPreview && fresh && normalizeAttachmentImagePreview(entry.imagePreview);
        return {
          ...(preview && { preview }),
          status: fresh ? "local" : "stale",
          uri: entry.uri,
          stale: !fresh,
          cachedAt: entry.cachedAt || null,
        };
      }
    } catch (error) {}
  }

  // A lost manifest must not make complete local-only files unrecoverable.
  if (!attachment?.storagePath && matchesSource) {
    try {
      const prefix = `${getAttachmentRevision(attachment) || "local"}-`;
      const files = await FileSystem.readDirectoryAsync(directory);
      for (const file of files.filter((name) => name.startsWith(prefix))) {
        const uri = `${directory}${file}`;
        if (!isDirectAttachmentCacheFile(uri, directory)) continue;
        const info = await FileSystem.getInfoAsync(uri);
        if (!info.exists || info.isDirectory || !hasValidAttachmentSize(info.size, attachment.size)) continue;
        await writeAttachmentCacheEntry(attachment, uri);
        return { status: "local", uri, stale: false };
      }
    } catch (error) {}
  }

  return {
    status: attachment?.storagePath || remoteUri ? "remote" : "missing",
    uri: remoteUri || localSourceUri,
    stale: false,
  };
};

export const cacheAttachmentFromLocalUri = async (attachment, sourceUri, { required = false, sourceBlob, assertActive } = {}) => {
  if (canUseWebAttachmentCache()) {
    try {
      const blob = sourceBlob || await getWebAttachmentSourceBlob(attachment, sourceUri);
      if (!blob?.size) throw makeAttachmentError("file_read_failed", { name: attachment?.name });

      assertActive?.();
      const webEntry = await writeWebAttachmentCacheRecord(attachment, blob);
      assertActive?.();
      return {
        ...attachment,
        localUri: getWebAttachmentCachedObjectUrl(webEntry) || sourceUri || attachment?.localUri || attachment?.uri || null,
        cacheState: "local",
        cacheRevision: getAttachmentRevision(attachment),
      };
    } catch (error) {
      if (required) throw makeAttachmentError("cache_unavailable", { originalError: error });
      return attachment;
    }
  }

  if (!canUseNativeAttachmentCache() || !sourceUri) {
    if (required) throw makeAttachmentError("cache_unavailable");
    return attachment;
  }

  const cacheDirectory = getAttachmentCacheDirectory(attachment);
  if (!cacheDirectory) return attachment;

  try {
    await ensureDirectory(ATTACHMENT_CACHE_DIR);
    const cacheUri = await writeNativeAttachmentCache(attachment, (uri) => (
      FileSystem.copyAsync({ from: sourceUri, to: uri })
    ), assertActive);
    return {
      ...attachment,
      localUri: cacheUri,
      cacheState: "local",
      cacheRevision: getAttachmentRevision(attachment),
    };
  } catch (error) {
    if (required) throw makeAttachmentError("cache_unavailable", { originalError: error });
    return attachment;
  }
};

const getAttachmentDownloadKey = (attachment) => [
  getAttachmentCacheKey(attachment),
  attachment?.storagePath || "",
  getLegacyAttachmentUrl(attachment) || "",
  getAttachmentRevision(attachment),
].join("|");

const mergePreparedAttachment = (attachment, prepared) => ({
  ...attachment,
  ...(prepared.downloadURL && !attachment?.downloadURL ? { downloadURL: prepared.downloadURL } : {}),
  ...(prepared.localUri !== undefined ? { localUri: prepared.localUri } : {}),
  openUri: prepared.openUri,
  cacheState: prepared.cacheState,
  ...(prepared.cacheRevision !== undefined ? { cacheRevision: prepared.cacheRevision } : {}),
});

const runEnsureLocalAttachment = async (attachment, { forceDownload = false } = {}, inFlightEntry = null) => {
  const assertActive = () => {
    assertAttachmentAccess(attachment);
    assertDownloadActive(inFlightEntry);
  };
  const localSourceUri = attachment?.localUri || attachment?.uri || null;
  const cacheState = await getAttachmentCacheState(attachment, { includeUri: true });
  assertActive();
  const refreshFromCloud = forceDownload && networkAvailable && attachment?.storagePath;
  const memoryEntry = Platform.OS === "web" && attachment?.storagePath ? {
    cacheKey: getAttachmentCacheKey(attachment), storagePath: attachment.storagePath,
    revision: getAttachmentRevision(attachment), size: attachment.size,
  } : null;
  if (memoryEntry && !refreshFromCloud) {
    const uri = webAttachmentObjectUrls.get(getWebAttachmentObjectUrlKey(memoryEntry))?.uri;
    if (uri) return { ...attachment, localUri: uri, openUri: uri, cacheState: "memory", cacheRevision: memoryEntry.revision };
  }
  if (!refreshFromCloud && canUseCachedAttachment(attachment, cacheState) && cacheState.uri) {
    return {
      ...attachment,
      localUri: cacheState.uri,
      openUri: cacheState.uri,
      cacheState: cacheState.status,
    };
  }

  if (attachment?.storageMode === "local") throw makeAttachmentError("local_missing", { name: attachment?.name });
  if (!networkAvailable) throw makeAttachmentError("offline_missing", { name: attachment?.name });

  if (attachment?.storagePath) {
    if (inFlightEntry) inFlightEntry.downloading = true;
    try {
      const bytes = await getAuthorizedAttachmentBytes(attachment);
      assertActive();
      let localUri;
      let cacheStatus = "local";
      if (Platform.OS === "web") {
        const mimeType = getAttachmentMimeType(attachment);
        const blob = new Blob([bytes], { type: isAttachmentMimeTypeAllowed(attachment.name, mimeType) ? mimeType : "application/octet-stream" });
        const entry = await writeWebAttachmentCacheRecord(attachment, blob).catch(() => null);
        assertActive();
        if (!entry) cacheStatus = "memory";
        localUri = getWebAttachmentCachedObjectUrl(entry || {
          ...memoryEntry, blob, name: attachment.name, mimeType,
        }, forceDownload);
      } else {
        if (!canUseNativeAttachmentCache()) throw makeAttachmentError("cache_unavailable", { name: attachment.name });
        localUri = await writeNativeAttachmentCache(attachment, async (uri) => {
          await new NativeFile(uri).write(new Uint8Array(bytes));
        }, assertActive);
      }
      if (!localUri) throw makeAttachmentError("cache_unavailable", { name: attachment.name });
      return { ...attachment, localUri, openUri: localUri, cacheState: cacheStatus, cacheRevision: getAttachmentRevision(attachment) };
    } catch (error) {
      if (error?.attachmentCode === "auth_required") throw error;
      if (cacheState.uri && cacheState.status === "local"
        && ![401, 403, 404].includes(error?.status)
        && !["storage/unauthorized", "storage/unauthenticated", "storage/object-not-found"].includes(error?.code)) {
        return { ...attachment, localUri: cacheState.uri, openUri: cacheState.uri, cacheState: cacheState.status };
      }
      throw makeAttachmentError("download_failed", { name: attachment.name, originalError: error });
    }
  }

  const remoteUri = getLegacyAttachmentUrl(attachment);
  if (remoteUri && !parseAttachmentUrl(remoteUri)) {
    throw makeAttachmentError("open_failed", { name: attachment?.name });
  }
  if (canUseWebAttachmentCache()) {
    if (!remoteUri) throw makeAttachmentError("open_failed", { name: attachment?.name });

    if (inFlightEntry) inFlightEntry.downloading = true;
    try {
      const blob = await getWebAttachmentSourceBlob(attachment, remoteUri);
      assertActive();
      if (blob?.size) {
        const cacheReadyAttachment = {
          ...attachment,
          downloadURL: attachment?.downloadURL || attachment?.url || remoteUri,
        };
        const webEntry = await writeWebAttachmentCacheRecord(cacheReadyAttachment, blob);
        assertActive();
        const objectUrl = getWebAttachmentCachedObjectUrl(webEntry) || remoteUri;
        return {
          ...cacheReadyAttachment,
          localUri: objectUrl,
          openUri: objectUrl,
          cacheState: "local",
          cacheRevision: getAttachmentRevision(attachment),
        };
      }
    } catch (error) {
      if (forceDownload) {
        throw makeAttachmentError("download_failed", {
          name: attachment?.name,
          originalError: error,
        });
      }
    }

    return {
      ...attachment,
      openUri: remoteUri,
      cacheState: "remote",
    };
  }

  if (!canUseNativeAttachmentCache()) {
    if (!remoteUri) throw makeAttachmentError("open_failed", { name: attachment?.name });
    return {
      ...attachment,
      openUri: remoteUri,
      cacheState: "remote",
    };
  }

  const downloadURL = remoteUri;
  if (!downloadURL) {
    if (localSourceUri) {
      return cacheAttachmentFromLocalUri(attachment, localSourceUri);
    }
    throw makeAttachmentError("open_failed", { name: attachment?.name });
  }

  const cacheUri = getAttachmentCacheFileUri(attachment);
  const cacheDirectory = getAttachmentCacheDirectory(attachment);
  if (!cacheUri || !cacheDirectory) {
    throw makeAttachmentError("cache_unavailable", { name: attachment?.name });
  }

  if (inFlightEntry) inFlightEntry.downloading = true;
  try {
    await ensureDirectory(ATTACHMENT_CACHE_DIR);
    const downloadedUri = await writeNativeAttachmentCache(attachment, async (uri) => {
      const result = await FileSystem.downloadAsync(downloadURL, uri);
      if (result.status < 200 || result.status >= 300) {
        throw makeAttachmentError("download_failed", { name: attachment?.name });
      }
    }, assertActive);
    const cachedAttachment = {
      ...attachment,
      downloadURL,
      localUri: downloadedUri,
      openUri: downloadedUri,
      cacheState: "local",
      cacheRevision: getAttachmentRevision(attachment),
    };
    return cachedAttachment;
  } catch (error) {
    if (cacheState.uri && cacheState.status === "local") {
      return {
        ...attachment,
        localUri: cacheState.uri,
        openUri: cacheState.uri,
        cacheState: cacheState.status,
      };
    }
    throw makeAttachmentError("download_failed", {
      name: attachment?.name,
      originalError: error,
    });
  }
};

export const ensureLocalAttachment = async (attachment, { forceDownload = false } = {}) => {
  assertAttachmentAccess(attachment);
  const prepared = await prepareLocalAttachment(attachment, forceDownload);
  assertAttachmentAccess(attachment);
  return prepared;
};

const prepareLocalAttachment = async (attachment, forceDownload) => {
  const localSourceUri = attachment?.localUri || attachment?.uri || null;
  const remoteSource = isRemoteUri(localSourceUri);
  if (!attachment?.storagePath && remoteSource && !parseAttachmentUrl(localSourceUri)) {
    throw makeAttachmentError("open_failed", { name: attachment?.name });
  }
  if (localSourceUri && !remoteSource && attachment?.storageMode !== "local" && !attachment?.storagePath && !forceDownload) {
    return {
      ...attachment,
      localUri: localSourceUri,
      openUri: localSourceUri,
      cacheState: "source",
    };
  }

  // Do not wait for an earlier Firebase request to time out after a disconnect.
  const downloadKey = getAttachmentDownloadKey(attachment);
  if (!networkAvailable && inFlightAttachmentDownloads.get(downloadKey)?.downloading) {
    return runEnsureLocalAttachment(attachment);
  }
  while (inFlightAttachmentDownloads.has(downloadKey)) {
    const existing = inFlightAttachmentDownloads.get(downloadKey);
    if (!forceDownload || existing.forceDownload || existing.downloading) {
      return mergePreparedAttachment(attachment, await existing.promise);
    }
    await existing.promise.catch(() => {});
    assertDownloadActive(existing);
  }

  const entry = {
    cacheKey: getAttachmentCacheKey(attachment), storagePath: attachment?.storagePath,
    forceDownload, downloading: false, cancelled: false, promise: null,
  };
  entry.promise = runEnsureLocalAttachment(attachment, { forceDownload }, entry).then((prepared) => {
    assertDownloadActive(entry);
    return prepared;
  });
  inFlightAttachmentDownloads.set(downloadKey, entry);
  try {
    return await entry.promise;
  } finally {
    if (inFlightAttachmentDownloads.get(downloadKey) === entry) {
      inFlightAttachmentDownloads.delete(downloadKey);
    }
  }
};

export const deleteLocalAttachmentCache = async (attachment) => {
  const cacheKey = typeof attachment === "string" ? attachment : getAttachmentCacheKey(attachment);
  if (!isAttachmentCacheSegment(cacheKey)) return;
  cancelAttachmentDownloads((key) => key === cacheKey);
  if (Platform.OS === "web") {
    await deleteWebAttachmentCacheRecord(cacheKey);
  }

  if (!canUseNativeAttachmentCache()) return;

  const cacheDirectory = getAttachmentCacheDirectory({ cacheKey });

  await updateAttachmentCacheManifest((manifest) => {
    delete manifest[cacheKey];
    return manifest;
  });

  if (!cacheDirectory) return;
  await FileSystem.deleteAsync(cacheDirectory, { idempotent: true });
};

export const clearAllLocalAttachmentCaches = async ({ preserve = [], ownerId, ownedFiles = [] } = {}) => {
  const failures = [];
  const preservedKeys = new Set(preserve.map(getAttachmentCacheKey));
  const ownedKeys = new Set(ownedFiles.map(getAttachmentCacheKey));
  const ownerPath = ownerId ? `users/${ownerId}/attachments/` : null;
  const shouldClear = (key, path) => !preservedKeys.has(key)
    && (!ownerPath || ownedKeys.has(key) || (typeof path === 'string' && path.startsWith(ownerPath)));
  cancelAttachmentDownloads(shouldClear);

  if (Platform.OS === "web") {
    try {
      await runWebAttachmentCacheTransaction("readwrite", (store, resolve, reject) => {
        const request = store.openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          if (shouldClear(cursor.key, cursor.value?.storagePath)) {
            ownedKeys.add(cursor.key);
            cursor.delete();
          }
          cursor.continue();
        };
        request.onerror = () => reject(request.error);
        return null;
      });
    } catch (error) {
      failures.push(error);
    }
    webAttachmentObjectUrls.forEach(({ uri, storagePath }, key) => {
      if (!shouldClear(key.split("|")[0], storagePath)) return;
      revokeWebObjectUrl(uri);
      webAttachmentObjectUrls.delete(key);
    });
  }

  if (canUseNativeAttachmentCache()) {
    try {
      // A commit already being saved may publish a directory owned by this account.
      await attachmentManifestQueue;
      const manifest = await readAttachmentCacheManifest();
      for (const [key, entry] of Object.entries(manifest)) {
        if (shouldClear(key, entry?.storagePath)) ownedKeys.add(key);
      }
      if (!ownerPath && !preservedKeys.size) await FileSystem.deleteAsync(ATTACHMENT_CACHE_DIR, { idempotent: true });
      else if ((await FileSystem.getInfoAsync(ATTACHMENT_CACHE_DIR)).exists) {
        const preservedDirectories = new Set([...preservedKeys].map(sanitizePathSegment));
        const ownedDirectories = new Set([...ownedKeys].map(sanitizePathSegment));
        const directories = await FileSystem.readDirectoryAsync(ATTACHMENT_CACHE_DIR);
        for (const directory of directories) {
          if (isAttachmentCacheSegment(directory) && !preservedDirectories.has(directory)
            && (!ownerPath || ownedDirectories.has(directory))) {
            await FileSystem.deleteAsync(`${ATTACHMENT_CACHE_DIR}${directory}/`, { idempotent: true });
          }
        }
      }
      await updateAttachmentCacheManifest((current) => Object.fromEntries(
        Object.entries(current).filter(([key, entry]) => !shouldClear(key, entry?.storagePath)),
      ));
    } catch (error) {
      failures.push(error);
    }
  }

  if (failures.length > 0) {
    const error = makeAttachmentError("cache_clear_failed");
    error.cause = failures[0];
    throw error;
  }
};

const createDraftAttachment = (asset, source) => {
  const originalName = getAssetName(asset, source === "file" ? "attachment" : "photo");
  const mimeType = inferAttachmentMimeType(originalName, asset?.mimeType || getAssetFile(asset)?.type);
  const name = normalizeAttachmentDisplayNameForMimeType(originalName, mimeType);
  const size = getAssetSize(asset);

  return {
    id: generateId(),
    name,
    mimeType,
    size,
    source,
    status: "pending",
    localUri: asset?.uri || null,
    file: Platform.OS === "web" ? getAssetFile(asset) : null,
    createdAt: Date.now(),
    ...(asset?.duration > 0 && { duration: asset.duration }),
  };
};

const validateAsset = (asset, source, { allowCompressionCandidate = true } = {}) => {
  const name = getAssetName(asset, source === "file" ? "attachment" : "photo");
  const size = getAssetSize(asset);
  const mimeType = inferAttachmentMimeType(name, asset?.mimeType || getAssetFile(asset)?.type, "");

  if (
    size > MAX_ATTACHMENT_SIZE_BYTES
    && (!allowCompressionCandidate || !isOversizedImageCompressionCandidate(asset, source))
  ) {
    return makeAttachmentError("file_too_large", { name, size });
  }

  if (getAssetFile(asset)?.size === 0 || (asset?.size === 0 && !size && asset?.uri)) {
    return makeAttachmentError("file_read_failed", { name });
  }

  if (!isAttachmentMimeTypeAllowed(name, mimeType)) {
    return makeAttachmentError("file_type_unsupported", { name });
  }

  return null;
};

const isInsideNativeCacheDirectory = (uri) => {
  const cacheDirectory = FileSystem.cacheDirectory;
  if (Platform.OS === "web" || typeof uri !== "string" || !cacheDirectory) return false;
  const normalizedCacheDir = cacheDirectory.endsWith("/") ? cacheDirectory : `${cacheDirectory}/`;
  if (!uri.startsWith(normalizedCacheDir) || uri.length <= normalizedCacheDir.length) return false;
  const relativePath = uri.slice(normalizedCacheDir.length);
  if (/\\/.test(relativePath)) return false;
  let decodedPath = relativePath;
  try {
    decodedPath = decodeURIComponent(relativePath);
  } catch (_) {}
  return !decodedPath.split("/").some((segment) => segment === "..");
};

// Only picker-created drafts own their temporary copies. Other callers can supply any local URI.
const nativePickerCopies = new WeakMap();

const cleanupNativePickerCopies = async (copies, retained) => {
  if (Platform.OS === "web" || !copies.length) return;
  const retainedUris = new Set(retained.map(item => item?.localUri || item?.uri).filter(Boolean));
  const uris = Array.from(new Set(
    copies.filter(uri => uri && !retainedUris.has(uri) && isInsideNativeCacheDirectory(uri))
  ));
  if (!uris.length) return;
  await Promise.allSettled(
    uris.map((uri) => FileSystem.deleteAsync?.(uri, { idempotent: true }))
  );
};

const partitionPickAssets = (assets, source, currentCount = 0) => {
  const attachments = [];
  const errors = [];
  const rejectedAssets = [];

  (Array.isArray(assets) ? assets : []).forEach((asset) => {
    if (currentCount + attachments.length >= MAX_ATTACHMENTS_PER_ENTITY) {
      errors.push(makeAttachmentError("too_many", {
        max: MAX_ATTACHMENTS_PER_ENTITY,
        name: getAssetName(asset),
      }));
      rejectedAssets.push(asset);
      return;
    }

    const validationError = validateAsset(asset, source);
    if (validationError) {
      errors.push(validationError);
      rejectedAssets.push(asset);
      return;
    }

    attachments.push(createDraftAttachment(asset, source));
  });

  return { attachments, errors, rejectedAssets };
};

const buildPickResult = (assets, source, currentCount = 0) => {
  const { attachments, errors } = partitionPickAssets(assets, source, currentCount);
  return { attachments, errors };
};

const buildNativePickResult = async (assets, source, currentCount = 0) => {
  const picked = Array.isArray(assets) ? assets : [];
  if (Platform.OS === "web") {
    // Expo creates an extra URL for each File, even for rejected assets.
    return buildPickResult(picked.map((asset) => {
      if (!(asset?.file instanceof Blob) || !asset.uri?.startsWith("blob:")) return asset;
      revokeWebObjectUrl(asset.uri);
      return { ...asset, uri: null };
    }), source, currentCount);
  }
  // Android content providers can omit the size even after copying a picker file.
  const resolved = await Promise.all(picked.map(async (asset) => {
    if (getAssetSize(asset) || !asset?.uri) return asset;
    const info = await FileSystem.getInfoAsync(asset.uri).catch(() => null);
    return { ...asset, size: info?.size || 0 };
  }));
  const { attachments, errors, rejectedAssets } = partitionPickAssets(resolved, source, currentCount);
  for (const draft of attachments) nativePickerCopies.set(draft, draft.localUri);
  await cleanupNativePickerCopies(rejectedAssets.map(asset => asset?.uri), attachments);
  return { attachments, errors };
};

export const buildAttachmentPickResultFromWebFiles = (files, currentCount = 0) => {
  if (Platform.OS !== "web") return { attachments: [], errors: [] };

  const assets = Array.from(files || [])
    .filter((file) => file && typeof file === "object")
    .map((file) => ({
      file,
      name: file.name,
      mimeType: file.type,
      size: file.size,
    }));

  return buildPickResult(assets, "file", currentCount);
};

export const pickAttachmentFiles = async ({ currentCount = 0 } = {}) => {
  try {
    const result = await DocumentPicker.getDocumentAsync({
      type: PICKER_MIME_TYPES,
      multiple: true,
      copyToCacheDirectory: true,
      base64: false,
    });

    if (result?.canceled) return { attachments: [], errors: [] };
    return await buildNativePickResult(result?.assets, "file", currentCount);
  } catch (error) {
    throw makeAttachmentError("picker_failed", { originalError: error });
  }
};

export const pickAttachmentPhotos = async ({ currentCount = 0, videos = false } = {}) => {
  try {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: videos ? ["images", "videos"] : ["images"],
      allowsMultipleSelection: true,
      selectionLimit: Math.max(1, MAX_ATTACHMENTS_PER_ENTITY - currentCount),
      exif: false,
      // Android keeps animated GIFs only without picker compression or cropping.
      // Other photos are sanitized and resized once by prepareAttachmentForUpload.
      allowsEditing: false,
      quality: 1,
    });

    if (result?.canceled) return { attachments: [], errors: [] };
    return await buildNativePickResult(result?.assets, "photo", currentCount);
  } catch (error) {
    if (error?.attachmentCode) throw error;
    throw makeAttachmentError("picker_failed", { originalError: error });
  }
};

export const pickAttachmentMedia = (options) => pickAttachmentPhotos({ ...options, videos: true });

export const captureAttachmentPhoto = async ({ currentCount = 0 } = {}) => {
  try {
    if (currentCount >= MAX_ATTACHMENTS_PER_ENTITY) {
      return {
        attachments: [],
        errors: [makeAttachmentError("too_many", { max: MAX_ATTACHMENTS_PER_ENTITY })],
      };
    }

    if (Platform.OS !== "web") {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission?.granted) {
        throw makeAttachmentError("camera_permission_denied");
      }
    }

    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: false,
      cameraType: ImagePicker.CameraType?.back,
      exif: false,
      quality: 1,
    });

    if (result?.canceled) return { attachments: [], errors: [] };
    return await buildNativePickResult(result?.assets, "camera", currentCount);
  } catch (error) {
    if (error?.attachmentCode) throw error;
    throw makeAttachmentError("camera_unavailable", { originalError: error });
  }
};

// Sizes read in the interface language ("20 МБ"); an empty size is blank unless zero is asked for.
export const formatFileSize = (size, lang, showZero = false) => {
  const bytes = Number(size) || 0;
  const unit = (key) => t(`common.file_units.${key}`, lang);
  if (bytes <= 0) return showZero ? `0 ${unit("b")}` : "";
  if (bytes < 1024) return `${bytes} ${unit("b")}`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} ${unit("kb")}`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} ${unit("mb")}`;
};

export const formatAttachmentError = (error, lang) => {
  const code = getAttachmentErrorCode(error);
  const params = error?.params || {};
  const fallback = t("attachments.errors.upload_failed", lang);
  const template = t(`attachments.errors.${code}`, lang);
  const resolvedTemplate = template === `attachments.errors.${code}` ? fallback : template;
  const limit = code === "storage_limit_reached" ? params.limit || getAccountStorageLimit(false) : MAX_ATTACHMENT_SIZE_BYTES;

  return interpolate(resolvedTemplate, {
    name: params.name || t("attachments.file", lang),
    max: params.max || "",
    limit: formatFileSize(limit, lang),
  });
};

export const normalizeAttachmentList = (attachments) => (
  Array.isArray(attachments)
    ? attachments
      .filter((attachment) => attachment && typeof attachment === "object")
      .map((attachment) => {
          const compression = normalizeAttachmentCompression(attachment.compression);
          const imagePreview = normalizeAttachmentImagePreview(attachment.imagePreview);
          return {
            id: attachment.id || generateId(),
          fileId: attachment.fileId || attachment.libraryId || null,
            name: sanitizeFileName(attachment.name || "attachment"),
          mimeType: inferAttachmentMimeType(attachment.name, attachment.mimeType),
          size: Number(attachment.size) || 0,
          storageMode: attachment.storageMode === "local" ? "local" : "cloud",
          storagePath: attachment.storagePath || null,
          downloadURL: attachment.storagePath ? null : attachment.downloadURL || attachment.url || null,
          cacheKey: getAttachmentCacheKey(attachment),
          cloudRevision: getAttachmentRevision(attachment),
          createdAt: Number(attachment.createdAt) || Date.now(),
          uploadedAt: Number(attachment.uploadedAt) || null,
          privacySanitized: attachment.privacySanitized === true,
          ...normalizeContentHash(attachment.contentHash),
          ...(attachment.previewStored === true && { previewStored: true }),
          ...(compression ? { compression } : {}),
          ...(imagePreview ? { imagePreview } : {}),
        };
      })
      .filter((attachment) => (
        attachment.storageMode === "local"
        || attachment.storagePath
      ))
    : []
);

export const normalizeAttachmentDraftList = (attachments) => (
  Array.isArray(attachments)
    ? attachments.filter((attachment) => attachment && typeof attachment === "object")
    : []
);

const getStoragePath = (userId, attachment, revisionId) => (
  `users/${userId}/attachments/${sanitizePathSegment(attachment.id)}/${revisionId}/${sanitizeFileName(attachment.name)}`
);

const updateUploadGrant = async (userId, action, path, size) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const result = await postAccountRequest(userId, controller.signal, "reserveAttachmentUpload", { action, path, size });
    if (result?.ok !== true) throw makeAttachmentError("upload_failed");
  } catch (error) {
    if (controller.signal.aborted) throw makeAttachmentError("network_failed");
    if (error.message === "account_changed") throw makeAttachmentError("auth_required");
    if (["auth_required", "email_unverified", "storage_limit_reached", "storage_quota_exceeded", "storage_unauthorized"].includes(error.message)) {
      throw makeAttachmentError(error.message, { limit: error.limit });
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
};

const getAttachmentUploadUserId = async (requestedUserId) => {
  const currentUser = auth?.currentUser;
  if (!currentUser?.uid) throw makeAttachmentError("auth_required");
  if (requestedUserId && currentUser.uid !== requestedUserId) {
    throw makeAttachmentError("auth_required");
  }

  try {
    let tokenResult = await currentUser.getIdTokenResult();
    if (tokenResult?.claims?.email_verified !== true) {
      await currentUser.reload();
      tokenResult = await currentUser.getIdTokenResult(true);
    }
    if (auth.currentUser?.uid !== currentUser.uid) throw makeAttachmentError("auth_required");

    if (tokenResult?.claims?.email_verified !== true) {
      throw makeAttachmentError("email_unverified");
    }

    return currentUser.uid;
  } catch (error) {
    if (error?.attachmentCode) throw error;
    if (error?.code === "auth/network-request-failed") {
      throw makeAttachmentError("network_failed", { originalError: error });
    }
    throw makeAttachmentError("auth_refresh_failed", { originalError: error });
  }
};

const logAttachmentUploadError = (error) => {
  if (typeof console === "undefined" || typeof console.warn !== "function") return;

  console.warn("Attachment upload failed", {
    attachmentCode: getAttachmentErrorCode(error),
    firebaseCode: error?.code,
    message: error?.message,
    originalCode: error?.params?.originalError?.code,
    originalMessage: error?.params?.originalError?.message,
  });
};

const getNativeImageSize = (uri) => new Promise((resolve) => {
  if (!uri || typeof NativeImage?.getSize !== "function") {
    resolve(null);
    return;
  }

  NativeImage.getSize(
    uri,
    (width, height) => resolve({ width, height }),
    () => resolve(null)
  );
});

const deleteNativeCompressionCandidate = async (candidate) => {
  if (Platform.OS === "web" || !candidate?.uri) return;
  try {
    await FileSystem.deleteAsync(candidate.uri, { idempotent: true });
  } catch (error) {}
};

const getPreviewResizeDimensions = (width, height) => {
  const sourceWidth = Number(width) || 0;
  const sourceHeight = Number(height) || 0;

  if (!sourceWidth || !sourceHeight) {
    return { width: IMAGE_PREVIEW_MAX_DIMENSION };
  }

  const longestSide = Math.max(sourceWidth, sourceHeight);
  if (longestSide <= IMAGE_PREVIEW_MAX_DIMENSION) {
    return { width: sourceWidth, height: sourceHeight };
  }

  const scale = IMAGE_PREVIEW_MAX_DIMENSION / longestSide;
  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
  };
};

const createNativeAttachmentImagePreview = async (sourceUri, sourceDimensions) => {
  if (!sourceUri) return null;

  let result = null;
  try {
    const previewDimensions = getPreviewResizeDimensions(
      sourceDimensions?.width,
      sourceDimensions?.height
    );
    result = await ImageManipulator.manipulateAsync(
      sourceUri,
      [{ resize: previewDimensions }],
      {
        compress: IMAGE_PREVIEW_JPEG_QUALITY,
        format: ImageManipulator.SaveFormat.JPEG,
        base64: true,
      }
    );
    const uri = result?.base64 ? `data:image/jpeg;base64,${result.base64}` : "";
    return normalizeAttachmentImagePreview({
      uri,
      width: result?.width || previewDimensions.width,
      height: result?.height || previewDimensions.height,
    });
  } catch (error) {
    return null;
  } finally {
    if (result?.uri && result.uri !== sourceUri) {
      await deleteNativeCompressionCandidate({ uri: result.uri });
    }
  }
};

const componentToHex = (value) => (
  Math.max(0, Math.min(255, Math.round(value) || 0)).toString(16).padStart(2, "0")
);

const rgbToHex = (red, green, blue) => (
  `#${componentToHex(red)}${componentToHex(green)}${componentToHex(blue)}`
);

const getAverageColorFromImageData = (data, width, height, startX, endX) => {
  let red = 0;
  let green = 0;
  let blue = 0;
  let count = 0;
  const sampleStep = Math.max(1, Math.round(Math.max(width, height) / 16));

  for (let y = 0; y < height; y += sampleStep) {
    for (let x = startX; x < endX; x += sampleStep) {
      const offset = (y * width + x) * 4;
      const alpha = data[offset + 3];
      if (alpha < 24) continue;

      red += data[offset];
      green += data[offset + 1];
      blue += data[offset + 2];
      count += 1;
    }
  }

  if (!count) return null;
  return rgbToHex(red / count, green / count, blue / count);
};

const getCanvasPreviewColors = (context, width, height) => {
  try {
    const imageData = context.getImageData(0, 0, width, height).data;
    const stops = [0, 1, 2].map((index) => {
      const startX = Math.floor((width * index) / 3);
      const endX = Math.max(startX + 1, Math.floor((width * (index + 1)) / 3));
      return getAverageColorFromImageData(imageData, width, height, startX, endX);
    }).filter(Boolean);

    return Array.from(new Set(stops));
  } catch (error) {
    return [];
  }
};

const createWebAttachmentImagePreview = (image) => {
  if (typeof document === "undefined" || !image) return null;

  try {
    const sourceWidth = image.videoWidth || image.naturalWidth || image.width || 0;
    const sourceHeight = image.videoHeight || image.naturalHeight || image.height || 0;
    const dimensions = getPreviewResizeDimensions(sourceWidth, sourceHeight);
    const canvas = document.createElement("canvas");
    canvas.width = dimensions.width || IMAGE_PREVIEW_MAX_DIMENSION;
    canvas.height = dimensions.height || IMAGE_PREVIEW_MAX_DIMENSION;

    const context = canvas.getContext("2d");
    if (!context || !canvas.width || !canvas.height) return null;

    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    const colors = getCanvasPreviewColors(context, canvas.width, canvas.height);
    let uri = "";
    try {
      uri = canvas.toDataURL("image/jpeg", IMAGE_PREVIEW_JPEG_QUALITY);
    } catch (error) {}

    return normalizeAttachmentImagePreview({
      uri,
      colors,
      width: canvas.width,
      height: canvas.height,
    });
  } catch (error) {
    return null;
  }
};

const isBetterImageUploadCandidate = (candidate, currentCandidate) => {
  if (!candidate?.size) return false;
  if (!currentCandidate?.size) return true;
  if (candidate.size !== currentCandidate.size) return candidate.size < currentCandidate.size;
  return (Number(candidate.quality) || 0) > (Number(currentCandidate.quality) || 0);
};

const createNativeCompressedImageCandidate = async (
  sourceUri,
  actions,
  dimensions,
  outputFormat,
  quality,
  sourceDimensions
) => {
  try {
    const result = await ImageManipulator.manipulateAsync(sourceUri, actions, {
      compress: quality,
      format: outputFormat.nativeFormat,
    });
    const info = await FileSystem.getInfoAsync(result.uri);
    const candidate = {
      uri: result.uri,
      size: Number(info?.size) || 0,
      outputFormat,
      quality,
      width: Number(result.width || dimensions?.width || sourceDimensions?.width) || null,
      height: Number(result.height || dimensions?.height || sourceDimensions?.height) || null,
      resized: Boolean(dimensions?.resized),
    };

    if (!candidate.size) {
      await deleteNativeCompressionCandidate(candidate);
      return null;
    }

    return candidate;
  } catch (error) {
    return null;
  }
};

const compressNativeImageAttachment = async (attachment) => {
  const sourceUri = attachment.localUri || attachment.uri;
  if (!sourceUri) return attachment;

  const sourceDimensions = await getNativeImageSize(sourceUri);
  const compressionPlans = sourceDimensions
    ? getImageCompressionPlans(sourceDimensions.width, sourceDimensions.height)
    : [{ width: null, height: null, resized: false }];
  let uploadCandidate = null;
  const targetBytes = getImageCompressionTargetBytes(attachment);

  for (const outputFormat of IMAGE_UPLOAD_OUTPUT_FORMATS) {
    let formatBestCandidate = null;

    const qualitySteps = getImageUploadQualitySteps(outputFormat);
    for (let attempt = 0; attempt < qualitySteps.length; attempt += 1) {
      const dimensions = compressionPlans[Math.min(attempt, compressionPlans.length - 1)];
      const quality = qualitySteps[attempt];
      const actions = dimensions?.resized
        ? [{ resize: { width: dimensions.width, height: dimensions.height } }]
        : [];

      const candidate = await createNativeCompressedImageCandidate(
        sourceUri,
        actions,
        dimensions,
        outputFormat,
        quality,
        sourceDimensions
      );
      if (!candidate && outputFormat.codec === "webp") break;
      if (!candidate) continue;

      if (isBetterImageUploadCandidate(candidate, formatBestCandidate)) {
        await deleteNativeCompressionCandidate(formatBestCandidate);
        formatBestCandidate = candidate;
      } else {
        await deleteNativeCompressionCandidate(candidate);
      }
      if (formatBestCandidate?.size <= targetBytes) break;
    }

    if (formatBestCandidate && shouldUseCompressedImage(attachment, formatBestCandidate.size)) {
      uploadCandidate = formatBestCandidate;
      break;
    }

    await deleteNativeCompressionCandidate(formatBestCandidate);
  }

  if (!uploadCandidate) {
    return attachment;
  }

  const imagePreview = await createNativeAttachmentImagePreview(uploadCandidate.uri, uploadCandidate);
  const compressedAttachment = {
    ...attachment,
    name: getPrivateImageAttachmentName(attachment, uploadCandidate.outputFormat),
    mimeType: uploadCandidate.outputFormat.mimeType,
    size: uploadCandidate.size,
    localUri: uploadCandidate.uri,
    uri: uploadCandidate.uri,
    file: null,
    ...(imagePreview ? { imagePreview } : {}),
  };

  return withImageCompressionMetadata(compressedAttachment, {
    originalAttachment: attachment,
    outputFormat: uploadCandidate.outputFormat,
    quality: uploadCandidate.quality,
    width: uploadCandidate.width,
    height: uploadCandidate.height,
    resized: Boolean(uploadCandidate.resized),
  });
};

const getWebObjectUrl = (blob) => {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return "";
  return URL.createObjectURL(blob);
};

const loadWebImageElement = (uri) => new Promise((resolve, reject) => {
  if (typeof window === "undefined" || typeof window.Image !== "function") {
    reject(makeAttachmentError("file_read_failed"));
    return;
  }

  const image = new window.Image();
  image.onload = () => resolve(image);
  image.onerror = reject;
  image.decoding = "async";
  image.src = uri;
});

const getCanvasBlob = (canvas, mimeType, quality) => new Promise((resolve) => {
  canvas.toBlob((blob) => resolve(blob), mimeType, quality);
});

const paintImageForOutputFormat = (context, image, width, height, outputFormat) => {
  if (outputFormat?.mimeType === "image/jpeg") {
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
  } else {
    context.clearRect(0, 0, width, height);
  }

  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, width, height);
};

const encodePhotoInWorker = (worker, options) => new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error("image_processing_timeout")), 15000);
  worker.onerror = worker.onmessageerror = (event) => {
    event.preventDefault?.();
    clearTimeout(timeout);
    reject(new Error("image_worker_unavailable"));
  };
  worker.onmessage = ({ data }) => {
    clearTimeout(timeout);
    if (data?.blob) resolve(data);
    else reject(new Error("image_worker_unavailable"));
  };
  try {
    worker.postMessage(options);
  } catch (error) {
    clearTimeout(timeout);
    reject(error);
  }
});

const createWebCompressedImageCandidate = async ({ image, dimensions, outputFormat, quality, worker, file, preview }) => {
  const width = dimensions.width || image.naturalWidth || image.width;
  const height = dimensions.height || image.naturalHeight || image.height;
  if (!width || !height) return null;
  let blob;
  let imagePreview;
  if (worker) {
    const result = await encodePhotoInWorker(worker, { file, width, height, type: outputFormat.mimeType, quality, preview });
    blob = result.blob;
    if (result.thumbnail) {
      try {
        imagePreview = createWebAttachmentImagePreview(result.thumbnail);
      } finally {
        result.thumbnail.close();
      }
    }
  } else {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    paintImageForOutputFormat(context, image, width, height, outputFormat);
    if (preview) imagePreview = createWebAttachmentImagePreview(canvas);
    blob = await getCanvasBlob(canvas, outputFormat.mimeType, quality);
    canvas.width = canvas.height = 0;
  }
  if (!blob?.size) return null;
  const blobMimeType = String(blob.type || outputFormat.mimeType || "").toLowerCase();
  if (blob.type && blobMimeType !== outputFormat.mimeType) return null;

  return {
    blob,
    size: Number(blob.size) || 0,
    outputFormat,
    quality,
    width,
    height,
    imagePreview,
    resized: Boolean(dimensions.resized),
  };
};

const compressWebImageAttachment = async (attachment) => {
  if (typeof document === "undefined") return attachment;

  const sourceBlob = attachment.file || null;
  const temporarySourceUrl = sourceBlob ? getWebObjectUrl(sourceBlob) : "";
  const sourceUri = temporarySourceUrl || attachment.localUri || attachment.uri;
  if (!sourceUri) return attachment;

  let worker;
  try {
    const image = await loadWebImageElement(sourceUri);
    let imagePreview;
    const sourceWidth = image.naturalWidth || image.width;
    const sourceHeight = image.naturalHeight || image.height;
    const compressionPlans = getImageCompressionPlans(sourceWidth, sourceHeight);
    const preview = getPreviewResizeDimensions(sourceWidth, sourceHeight);
    if (sourceBlob && sourceWidth * sourceHeight > 1000000 && window.Worker && window.OffscreenCanvas && window.createImageBitmap) {
      try {
        worker = new window.Worker("/attachment-image-worker.js");
      } catch {
        // Some browsers disable workers even when the API is available.
      }
    }
    let uploadCandidate = null;
    const targetBytes = getImageCompressionTargetBytes(attachment);

    for (const outputFormat of IMAGE_UPLOAD_OUTPUT_FORMATS) {
      let formatBestCandidate = null;

      const qualitySteps = getImageUploadQualitySteps(outputFormat);
      for (let attempt = 0; attempt < qualitySteps.length; attempt += 1) {
        const dimensions = compressionPlans[Math.min(attempt, compressionPlans.length - 1)];
        const quality = qualitySteps[attempt];
        const options = { image, dimensions, outputFormat, quality, preview: imagePreview ? null : preview };
        let candidate;
        if (worker) {
          try {
            candidate = await createWebCompressedImageCandidate({ ...options, worker, file: sourceBlob });
          } catch {
            worker.terminate();
            worker = null;
          }
        }
        if (!worker) candidate = await createWebCompressedImageCandidate(options);
        if (!candidate && outputFormat.codec === "webp") break;
        if (!candidate) continue;
        imagePreview ||= candidate.imagePreview;

        if (isBetterImageUploadCandidate(candidate, formatBestCandidate)) {
          formatBestCandidate = candidate;
        }
        if (formatBestCandidate?.size <= targetBytes) break;
      }

      if (formatBestCandidate && shouldUseCompressedImage(attachment, formatBestCandidate.size)) {
        uploadCandidate = formatBestCandidate;
        break;
      }
    }

    if (!uploadCandidate) {
      return attachment;
    }

    const privateName = getPrivateImageAttachmentName(attachment, uploadCandidate.outputFormat);
    const file = uploadCandidate.blob;
    const objectUrl = getWebObjectUrl(file);
    const compressedAttachment = {
      ...attachment,
      name: privateName,
      mimeType: uploadCandidate.outputFormat.mimeType,
      size: uploadCandidate.size,
      file,
      localUri: objectUrl || attachment.localUri || attachment.uri || null,
      uri: objectUrl || attachment.uri || attachment.localUri || null,
      ...(imagePreview ? { imagePreview } : {}),
    };

    return withImageCompressionMetadata(compressedAttachment, {
      originalAttachment: attachment,
      outputFormat: uploadCandidate.outputFormat,
      quality: uploadCandidate.quality,
      width: uploadCandidate.width,
      height: uploadCandidate.height,
      resized: Boolean(uploadCandidate.resized),
    });
  } finally {
    worker?.terminate();
    revokeWebObjectUrl(temporarySourceUrl);
  }
};

const createWebVideoPreview = (uri) => new Promise((resolve) => {
  const video = document.createElement("video");
  const finish = (preview) => {
    clearTimeout(timeout);
    video.onloadeddata = video.onerror = null;
    video.removeAttribute("src");
    video.load();
    resolve(preview);
  };
  const timeout = setTimeout(() => finish(null), 3500);
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.onloadeddata = () => finish(createWebAttachmentImagePreview(video));
  video.onerror = () => finish(null);
  video.src = uri;
});

const prepareMediaPreview = async (attachment) => {
  const type = getAttachmentMimeType(attachment);
  const video = type.startsWith("video/");
  if ((!video && type !== "image/gif") || attachment.imagePreview?.uri) return attachment;

  let objectUrl;
  let frame;
  try {
    if (Platform.OS === "web" && attachment.file) objectUrl = getWebObjectUrl(attachment.file);
    const uri = objectUrl || attachment.localUri || attachment.uri;
    if (!uri || isRemoteUri(uri)) return attachment;
    let imagePreview;
    if (Platform.OS === "web") {
      imagePreview = video
        ? await createWebVideoPreview(uri)
        : createWebAttachmentImagePreview(await loadWebImageElement(uri));
    } else {
      if (video) {
        const thumbnails = require("expo-video-thumbnails");
        frame = await thumbnails.getThumbnailAsync(uri, { time: 0, quality: 0.6 });
      }
      imagePreview = await createNativeAttachmentImagePreview(frame?.uri || uri, frame || await getNativeImageSize(uri));
    }
    return imagePreview ? { ...attachment, imagePreview } : attachment;
  } catch {
    // An unsupported preview codec must not prevent saving the original.
    return attachment;
  } finally {
    if (objectUrl) revokeWebObjectUrl(objectUrl);
    if (frame?.uri && frame.uri !== attachment.localUri && frame.uri !== attachment.uri) {
      await deleteNativeCompressionCandidate(frame);
    }
  }
};

const prepareAttachmentForUpload = async (attachment, reuseOptimizedImage = false) => {
  if (!shouldAttemptImageCompression(attachment)) return prepareMediaPreview(attachment);
  const { compression } = attachment;
  if (reuseOptimizedImage && attachment.privacySanitized && compression?.metadataStripped
    && compression.compressedSize === attachment.size
    && IMAGE_UPLOAD_OUTPUT_FORMATS.some(({ codec, mimeType }) => (
      codec === compression.codec && mimeType === attachment.mimeType
    ))) return attachment;

  try {
    const preparedAttachment = Platform.OS === "web"
      ? await compressWebImageAttachment(attachment)
      : await compressNativeImageAttachment(attachment);
    if (!preparedAttachment?.privacySanitized) {
      throw makeAttachmentError("image_privacy_cleanup_failed", { name: attachment?.name });
    }
    return preparedAttachment;
  } catch (error) {
    if (error?.attachmentCode) throw error;
    throw makeAttachmentError("image_privacy_cleanup_failed", {
      name: attachment?.name,
      originalError: error,
    });
  }
};

const uploadBodyWithProgress = (storageRef, uploadBody, attachment, metadata, onProgress) => new Promise((resolve, reject) => {
  const task = uploadBytesResumable(storageRef, uploadBody, metadata);
  task.on(
    "state_changed",
    (snapshot) => {
      const total = snapshot.totalBytes || attachment.size || 1;
      onProgress?.(Math.min(1, snapshot.bytesTransferred / total));
    },
    reject,
    resolve
  );
});

const getBlobFromUri = (uri, attachment) => new Promise((resolve, reject) => {
  const xhr = new XMLHttpRequest();
  xhr.onload = () => {
    if (xhr.status && (xhr.status < 200 || xhr.status >= 300)) {
      reject(makeAttachmentError("file_read_failed", { name: attachment.name }));
    } else resolve(xhr.response);
  };
  xhr.onerror = () => reject(makeAttachmentError("file_read_failed", { name: attachment.name }));
  xhr.ontimeout = xhr.onerror;
  xhr.onabort = xhr.onerror;
  xhr.timeout = 30000;
  xhr.responseType = "blob";
  xhr.open("GET", uri, true);
  xhr.send(null);
});

const uploadWebAttachment = async (storageRef, attachment, metadata, onProgress, assertActive) => {
  let uploadBody = attachment.file;
  if (!uploadBody && attachment.localUri) {
    const response = await fetch(attachment.localUri);
    if (!response.ok) throw makeAttachmentError("file_read_failed", { name: attachment.name });
    uploadBody = await response.blob();
  }

  if (!hasValidAttachmentSize(uploadBody?.size, attachment.size)) {
    throw makeAttachmentError("file_read_failed", { name: attachment.name });
  }
  assertActive();
  await uploadBodyWithProgress(storageRef, uploadBody, attachment, metadata, onProgress);
  return uploadBody;
};

const uploadNativeAttachment = async (storageRef, attachment, metadata, onProgress, assertActive) => {
  const uri = attachment.localUri || attachment.uri;
  if (!uri) throw makeAttachmentError("file_read_failed", { name: attachment.name });

  let blob = null;
  try {
    blob = await getBlobFromUri(uri, attachment);
  } catch (error) {
    const base64 = await readNativeAttachmentBase64(uri, attachment);
    assertActive();
    await uploadString(storageRef, base64, "base64", metadata);
    onProgress?.(1);
    return;
  }
  try {
    if (blob?.size != null && !hasValidAttachmentSize(blob.size, attachment.size)) {
      throw makeAttachmentError("file_read_failed", { name: attachment.name });
    }
    assertActive();
    await uploadBodyWithProgress(storageRef, blob, attachment, metadata, onProgress);
  } finally {
    blob?.close?.();
  }
};

async function getAttachmentContentHash(attachment, downloaded) {
  // Keep the native byte buffer small alongside the decoded image and upload body.
  if (!Crypto.digest || !attachment.size || attachment.size > ATTACHMENT_HASH_LIMIT) return null;
  try {
    let bytes = downloaded instanceof ArrayBuffer ? new Uint8Array(downloaded) : downloaded;
    if (!bytes) {
      bytes = Platform.OS === "web"
        ? new Uint8Array(await (await getWebAttachmentSourceBlob(attachment)).arrayBuffer())
        : await new NativeFile(attachment.localUri || attachment.uri).bytes();
    }
    if (bytes.byteLength !== attachment.size) return null;
    const hash = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes);
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    // Hashing is optional, e.g. in a browser without a secure context.
    return null;
  }
}

const getDuplicateKey = (file) => [file.contentHash, file.size, file.mimeType].join(":");

export const uploadAttachmentDraft = async (attachment, {
  userId,
  onProgress,
  skipAuthRefresh = false,
  reuseOptimizedImage = false,
  duplicates,
} = {}) => {
  const [storedAttachment] = normalizeAttachmentList([attachment]);
  if (storedAttachment) return storedAttachment;

  if (!storageBucketName) throw makeAttachmentError("storage_not_configured");

  if (!networkAvailable) throw makeAttachmentError("network_failed");
  const uploadUserId = skipAuthRefresh ? userId : await getAttachmentUploadUserId(userId);
  if (!uploadUserId) throw makeAttachmentError("auth_required");
  const uploadSession = auth.currentUser;
  const assertActive = () => {
    if (auth.currentUser !== uploadSession) throw makeAttachmentError("auth_required");
  };

  const draft = {
    ...attachment,
    id: attachment.id || generateId(),
    name: sanitizeFileName(attachment.name || "attachment"),
    mimeType: inferAttachmentMimeType(attachment.name, attachment.mimeType),
    size: Number(attachment.size) || 0,
  };
  const normalized = await prepareAttachmentForUpload(draft, reuseOptimizedImage);
  const compression = normalizeAttachmentCompression(normalized.compression);
  let keepNormalizedTempUri = false;
  try {
    const validationError = validateAsset(normalized, normalized.source || "file", {
      allowCompressionCandidate: false,
    });
    if (validationError) throw validationError;

    const contentHash = await getAttachmentContentHash(normalized);
    assertActive();
    if (contentHash && duplicates) {
      const key = getDuplicateKey({ ...normalized, contentHash });
      const existing = duplicates.get(key);
      if (existing === null) {
        onProgress?.(1);
        return null;
      }
      // Claim these bytes before awaiting Storage. The whole batch rolls back on failure.
      duplicates.set(key, null);
      if (existing) {
        try {
          const stored = await getMetadata(ref(storage, existing.storagePath));
          assertActive();
          if (stored.size === normalized.size && stored.contentType === normalized.mimeType
            && stored.customMetadata?.contentHash === contentHash) {
            onProgress?.(1);
            return { ...existing, reused: true };
          }
        } catch (error) {
          if (error.code !== "storage/object-not-found") throw error;
        }
      }
    }

    // The unique path segment also isolates the cache until a replacement is committed.
    const revisionId = generateId();
    const storagePath = getStoragePath(uploadUserId, normalized, revisionId);
    const storageRef = ref(storage, storagePath);
    const imagePreview = normalizeAttachmentImagePreview(normalized.imagePreview);
    const metadata = {
      contentType: normalized.mimeType,
      cacheControl: "private, no-store",
      contentDisposition: getAttachmentContentDisposition(normalized.name),
      customMetadata: {
        planitAttachment: "true",
        ...(contentHash ? { contentHash } : {}),
        privacySanitized: normalized.privacySanitized ? "true" : "false",
        ...(imagePreview ? {
          imagePreview: "true",
          ...(imagePreview.uri && { previewUri: imagePreview.uri }),
          ...(imagePreview.colors ? { imagePreviewColors: imagePreview.colors.join(",") } : {}),
        } : {}),
        ...(compression ? {
          imageProcessed: "true",
          imageCodec: compression.codec,
          imageMetadataStripped: compression.metadataStripped ? "true" : "false",
        } : {}),
      },
    };

    await updateUploadGrant(uploadUserId, "reserve", storagePath, normalized.size);
    let sourceBlob;
    try {
      assertActive();
      if (Platform.OS === "web") {
        sourceBlob = await uploadWebAttachment(storageRef, normalized, metadata, onProgress, assertActive);
      } else {
        await uploadNativeAttachment(storageRef, normalized, metadata, onProgress, assertActive);
      }
    } finally {
      // An interrupted release expires server-side. Never fail an already completed transfer.
      updateUploadGrant(uploadUserId, "release", storagePath).catch(() => {});
    }

    assertActive();
    const uploadedAt = Date.now();
    const uploadedAttachment = {
      id: normalized.id,
      fileId: normalized.fileId || normalized.id,
      name: normalized.name,
      mimeType: normalized.mimeType,
      size: sourceBlob?.size || normalized.size,
      storagePath,
      cacheKey: revisionId,
      cloudRevision: uploadedAt,
      createdAt: Number(normalized.createdAt) || Date.now(),
      uploadedAt,
      privacySanitized: normalized.privacySanitized === true,
      ...(contentHash ? { contentHash } : {}),
      ...(imagePreview?.uri && { previewStored: true }),
      ...(compression ? { compression } : {}),
      ...(imagePreview ? { imagePreview } : {}),
    };

    const cachedAttachment = await cacheAttachmentFromLocalUri(
      uploadedAttachment, normalized.localUri || normalized.uri, { sourceBlob, assertActive },
    );
    assertActive();
    keepNormalizedTempUri = Boolean(
      normalized.localUri && cachedAttachment.localUri === normalized.localUri
    );
    return cachedAttachment;
  } finally {
    if (compression && normalized.localUri && normalized.localUri !== draft.localUri && !keepNormalizedTempUri) {
      if (Platform.OS === "web") {
        revokeWebObjectUrl(normalized.localUri);
      } else {
        await deleteNativeCompressionCandidate({ uri: normalized.localUri });
      }
    }
  }
};

export const storeAttachmentDrafts = async (attachments, {
  storageMode = "local",
  ...options
} = {}) => {
  const drafts = normalizeAttachmentDraftList(attachments);
  const stored = storageMode === "cloud" && networkAvailable
    ? await uploadAttachmentDrafts(drafts, options)
    : await storeLocalAttachmentDrafts(drafts, options);
  if (Platform.OS !== "web") {
    await cleanupNativePickerCopies(drafts.map(draft => nativePickerCopies.get(draft)), stored);
    for (const draft of drafts) nativePickerCopies.delete(draft);
  }
  return stored;
};

const storeLocalAttachmentDrafts = async (drafts, options) => {
  const stored = [];
  const created = [];
  try {
    for (const attachment of drafts) {
      const [existing] = normalizeAttachmentList([attachment]);
      if (existing) {
        stored.push(existing);
        continue;
      }
      options.onAttachmentStart?.(attachment);
      const prepared = await prepareAttachmentForUpload(attachment);
      let keepPreparedTempUri = false;
      try {
        const validationError = validateAsset(prepared, prepared.source || "file", { allowCompressionCandidate: false });
        if (validationError) throw validationError;

        const [file] = normalizeAttachmentLibrary([{
          ...prepared,
          storageMode: "local",
          cloudRevision: Date.now(),
        }]);
        const cached = await cacheAttachmentFromLocalUri(
          file,
          prepared.localUri || prepared.uri,
          { required: true, sourceBlob: prepared.file },
        );
        created.push(file);
        keepPreparedTempUri = Boolean(prepared.localUri && prepared.localUri === cached.localUri);
        stored.push({ ...file, localUri: cached.localUri });
        options.onAttachmentProgress?.(attachment, 1);
      } finally {
        if (prepared.localUri && prepared.localUri !== attachment.localUri && !keepPreparedTempUri && prepared.compression) {
          if (Platform.OS === "web") revokeWebObjectUrl(prepared.localUri);
          else await deleteNativeCompressionCandidate({ uri: prepared.localUri });
        }
      }
    }
    return stored;
  } catch (error) {
    await deleteLocalAttachmentCaches(created);
    throw error;
  }
};

export const uploadAttachmentDrafts = async (attachments, {
  userId,
  onAttachmentProgress,
  onAttachmentStart,
  fileLibrary,
} = {}) => {
  const uploaded = [];
  const uploadedDuringThisRun = [];

  try {
    const draftList = normalizeAttachmentDraftList(attachments);
    const hasNewAttachments = draftList.some((attachment) => normalizeAttachmentList([attachment]).length === 0);
    const uploadUserId = hasNewAttachments ? await getAttachmentUploadUserId(userId) : userId;

    const duplicates = new Map();
    for (const file of normalizeAttachmentLibrary(fileLibrary)) {
      if (file.contentHash && typeof file.storagePath === "string" && file.storagePath.startsWith(`users/${uploadUserId}/attachments/`)) {
        duplicates.set(getDuplicateKey(file), file);
      }
    }

    let nextIndex = 0;
    let uploadError = null;
    const uploadNext = async () => {
      while (!uploadError && nextIndex < draftList.length) {
        const index = nextIndex++;
        const attachment = draftList[index];
        try {
          const wasAlreadyStored = normalizeAttachmentList([attachment]).length > 0;
          onAttachmentStart?.(attachment);
          const nextAttachment = await uploadAttachmentDraft(attachment, {
            userId: uploadUserId,
            skipAuthRefresh: true,
            duplicates,
            onProgress: (progress) => onAttachmentProgress?.(attachment, progress),
          });
          uploaded[index] = nextAttachment;
          if (!wasAlreadyStored && nextAttachment && !nextAttachment.reused) uploadedDuringThisRun.push(nextAttachment);
        } catch (error) {
          uploadError ||= error;
        }
      }
    };
    // Avoid decoding two photos, GIFs or video frames at once. Finish every worker before rollback.
    const workers = draftList.some(file => /^(image|video)\//.test(getAttachmentMimeType(file))) ? 1 : 2;
    await Promise.all(Array.from({ length: Math.min(workers, draftList.length) }, uploadNext));
    if (uploadError) throw uploadError;
  } catch (error) {
    logAttachmentUploadError(error);
    await deleteStoredAttachments(uploadedDuringThisRun);
    throw error;
  }

  return getUniqueAttachments(uploaded);
};

export const deleteStoredAttachment = async (attachment) => {
  if (!attachment?.storagePath) {
    await deleteLocalAttachmentCache(attachment);
    return;
  }

  try {
    await deleteObject(ref(storage, attachment.storagePath));
  } catch (error) {
    if (error?.code !== "storage/object-not-found") throw error;
  }
  await deleteLocalAttachmentCache(attachment);
};

export const deleteCloudAttachmentObject = async (attachment) => {
  if (!attachment?.storagePath) return;

  try {
    await deleteObject(ref(storage, attachment.storagePath));
  } catch (error) {
    if (error?.code !== "storage/object-not-found") throw error;
  }
};

const getUniqueAttachments = (attachments) => {
  const uniqueAttachments = new Map();
  normalizeAttachmentDraftList(attachments).forEach((attachment) => {
    const key = attachment?.storagePath
      || attachment?.cacheKey
      || attachment?.localUri
      || attachment?.uri
      || attachment?.id
      || attachment?.name;
    if (key) uniqueAttachments.set(key, attachment);
  });
  return [...uniqueAttachments.values()];
};

export const deleteStoredAttachments = async (attachments) => {
  await Promise.allSettled(getUniqueAttachments(attachments).filter(file => !file.reused).map(deleteStoredAttachment));
};

export const deleteLocalAttachmentCaches = async (attachments, { schedules = [], fileLibrary = [] } = {}) => {
  let files = getUniqueAttachments(attachments);
  if (!files.length) return;
  if (schedules?.length || fileLibrary?.length) {
    const keys = new Set();
    const paths = new Set();
    const ids = new Set();
    const preserve = (reference) => {
      if (!reference || typeof reference !== "object") return;
      if (reference.cacheKey || reference.name || reference.storagePath) keys.add(getAttachmentCacheKey(reference));
      if (reference.storagePath) paths.add(reference.storagePath);
      if (reference.id) ids.add(reference.id);
      if (reference.fileId) ids.add(reference.fileId);
      if (reference.libraryId) ids.add(reference.libraryId);
    };
    fileLibrary?.forEach(preserve);
    for (const schedule of schedules || []) {
      for (const list of getScheduleAttachmentLists(schedule)) list.forEach(preserve);
    }
    // Several removed references can share one cache entry under different IDs.
    for (const file of normalizeAttachmentDraftList(attachments)) {
      if (paths.has(file.storagePath) || ids.has(file.id) || ids.has(file.fileId) || ids.has(file.libraryId)) {
        keys.add(getAttachmentCacheKey(file));
      }
    }
    files = files.filter(file => !keys.has(getAttachmentCacheKey(file)));
  }
  await Promise.allSettled(files.map(deleteLocalAttachmentCache));
};

const parseAttachmentUrl = (value) => {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (Platform.OS === "web" && url.protocol === "blob:" && url.origin === globalThis.location?.origin) return url;
    if (url.protocol === "https:" && url.hostname && !url.username && !url.password) return url;
  } catch (_) {}
  return null;
};

const triggerWebAttachmentDownload = async (url, attachment) => {
  if (typeof document === "undefined") {
    throw makeAttachmentError("download_failed", { name: attachment?.name });
  }

  const downloadUrl = parseAttachmentUrl(url);
  if (!downloadUrl) throw makeAttachmentError("download_failed", { name: attachment?.name });
  const fileName = normalizeAttachmentDisplayNameForMimeType(attachment?.name, attachment?.mimeType);

  if (downloadUrl.protocol === "blob:") {
    const anchor = document.createElement("a");
    anchor.href = downloadUrl.href;
    anchor.download = fileName;
    anchor.rel = "noopener noreferrer";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return;
  }

  downloadUrl.searchParams.set("planitDownload", Date.now());
  const iframe = document.createElement("iframe");
  iframe.src = downloadUrl.href;
  iframe.title = fileName;
  iframe.style.display = "none";
  iframe.setAttribute("aria-hidden", "true");
  iframe.setAttribute("sandbox", "allow-downloads");
  document.body.appendChild(iframe);
  setTimeout(() => {
    iframe.remove();
  }, 60000);
};

const shareNativeAttachment = async (attachment) => {
  const localUri = attachment?.localUri || attachment?.openUri || attachment?.uri;
  if (!localUri) throw makeAttachmentError("download_failed", { name: attachment?.name });

  try {
    await shareLocalFile({
      uri: localUri,
      name: sanitizeFileName(normalizeAttachmentDisplayNameForMimeType(attachment?.name, attachment?.mimeType), 84),
      mimeType: inferAttachmentMimeType(attachment?.name, attachment?.mimeType),
      uti: getAttachmentUTI(attachment),
    });
  } catch (error) {
    throw makeAttachmentError("open_failed", { name: attachment?.name, originalError: error });
  }

  return attachment;
};

export const getAttachmentShareLabel = (lang) => t("attachments.share", lang);

const getAttachmentUTI = (attachment) => ({
  "image/jpeg": "public.jpeg",
  "image/jpg": "public.jpeg",
  "image/png": "public.png",
  "image/gif": "com.compuserve.gif",
  "image/webp": "org.webmproject.webp",
  "video/quicktime": "com.apple.quicktime-movie",
  "video/mp4": "public.mpeg-4",
  "video/3gpp": "public.3gpp",
  "audio/mpeg": "public.mp3",
  "audio/mp4": "public.mpeg-4-audio",
  "audio/wav": "com.microsoft.waveform-audio",
  "image/heic": "public.heic",
  "image/heif": "public.heif",
  "text/csv": "public.comma-separated-values-text",
  "text/markdown": "public.plain-text",
  "application/zip": "public.zip-archive",
  "application/x-zip-compressed": "public.zip-archive",
  "application/vnd.ms-excel": "com.microsoft.excel.xls",
  "application/vnd.ms-powerpoint": "com.microsoft.powerpoint.ppt",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "org.openxmlformats.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "org.openxmlformats.presentationml.presentation",
  "application/pdf": "com.adobe.pdf",
  "application/msword": "com.microsoft.word.doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "org.openxmlformats.wordprocessingml.document",
  "text/plain": "public.plain-text",
}[getAttachmentMimeType(attachment)] || (isImageAttachment(attachment) ? "public.image" : "public.data"));

const canPreviewInBrowser = (attachment) => {
  const type = getAttachmentMimeType(attachment);
  if (type === "application/pdf") return globalThis.window?.navigator?.pdfViewerEnabled !== false;
  if (isImageAttachment(attachment) || type === "text/plain") return true;
  if (typeof document === "undefined" || !/^(audio|video)\//.test(type)) return false;
  return !!document.createElement(type.split("/")[0]).canPlayType?.(type);
};

export const requestSharedAttachments = async (uid, code, operation, signal) => {
  if (!scheduleFileSharing.enabled) throw makeAttachmentError("download_failed");
  return requestAttachmentContent(uid, { ...operation, code }, signal);
};

export const downloadSharedAttachment = async (uid, code, file, signal) => {
  const { key, mimeType, size } = file;
  if (!isAttachmentMimeTypeAllowed(file.name, mimeType) || !hasValidAttachmentSize(size)) {
    throw makeAttachmentError("file_type_unsupported");
  }
  const bytes = await requestSharedAttachments(uid, code, { action: "download", key }, signal);
  if (signal?.aborted || auth.currentUser?.uid !== uid || !hasValidAttachmentSize(bytes.byteLength, size)) {
    throw makeAttachmentError("download_failed");
  }
  const name = normalizeAttachmentDisplayNameForMimeType(file.name, mimeType);
  if (Platform.OS === "web") return downloadWebFile(bytes, name, "application/octet-stream");
  if (Platform.OS === "android") {
    if (!FileSystem.cacheDirectory) throw makeAttachmentError("download_failed");
    const localUri = FileSystem.cacheDirectory + "planit-download-" + generateId();
    try {
      await new NativeFile(localUri).write(new Uint8Array(bytes));
      if (signal?.aborted || auth.currentUser?.uid !== uid) throw makeAttachmentError("download_failed");
      return await saveAndroidAttachmentToDownloads({ name, mimeType, size, localUri });
    } finally {
      await FileSystem.deleteAsync(localUri, { idempotent: true });
    }
  }
  return shareLocalFile({ bytes, name, mimeType, uti: getAttachmentUTI(file) });
};

export const getAttachmentOpenHint = (attachment, lang) => t(
  isImageAttachment(attachment) ? "attachments.preview_image"
    : Platform.OS !== "web" ? "attachments.preview_native"
      : canPreviewInBrowser(attachment)
        ? "attachments.preview_browser" : "attachments.preview_download",
  lang,
);

export const shareAttachment = async (attachment) => {
  const preparedAttachment = await ensureLocalAttachment(attachment);
  if (Platform.OS === "web") {
    const cached = await getWebAttachmentCacheRecord(attachment).catch(() => null);
    assertAttachmentAccess(attachment);
    const blob = cached && isCacheEntryFresh(attachment, cached) && typeof globalThis.File === "function"
      ? webAttachmentBlob(cached) : null;
    const file = blob && new globalThis.File([blob],
      normalizeAttachmentDisplayNameForMimeType(attachment.name, attachment.mimeType), { type: blob.type });
    if (file && typeof navigator !== "undefined" && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
      } catch (error) {
        if (error?.name !== "AbortError") throw error;
      }
      return preparedAttachment;
    }
    await triggerWebAttachmentDownload(preparedAttachment.openUri, attachment);
    return preparedAttachment;
  }
  return shareNativeAttachment(preparedAttachment);
};

const isSafUri = (uri = "") => (
  String(uri || "").startsWith("content://com.android.externalstorage.documents")
);

const getCachedAndroidDownloadDirectoryUri = async () => {
  try {
    return await AsyncStorage.getItem(ANDROID_DOWNLOAD_DIRECTORY_URI_KEY);
  } catch (error) {
    return null;
  }
};

const getAndroidDownloadDirectoryUri = async ({ forcePrompt = false } = {}) => {
  const saf = FileSystem.StorageAccessFramework;
  if (!saf?.requestDirectoryPermissionsAsync || !saf?.createFileAsync) {
    throw makeAttachmentError("download_failed");
  }

  if (!forcePrompt) {
    const cachedUri = await getCachedAndroidDownloadDirectoryUri();
    if (cachedUri) return cachedUri;
  }

  let initialUri = null;
  try {
    initialUri = saf.getUriForDirectoryInRoot?.(ANDROID_DOWNLOAD_FOLDER_NAME) || null;
  } catch (error) {}

  const permissions = await saf.requestDirectoryPermissionsAsync(initialUri);
  if (!permissions?.granted || !permissions?.directoryUri) {
    throw makeAttachmentError("download_failed");
  }

  try {
    await AsyncStorage.setItem(ANDROID_DOWNLOAD_DIRECTORY_URI_KEY, permissions.directoryUri);
  } catch (error) {}

  return permissions.directoryUri;
};

const makeUniqueDownloadFileName = (fileName) => {
  const safeName = sanitizeFileName(fileName || "attachment");
  const extensionMatch = safeName.match(/(\.[a-z0-9]+)$/i);
  const extension = extensionMatch?.[1] || "";
  const baseName = extension
    ? safeName.slice(0, -extension.length).replace(/\.+$/, "")
    : safeName;

  return sanitizeFileName(`${baseName || "attachment"}-${Date.now()}${extension}`);
};

const getAndroidDownloadFileName = (attachment = {}) => (
  sanitizeFileName(normalizeAttachmentDisplayNameForMimeType(attachment.name, attachment.mimeType), 84)
);

const prepareAndroidDownloadAttachment = async (attachment) => {
  const sourceUri = (
    attachment?.localUri
    || attachment?.openUri
    || attachment?.uri
    || attachment?.downloadURL
    || attachment?.url
    || ""
  );

  if (!sourceUri) {
    throw makeAttachmentError("download_failed", { name: attachment?.name });
  }

  if (isRemoteUri(sourceUri)) {
    return ensureLocalAttachment({
      ...attachment,
      downloadURL: attachment?.downloadURL || attachment?.url || sourceUri,
      localUri: null,
      openUri: null,
      uri: null,
    }, { forceDownload: true });
  }

  if (String(sourceUri).startsWith("file://") || isSafUri(sourceUri)) {
    return {
      ...attachment,
      localUri: sourceUri,
      openUri: sourceUri,
    };
  }

  const cachedAttachment = await cacheAttachmentFromLocalUri(attachment, sourceUri);
  const cachedUri = cachedAttachment?.localUri || cachedAttachment?.openUri || "";
  if (cachedUri) {
    return {
      ...cachedAttachment,
      openUri: cachedUri,
    };
  }

  return {
    ...attachment,
    localUri: sourceUri,
    openUri: sourceUri,
  };
};

const writeAndroidDownloadInChunks = async (sourceUri, outputUri, attachment) => {
  let input;
  let output;
  try {
    try {
      input = new NativeFile(sourceUri).open(FileMode.ReadOnly);
      output = new NativeFile(outputUri).open(FileMode.WriteOnly);
    } catch {
      // Some document providers only support the legacy SAF writer.
      return false;
    }
    const size = input.size;
    if (!hasValidAttachmentSize(size, attachment.size)) {
      throw makeAttachmentError("file_read_failed", { name: attachment.name });
    }
    let remaining = size;
    while (remaining > 0) {
      const length = Math.min(remaining, ANDROID_DOWNLOAD_CHUNK_BYTES);
      const bytes = await input.readBytes(length);
      if (!bytes.byteLength || bytes.byteLength > length) {
        throw makeAttachmentError("file_read_failed", { name: attachment.name });
      }
      await output.writeBytes(bytes);
      remaining -= bytes.byteLength;
    }
    return true;
  } finally {
    try {
      output?.close();
    } finally {
      input?.close();
    }
  }
};

const writeAndroidDownloadContents = async (outputUri, attachment) => {
  const sourceUri = attachment.localUri || attachment.openUri;
  if (attachment.size > ANDROID_DOWNLOAD_CHUNK_BYTES && String(sourceUri).startsWith("file://")
    && await writeAndroidDownloadInChunks(sourceUri, outputUri, attachment)) return;

  try {
    const bytes = await new NativeFile(sourceUri).bytes();
    if (!hasValidAttachmentSize(bytes.byteLength, attachment.size)) {
      throw makeAttachmentError("file_read_failed", { name: attachment.name });
    }
    await new NativeFile(outputUri).write(bytes);
  } catch (error) {
    if (error?.attachmentCode) throw error;
    const encoded = await readNativeAttachmentBase64(sourceUri, attachment);
    await FileSystem.StorageAccessFramework.writeAsStringAsync(outputUri, encoded, { encoding: FileSystem.EncodingType.Base64 });
  }
};

const createAndroidDownloadFile = async (directoryUri, fileName, mimeType) => {
  const saf = FileSystem.StorageAccessFramework;

  try {
    return await saf.createFileAsync(directoryUri, fileName, mimeType);
  } catch (error) {
    return saf.createFileAsync(directoryUri, makeUniqueDownloadFileName(fileName), mimeType);
  }
};

const writeAndroidDownloadFile = async (directoryUri, attachment) => {
  const saf = FileSystem.StorageAccessFramework;
  const fileName = getAndroidDownloadFileName(attachment);
  const mimeType = inferAttachmentMimeType(fileName, attachment?.mimeType);
  let outputUri = "";

  try {
    outputUri = await createAndroidDownloadFile(directoryUri, fileName, mimeType);
    await writeAndroidDownloadContents(outputUri, attachment);

    return {
      ...attachment,
      downloadUri: outputUri,
      downloadedFileName: fileName,
    };
  } catch (error) {
    if (outputUri) {
      try {
        await saf.deleteAsync(outputUri, { idempotent: true });
      } catch (deleteError) {}
      throw makeAttachmentError("download_failed", { name: attachment.name, originalError: error });
    }
    throw error;
  }
};

const saveAndroidAttachmentToDownloads = async (attachment) => {
  const preparedAttachment = await prepareAndroidDownloadAttachment(attachment);
  const cachedDirectoryUri = await getCachedAndroidDownloadDirectoryUri();

  if (cachedDirectoryUri) {
    try {
      return await writeAndroidDownloadFile(cachedDirectoryUri, preparedAttachment);
    } catch (error) {
      if (error?.attachmentCode === "download_failed") throw error;
      try {
        await AsyncStorage.removeItem(ANDROID_DOWNLOAD_DIRECTORY_URI_KEY);
      } catch (storageError) {}
    }
  }

  try {
    const directoryUri = await getAndroidDownloadDirectoryUri({ forcePrompt: true });
    return await writeAndroidDownloadFile(directoryUri, preparedAttachment);
  } catch (error) {
    throw makeAttachmentError("download_failed", {
      name: attachment?.name,
      originalError: error,
    });
  }
};

const prepareWebPreview = (tab, attachment, lang) => {
  const doc = tab?.document;
  if (!doc?.body) return null;
  const name = normalizeAttachmentDisplayNameForMimeType(attachment.name, attachment.mimeType);
  doc.title = name;
  doc.documentElement.lang = lang;
  doc.documentElement.style.colorScheme = "light dark";
  const viewport = doc.createElement("meta");
  viewport.name = "viewport";
  viewport.content = "width=device-width, initial-scale=1";
  doc.head.append(viewport);
  Object.assign(doc.body.style, {
    margin: "0", minHeight: "100vh", display: "grid", placeContent: "center",
    justifyItems: "center", textAlign: "center", font: "1rem system-ui",
  });
  const label = doc.createElement("p");
  label.textContent = name;
  label.dir = "auto";
  label.style.maxWidth = "85vw";
  label.style.overflowWrap = "anywhere";
  const progress = doc.createElement("progress");
  progress.setAttribute("aria-label", name);
  doc.body.append(label, progress);
  // Some browsers advertise PDF viewing but hand off to a download, leaving the original tab open.
  return href => {
    const save = doc.createElement("a");
    save.href = href;
    save.download = name;
    save.rel = "noopener noreferrer";
    save.textContent = t("attachments.download", lang);
    save.style.padding = "0.8rem";
    progress.replaceWith(save);
  };
};

export const openAttachment = async (attachment, { download = false, lang = "en" } = {}) => {
  const url = attachment?.localUri || attachment?.uri || (attachment?.storagePath ? null : attachment?.downloadURL || attachment?.url);

  if (Platform.OS === "web" && typeof window !== "undefined") {
    const browserPreview = canPreviewInBrowser(attachment);
    const previewWindow = !download && browserPreview ? window.open("", "_blank") : null;
    if (previewWindow) previewWindow.opener = null;
    if (!download && browserPreview && !previewWindow) throw makeAttachmentError("preview_blocked");
    try {
      const showDownload = prepareWebPreview(previewWindow, attachment, lang);
      const prepared = await ensureLocalAttachment(attachment);
      const webUrl = parseAttachmentUrl(prepared.openUri || prepared.localUri || url);
      if (!webUrl) throw makeAttachmentError("open_failed", { name: attachment?.name });
      const isCachedObjectUrl = webUrl.protocol === "blob:"
        && Array.from(webAttachmentObjectUrls.values()).some(({ uri }) => uri === webUrl.href);
      if (previewWindow && isCachedObjectUrl) {
        showDownload?.(webUrl.href);
        previewWindow.location.replace(webUrl.href);
      } else {
        previewWindow?.close();
        await triggerWebAttachmentDownload(webUrl.href, attachment);
      }
      return prepared;
    } catch (error) {
      previewWindow?.close();
      throw error;
    }
  }

  const preparedAttachment = await ensureLocalAttachment(attachment);
  if (download) {
    if (Platform.OS === "android") {
      return saveAndroidAttachmentToDownloads(preparedAttachment);
    }
    return shareNativeAttachment(preparedAttachment);
  }

  let openUri = preparedAttachment.openUri || preparedAttachment.localUri || url;
  if (Platform.OS === "ios") {
    const preview = require("expo").requireOptionalNativeModule("PlanItFilePreview");
    if (preview?.open && openUri?.startsWith("file://")) {
      const name = normalizeAttachmentDisplayNameForMimeType(attachment.name, attachment.mimeType);
      const presented = await preview.open(openUri, name).catch(() => false);
      if (presented) return preparedAttachment;
    }
    return shareNativeAttachment(preparedAttachment);
  }
  if (Platform.OS === "android") {
    try {
      if (String(openUri).startsWith("file://")) openUri = await FileSystem.getContentUriAsync(openUri);
      const IntentLauncher = require("expo-intent-launcher");
      await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
        data: openUri,
        type: getAttachmentMimeType(attachment),
        flags: 1,
      });
      return preparedAttachment;
    } catch (error) {
      throw makeAttachmentError("viewer_unavailable", { name: attachment?.name, originalError: error });
    }
  }

  const supported = await Linking.canOpenURL(openUri);
  if (!supported) throw makeAttachmentError("open_failed", { name: attachment?.name });
  await Linking.openURL(openUri);
  return preparedAttachment;
};
