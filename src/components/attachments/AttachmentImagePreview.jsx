import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Image as ExpoImage } from "expo-image";
import {
  FlatList,
  Image,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import Animated, {
  Easing,
  runOnJS,
  runOnUI,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getSafeBottomPadding } from "../../config/layoutMetrics";
import {
  CaretLeft,
  CaretRight,
  CornersIn,
  DownloadSimple,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  ShareNetwork,
  WarningCircle,
  X,
} from "phosphor-react-native";

import {
  getAttachmentCacheState,
  ensureLocalAttachment,
  formatAttachmentError,
  getAttachmentShareLabel,
  isImageAttachment,
  openAttachment,
  shareAttachment,
} from "../../services/attachmentService";
import MorphingLoader from "../ui/MorphingLoader";
import GradientBackground from "../ui/GradientBackground";
import AndroidPagerView from "./AndroidPagerView";
import StagedAttachmentImage, { AttachmentImageLoadingOverlay } from "./StagedAttachmentImage";
import { t } from "../../utils/i18n";
import { triggerHaptic } from "../../utils/haptics";

const GALLERY_SPRING = {
  damping: 22,
  stiffness: 230,
  mass: 0.72,
};

const ZOOM_SPRING = {
  damping: 24,
  stiffness: 245,
  mass: 0.68,
};

const MAX_ZOOM = 5;
const DOUBLE_TAP_ZOOM = 2.35;
const ZOOMED_EPSILON = 0.015;
const WIDE_LAYOUT_WIDTH = 768;
const EDGE_SWIPE_COMMIT_RATIO = 0.22;
const EDGE_SWIPE_VELOCITY = 640;
const IS_IOS = Platform.OS === "ios";
const IS_ANDROID = Platform.OS === "android";
const USE_ANDROID_NATIVE_PAGER = IS_ANDROID;
const ANDROID_PAGER_RENDER_DISTANCE = 1;
const ANDROID_DISMISS_ACTIVATION_Y = 18;
const ANDROID_DISMISS_FAIL_OFFSET_X = 14;
const ANDROID_PAGER_SETTLE_DELAY_MS = 80;
const ANDROID_PAGER_FORCE_SETTLE_DELAY_MS = 720;
const ANDROID_PREVIEW_CACHE_DELAY_MS = 240;
const DISMISS_COMMIT_DISTANCE = IS_ANDROID ? 38 : 112;
const DISMISS_FLING_DISTANCE = IS_ANDROID ? 12 : 28;
const DISMISS_FLING_VELOCITY = IS_ANDROID ? 520 : 900;
const DISMISS_COMMIT_VERTICAL_RATIO = IS_ANDROID ? 0.48 : 0.85;
const DISMISS_FLING_VERTICAL_RATIO = IS_ANDROID ? 0.38 : 0.65;
const DISMISS_CANCEL_COMMIT_DISTANCE = IS_ANDROID ? 30 : 112;
const GALLERY_SNAP_EPSILON = 1.5;
const GALLERY_SETTLE_DELAY_MS = 90;
const GALLERY_CLOSE_DURATION_MS = 200;
const DISMISS_GRADIENT_COLORS = [
  "rgba(0,0,0,0)",
  "rgba(0,0,0,0.25)",
  "rgba(0,0,0,0.82)",
  "rgba(0,0,0,0.98)",
];
const DISMISS_GRADIENT_LOCATIONS = [0.35, 0.65, 0.86, 1];
const loadedZoomImageKeys = new Set();

const getAttachmentIdentity = (attachment = {}) => (
  attachment.id
  || attachment.storagePath
  || attachment.downloadURL
  || attachment.url
  || attachment.localUri
  || attachment.uri
  || attachment.name
);

const getAttachmentPreviewUri = (attachment = {}) => (
  attachment.localUri
  || attachment.openUri
  || attachment.uri
  || (!attachment.storagePath && (attachment.downloadURL || attachment.url))
  || ""
);

const getAttachmentRenderRevision = (attachment = {}) => (
  attachment.cacheRevision
  || attachment.cloudRevision
  || attachment.uploadedAt
  || attachment.updatedAt
  || attachment.createdAt
  || attachment.size
  || ""
);

const getAttachmentLoadKey = (attachment = {}, uri = "", fallbackKey = "") => {
  const identity = getAttachmentIdentity(attachment) || fallbackKey || uri;
  if (!identity) return uri || "";

  const revision = getAttachmentRenderRevision(attachment);
  return revision ? `${identity}:${revision}` : identity;
};

const dedupeImageAttachments = (attachments, activeAttachment) => {
  const byKey = new Map();

  const add = (attachment) => {
    if (!attachment || !isImageAttachment(attachment)) return;
    const key = getAttachmentIdentity(attachment);
    if (!key || byKey.has(key)) return;
    byKey.set(key, attachment);
  };

  (Array.isArray(attachments) ? attachments : []).forEach(add);
  add(activeAttachment);

  return Array.from(byKey.values());
};

const clampIndex = (index, count) => (
  Math.max(0, Math.min(count - 1, index))
);

const getContainedImageSize = (imageSize, boxWidth, boxHeight) => {
  const safeWidth = Math.max(boxWidth, 1);
  const safeHeight = Math.max(boxHeight, 1);
  const imageWidth = imageSize?.width || 0;
  const imageHeight = imageSize?.height || 0;

  if (!imageWidth || !imageHeight) {
    return { width: safeWidth, height: safeHeight };
  }

  const boxRatio = safeWidth / safeHeight;
  const imageRatio = imageWidth / imageHeight;

  if (imageRatio > boxRatio) {
    return {
      width: safeWidth,
      height: safeWidth / imageRatio,
    };
  }

  return {
    width: safeHeight * imageRatio,
    height: safeHeight,
  };
};

const getKnownAttachmentImageSize = (attachment = {}) => {
  const compressionWidth = Number(attachment?.compression?.width) || 0;
  const compressionHeight = Number(attachment?.compression?.height) || 0;
  if (compressionWidth > 0 && compressionHeight > 0) {
    return { width: compressionWidth, height: compressionHeight };
  }

  const previewWidth = Number(attachment?.imagePreview?.width) || 0;
  const previewHeight = Number(attachment?.imagePreview?.height) || 0;
  if (previewWidth > 0 && previewHeight > 0) {
    return { width: previewWidth, height: previewHeight };
  }

  return null;
};

const ZoomableImagePage = React.memo(function ZoomableImagePage({
  attachment,
  uri,
  previousUri,
  nextUri,
  index,
  pageWidth,
  pageHeight,
  active,
  zoomActive,
  resetToken,
  zoomCommand,
  onZoomChange,
  onImageError,
  onZoomEdgeSwipe = () => {},
  showEdgePreviews = true,
  dismissGesture = null,
}) {
  const useExpoImage = IS_IOS || (IS_ANDROID && attachment?.mimeType === "image/gif");
  const knownImageSize = useMemo(() => getKnownAttachmentImageSize(attachment), [attachment]);
  const [imageSize, setImageSize] = useState(knownImageSize);
  const loadedImageKeyRef = useRef("");
  const [loadedImageKey, setLoadedImageKey] = useState("");
  const [failedImageSignature, setFailedImageSignature] = useState("");
  const handledCommandTokenRef = useRef(null);
  const imageKey = useMemo(
    () => getAttachmentIdentity(attachment) || uri || `image-${index}`,
    [attachment, index, uri]
  );
  const imageLoadKey = useMemo(
    () => getAttachmentLoadKey(attachment, uri, imageKey),
    [attachment, imageKey, uri]
  );
  const imageSignature = `${imageKey}:${uri || ""}`;
  const imageLoaded = !!uri && (
    (!!imageLoadKey && loadedZoomImageKeys.has(imageLoadKey))
    || loadedImageKey === imageLoadKey
  );
  const imageFailed = failedImageSignature === imageSignature;

  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedTranslateX = useSharedValue(0);
  const savedTranslateY = useSharedValue(0);
  const pinchStartFocalX = useSharedValue(0);
  const pinchStartFocalY = useSharedValue(0);
  const fitWidth = useSharedValue(Math.max(pageWidth, 1));
  const fitHeight = useSharedValue(Math.max(pageHeight, 1));
  const imageOpacity = useSharedValue(1);
  const edgeDragX = useSharedValue(0);
  const edgeDirection = useSharedValue(0);
  const panStartedAtMinX = useSharedValue(false);
  const panStartedAtMaxX = useSharedValue(false);

  const notifyZoomChange = useCallback((nextZoomed) => {
    onZoomChange?.(index, nextZoomed);
  }, [index, onZoomChange]);

  const resetZoom = useCallback((animated = true) => {
    if (animated) {
      scale.value = withSpring(1, ZOOM_SPRING);
      translateX.value = withSpring(0, ZOOM_SPRING);
      translateY.value = withSpring(0, ZOOM_SPRING);
      edgeDragX.value = withSpring(0, ZOOM_SPRING);
    } else {
      scale.value = 1;
      translateX.value = 0;
      translateY.value = 0;
      edgeDragX.value = 0;
    }

    edgeDirection.value = 0;
    savedScale.value = 1;
    savedTranslateX.value = 0;
    savedTranslateY.value = 0;
    notifyZoomChange(false);
  }, [
    notifyZoomChange,
    edgeDirection,
    edgeDragX,
    savedScale,
    savedTranslateX,
    savedTranslateY,
    scale,
    translateX,
    translateY,
  ]);

  const animateToScale = useCallback((targetScale) => {
    const nextScale = Math.max(1, Math.min(MAX_ZOOM, targetScale));
    if (nextScale <= 1 + ZOOMED_EPSILON) {
      resetZoom(true);
      return;
    }

    const currentScale = Math.max(scale.value || 1, 1);
    const scaleDelta = nextScale / currentScale;
    const maxX = Math.max(0, (fitWidth.value * nextScale - pageWidth) / 2);
    const maxY = Math.max(0, (fitHeight.value * nextScale - pageHeight) / 2);
    const nextX = Math.max(-maxX, Math.min(maxX, translateX.value * scaleDelta));
    const nextY = Math.max(-maxY, Math.min(maxY, translateY.value * scaleDelta));

    scale.value = withSpring(nextScale, ZOOM_SPRING);
    translateX.value = withSpring(nextX, ZOOM_SPRING);
    translateY.value = withSpring(nextY, ZOOM_SPRING);
    savedScale.value = nextScale;
    savedTranslateX.value = nextX;
    savedTranslateY.value = nextY;
    notifyZoomChange(true);
  }, [
    fitHeight,
    fitWidth,
    notifyZoomChange,
    pageHeight,
    pageWidth,
    resetZoom,
    savedScale,
    savedTranslateX,
    savedTranslateY,
    scale,
    translateX,
    translateY,
  ]);

  useEffect(() => {
    setImageSize(knownImageSize);
    setFailedImageSignature((currentSignature) => (
      currentSignature.startsWith(`${imageKey}:`) && currentSignature !== imageSignature
        ? ""
        : currentSignature
    ));
    if (
      loadedImageKeyRef.current !== imageLoadKey
      && !loadedZoomImageKeys.has(imageLoadKey)
    ) {
      setLoadedImageKey("");
    }
    if (!uri || Platform.OS === "android") return undefined;

    let mounted = true;
    Image.getSize(
      uri,
      (naturalWidth, naturalHeight) => {
        if (!mounted) return;
        setImageSize({ width: naturalWidth, height: naturalHeight });
      },
      () => {}
    );

    return () => {
      mounted = false;
    };
  }, [imageKey, imageLoadKey, imageSignature, knownImageSize, uri]);

  useEffect(() => {
    const fittedSize = getContainedImageSize(imageSize, pageWidth, pageHeight);
    fitWidth.value = fittedSize.width;
    fitHeight.value = fittedSize.height;
  }, [fitHeight, fitWidth, imageSize, pageHeight, pageWidth]);

  useEffect(() => {
    resetZoom(false);
  }, [pageHeight, pageWidth, resetToken, resetZoom]);

  useEffect(() => {
    imageOpacity.value = 1;
  }, [imageOpacity, uri]);

  useEffect(() => {
    if (!active) {
      resetZoom(false);
    }
  }, [active, resetZoom]);

  useEffect(() => {
    if (!active || !zoomCommand?.token || handledCommandTokenRef.current === zoomCommand.token) return;

    handledCommandTokenRef.current = zoomCommand.token;
    if (zoomCommand.type === "reset") {
      resetZoom(true);
    } else if (zoomCommand.type === "in") {
      animateToScale((scale.value || 1) * 1.38);
    } else if (zoomCommand.type === "out") {
      animateToScale((scale.value || 1) / 1.38);
    }
  }, [active, animateToScale, resetZoom, scale, zoomCommand]);

  const pinchGesture = useMemo(() => Gesture.Pinch()
    .enabled(active && !!uri)
    .onBegin(() => {
      runOnJS(notifyZoomChange)(true);
    })
    .onStart((event) => {
      savedScale.value = scale.value;
      savedTranslateX.value = translateX.value;
      savedTranslateY.value = translateY.value;
      pinchStartFocalX.value = (event.focalX || pageWidth / 2) - pageWidth / 2;
      pinchStartFocalY.value = (event.focalY || pageHeight / 2) - pageHeight / 2;
    })
    .onUpdate((event) => {
      const baseScale = Math.max(savedScale.value, 1);
      const nextScale = Math.max(1, Math.min(MAX_ZOOM, baseScale * event.scale));
      const scaleDelta = nextScale / baseScale;
      const focalX = (event.focalX || pageWidth / 2) - pageWidth / 2;
      const focalY = (event.focalY || pageHeight / 2) - pageHeight / 2;
      const maxX = Math.max(0, (fitWidth.value * nextScale - pageWidth) / 2);
      const maxY = Math.max(0, (fitHeight.value * nextScale - pageHeight) / 2);
      const nextX = (
        savedTranslateX.value * scaleDelta
        + (focalX - pinchStartFocalX.value)
        + pinchStartFocalX.value * (1 - scaleDelta)
      );
      const nextY = (
        savedTranslateY.value * scaleDelta
        + (focalY - pinchStartFocalY.value)
        + pinchStartFocalY.value * (1 - scaleDelta)
      );

      scale.value = nextScale;
      translateX.value = Math.max(-maxX, Math.min(maxX, nextX));
      translateY.value = Math.max(-maxY, Math.min(maxY, nextY));
    })
    .onEnd((event) => {
      if (scale.value <= 1 + ZOOMED_EPSILON) {
        scale.value = withSpring(1, ZOOM_SPRING);
        translateX.value = withSpring(0, ZOOM_SPRING);
        translateY.value = withSpring(0, ZOOM_SPRING);
        savedScale.value = 1;
        savedTranslateX.value = 0;
        savedTranslateY.value = 0;
        runOnJS(notifyZoomChange)(false);
        return;
      }

      const maxX = Math.max(0, (fitWidth.value * scale.value - pageWidth) / 2);
      const maxY = Math.max(0, (fitHeight.value * scale.value - pageHeight) / 2);
      const nextX = Math.max(-maxX, Math.min(maxX, translateX.value));
      const nextY = Math.max(-maxY, Math.min(maxY, translateY.value));

      translateX.value = withSpring(nextX, ZOOM_SPRING);
      translateY.value = withSpring(nextY, ZOOM_SPRING);
      savedScale.value = scale.value;
      savedTranslateX.value = nextX;
      savedTranslateY.value = nextY;
      runOnJS(notifyZoomChange)(true);
    })
    .onFinalize((_, success) => {
      if (success) return;
      if (scale.value <= 1 + ZOOMED_EPSILON) {
        savedScale.value = 1;
        savedTranslateX.value = 0;
        savedTranslateY.value = 0;
        runOnJS(notifyZoomChange)(false);
      }
    }), [
    active,
    fitHeight,
    fitWidth,
    notifyZoomChange,
    pageHeight,
    pageWidth,
    pinchStartFocalX,
    pinchStartFocalY,
    savedScale,
    savedTranslateX,
    savedTranslateY,
    scale,
    translateX,
    translateY,
    uri,
  ]);

  const panGesture = useMemo(() => Gesture.Pan()
    .enabled(active && zoomActive && !!uri)
    .minDistance(1)
    .averageTouches(true)
    .onStart(() => {
      const maxX = Math.max(0, (fitWidth.value * scale.value - pageWidth) / 2);

      savedTranslateX.value = translateX.value;
      savedTranslateY.value = translateY.value;
      panStartedAtMinX.value = maxX > 2 && translateX.value <= -maxX + 3;
      panStartedAtMaxX.value = maxX > 2 && translateX.value >= maxX - 3;
      edgeDragX.value = 0;
      edgeDirection.value = 0;
    })
    .onUpdate((event) => {
      const maxX = Math.max(0, (fitWidth.value * scale.value - pageWidth) / 2);
      const maxY = Math.max(0, (fitHeight.value * scale.value - pageHeight) / 2);
      const rawX = savedTranslateX.value + event.translationX;
      const nextY = savedTranslateY.value + event.translationY;
      const hasPrevious = !!previousUri;
      const hasNext = !!nextUri;
      const previousOverflow = Math.max(0, rawX - maxX);
      const nextOverflow = Math.max(0, -maxX - rawX);

      if (previousOverflow > 0 && hasPrevious && panStartedAtMaxX.value) {
        edgeDirection.value = -1;
        edgeDragX.value = Math.min(previousOverflow, pageWidth);
        translateX.value = maxX;
        translateY.value = Math.max(-maxY, Math.min(maxY, nextY * 0.72));
        return;
      }

      if (nextOverflow > 0 && hasNext && panStartedAtMinX.value) {
        edgeDirection.value = 1;
        edgeDragX.value = -Math.min(nextOverflow, pageWidth);
        translateX.value = -maxX;
        translateY.value = Math.max(-maxY, Math.min(maxY, nextY * 0.72));
        return;
      }

      edgeDirection.value = 0;
      edgeDragX.value = 0;

      translateX.value = Math.max(-maxX, Math.min(maxX, rawX));
      translateY.value = Math.max(-maxY, Math.min(maxY, nextY));
    })
    .onEnd((event) => {
      const maxX = Math.max(0, (fitWidth.value * scale.value - pageWidth) / 2);
      const maxY = Math.max(0, (fitHeight.value * scale.value - pageHeight) / 2);
      const nextX = Math.max(-maxX, Math.min(maxX, translateX.value));
      const nextY = Math.max(-maxY, Math.min(maxY, translateY.value));
      const direction = edgeDirection.value;
      const edgeDistance = Math.abs(edgeDragX.value);
      const wantsPrevious = direction === -1 && event.velocityX > EDGE_SWIPE_VELOCITY;
      const wantsNext = direction === 1 && event.velocityX < -EDGE_SWIPE_VELOCITY;
      const shouldCommit = direction !== 0 && (
        edgeDistance > pageWidth * EDGE_SWIPE_COMMIT_RATIO
        || wantsPrevious
        || wantsNext
      );

      if (shouldCommit) {
        const targetX = direction === -1 ? pageWidth : -pageWidth;

        scale.value = withTiming(1, { duration: 170, easing: Easing.out(Easing.cubic) });
        translateX.value = withTiming(0, { duration: 170, easing: Easing.out(Easing.cubic) });
        translateY.value = withTiming(0, {
          duration: 170,
          easing: Easing.out(Easing.cubic),
        });
        edgeDragX.value = withTiming(targetX, {
          duration: 170,
          easing: Easing.out(Easing.cubic),
        }, (finished) => {
          if (finished) runOnJS(onZoomEdgeSwipe)(direction);
        });
        savedScale.value = 1;
        savedTranslateX.value = 0;
        savedTranslateY.value = 0;
        runOnJS(notifyZoomChange)(false);
        return;
      }

      edgeDragX.value = withSpring(0, ZOOM_SPRING);
      edgeDirection.value = 0;
      translateX.value = withSpring(nextX, ZOOM_SPRING);
      translateY.value = withSpring(nextY, ZOOM_SPRING);
      savedTranslateX.value = nextX;
      savedTranslateY.value = nextY;
    }), [
    active,
    fitHeight,
    fitWidth,
    pageHeight,
    pageWidth,
    edgeDirection,
    edgeDragX,
    nextUri,
    panStartedAtMaxX,
    panStartedAtMinX,
    previousUri,
    savedTranslateX,
    savedTranslateY,
    savedScale,
    scale,
    translateX,
    translateY,
    notifyZoomChange,
    onZoomEdgeSwipe,
    uri,
    zoomActive,
  ]);

  const doubleTapGesture = useMemo(() => Gesture.Tap()
    .enabled(active && !!uri)
    .numberOfTaps(2)
    .maxDuration(260)
    .onEnd((event, success) => {
      if (!success) return;

      if (scale.value > 1 + ZOOMED_EPSILON) {
        scale.value = withSpring(1, ZOOM_SPRING);
        translateX.value = withSpring(0, ZOOM_SPRING);
        translateY.value = withSpring(0, ZOOM_SPRING);
        savedScale.value = 1;
        savedTranslateX.value = 0;
        savedTranslateY.value = 0;
        runOnJS(notifyZoomChange)(false);
        return;
      }

      const nextScale = DOUBLE_TAP_ZOOM;
      const tapX = (event.x || pageWidth / 2) - pageWidth / 2;
      const tapY = (event.y || pageHeight / 2) - pageHeight / 2;
      const maxX = Math.max(0, (fitWidth.value * nextScale - pageWidth) / 2);
      const maxY = Math.max(0, (fitHeight.value * nextScale - pageHeight) / 2);
      const nextX = Math.max(-maxX, Math.min(maxX, tapX * (1 - nextScale)));
      const nextY = Math.max(-maxY, Math.min(maxY, tapY * (1 - nextScale)));

      scale.value = withSpring(nextScale, ZOOM_SPRING);
      translateX.value = withSpring(nextX, ZOOM_SPRING);
      translateY.value = withSpring(nextY, ZOOM_SPRING);
      savedScale.value = nextScale;
      savedTranslateX.value = nextX;
      savedTranslateY.value = nextY;
      runOnJS(notifyZoomChange)(true);
    }), [
    active,
    fitHeight,
    fitWidth,
    notifyZoomChange,
    pageHeight,
    pageWidth,
    savedScale,
    savedTranslateX,
    savedTranslateY,
    scale,
    translateX,
    translateY,
    uri,
  ]);

  const imageGesture = useMemo(
    () => (
      dismissGesture
        ? Gesture.Simultaneous(dismissGesture, pinchGesture, panGesture, doubleTapGesture)
        : Gesture.Simultaneous(pinchGesture, panGesture, doubleTapGesture)
    ),
    [dismissGesture, doubleTapGesture, panGesture, pinchGesture]
  );

  const imageAnimatedStyle = useAnimatedStyle(() => {
    const edgeProgress = Math.min(1, Math.abs(edgeDragX.value) / Math.max(pageWidth * 0.72, 1));
    const easedEdgeProgress = 1 - Math.pow(1 - edgeProgress, 2);
    const visualScale = scale.value - (scale.value - 1) * easedEdgeProgress;

    return {
      opacity: imageOpacity.value,
      transform: [
        { translateX: translateX.value * (1 - easedEdgeProgress) + edgeDragX.value },
        { translateY: translateY.value * (1 - easedEdgeProgress) },
        { scale: visualScale },
      ],
    };
  });

  const previousPreviewAnimatedStyle = useAnimatedStyle(() => {
    const progress = Math.min(1, Math.abs(edgeDragX.value) / Math.max(pageWidth * 0.72, 1));
    const activePreview = edgeDirection.value === -1;

    return {
      opacity: activePreview ? Math.min(1, progress * 1.35) : 0,
      transform: [
        { translateX: -pageWidth + Math.max(edgeDragX.value, 0) },
      ],
    };
  });

  const nextPreviewAnimatedStyle = useAnimatedStyle(() => {
    const progress = Math.min(1, Math.abs(edgeDragX.value) / Math.max(pageWidth * 0.72, 1));
    const activePreview = edgeDirection.value === 1;

    return {
      opacity: activePreview ? Math.min(1, progress * 1.35) : 0,
      transform: [
        { translateX: pageWidth + Math.min(edgeDragX.value, 0) },
      ],
    };
  });

  const cursorStyle = Platform.OS === "web" && uri
    ? { cursor: zoomActive ? "grab" : "zoom-in" }
    : null;
  const handleImageLoad = (event) => {
    loadedZoomImageKeys.add(imageLoadKey);
    if (loadedZoomImageKeys.size > 512) {
      loadedZoomImageKeys.delete(loadedZoomImageKeys.values().next().value);
    }
    loadedImageKeyRef.current = imageLoadKey;
    setLoadedImageKey(imageLoadKey);
    setFailedImageSignature("");
    const source = event?.source || event?.nativeEvent?.source;
    if (source?.width && source?.height) {
      setImageSize({ width: source.width, height: source.height });
    }
  };
  const handleImageError = () => {
    loadedZoomImageKeys.delete(imageLoadKey);
    loadedImageKeyRef.current = "";
    setLoadedImageKey("");
    setFailedImageSignature(imageSignature);
    onImageError?.(attachment);
  };

  return (
    <GestureDetector gesture={imageGesture}>
      <Animated.View
        style={[
          styles.zoomViewport,
          {
            width: pageWidth,
            height: pageHeight,
          },
          cursorStyle,
        ]}
      >
        {showEdgePreviews && active && !!previousUri && (
          <Animated.Image
            pointerEvents="none"
            source={{ uri: previousUri }}
            resizeMode="contain"
            fadeDuration={0}
            style={[styles.edgePreviewImage, previousPreviewAnimatedStyle]}
          />
        )}
        {showEdgePreviews && active && !!nextUri && (
          <Animated.Image
            pointerEvents="none"
            source={{ uri: nextUri }}
            resizeMode="contain"
            fadeDuration={0}
            style={[styles.edgePreviewImage, nextPreviewAnimatedStyle]}
          />
        )}

        {!!uri && !imageFailed && useExpoImage && (
          <Animated.View
            collapsable={false}
            style={[
              {
                width: pageWidth,
                height: pageHeight,
              },
              imageAnimatedStyle,
            ]}
          >
            <ExpoImage
              source={{ uri }}
              contentFit="contain"
              cachePolicy="memory"
              recyclingKey={imageLoadKey}
              transition={0}
              useAppleWebpCodec={false}
              onLoad={handleImageLoad}
              onError={handleImageError}
              style={styles.image}
            />
          </Animated.View>
        )}

        {!!uri && !imageFailed && !useExpoImage && (
          <Animated.Image
            source={{ uri }}
            resizeMode="contain"
            resizeMethod={Platform.OS === "android" ? "resize" : undefined}
            progressiveRenderingEnabled={Platform.OS === "android"}
            fadeDuration={0}
            onLoad={handleImageLoad}
            onError={handleImageError}
            style={[styles.image, imageAnimatedStyle]}
          />
        )}

        <AttachmentImageLoadingOverlay
          active={!uri || !imageLoaded}
          scanning={Platform.OS !== "android" && (!uri || !imageLoaded) && !imageFailed}
          attachment={attachment}
          baseColor="rgba(255,255,255,0.1)"
          delayMs={uri ? 140 : 0}
          resizeMode="contain"
          style={styles.zoomLoadingOverlay}
        />
      </Animated.View>
    </GestureDetector>
  );
});

export default function AttachmentImagePreview({
  visible,
  attachment,
  attachments,
  onClose,
  onCacheStateChange,
  themeColors,
  lang,
}) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const imageAttachments = useMemo(
    () => dedupeImageAttachments(attachments, attachment),
    [attachment, attachments]
  );
  const requestedIndex = useMemo(() => {
    if (!attachment) return 0;
    const requestedKey = getAttachmentIdentity(attachment);
    const nextIndex = imageAttachments.findIndex((item) => getAttachmentIdentity(item) === requestedKey);
    return nextIndex >= 0 ? nextIndex : 0;
  }, [attachment, imageAttachments]);

  const galleryListRef = useRef(null);
  const galleryPagerRef = useRef(null);
  const thumbnailListRef = useRef(null);
  const closingRef = useRef(false);
  const galleryMomentumActiveRef = useRef(false);
  const gallerySettleTimeoutRef = useRef(null);
  const androidPagerSettleTimeoutRef = useRef(null);
  const androidPagerStateRef = useRef("idle");
  const resolvingAttachmentsRef = useRef(new Map());
  const imageRecoveryAttemptsRef = useRef(new Set());
  const imageRecoveryPendingRef = useRef(new Set());
  const previewSessionRef = useRef(0);
  const resolvedUrisRef = useRef({});
  const activeIndexRef = useRef(requestedIndex);
  const zoomActiveRef = useRef(false);
  const zoomCommandTokenRef = useRef(0);

  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  const imageScale = useSharedValue(0.985);
  const backdropOpacity = useSharedValue(0);
  const backdropGradientOpacity = useSharedValue(0);
  const chromeOpacity = useSharedValue(0);
  const headerTranslateY = useSharedValue(-12);
  const railTranslateY = useSharedValue(18);
  const dismissClosing = useSharedValue(false);
  const exitProgress = useSharedValue(0);

  const [activeIndex, setActiveIndex] = useState(requestedIndex);
  const [zoomActive, setZoomActive] = useState(false);
  const [zoomResetToken, setZoomResetToken] = useState(0);
  const [zoomCommand, setZoomCommand] = useState(null);
  const [resolvedUris, setResolvedUris] = useState({});
  const [imageRetryTokens, setImageRetryTokens] = useState({});
  const [imageErrors, setImageErrors] = useState({});
  const [state, setState] = useState({
    saving: false,
    sharing: false,
    error: "",
  });
  const canNavigate = imageAttachments.length > 1;
  const isWideLayout = width >= WIDE_LAYOUT_WIDTH;
  const showArrowNavigation = canNavigate && (Platform.OS === "web" || isWideLayout);
  const activeAttachment = imageAttachments[activeIndex] || attachment;
  const activeImageError = imageErrors[getAttachmentIdentity(activeAttachment || {})];
  const errorLabel = activeImageError || state.error;
  const counterLabel = canNavigate ? `${activeIndex + 1}/${imageAttachments.length}` : "";
  const backgroundColor = themeColors?.mode === "light" ? "#0B0B0F" : "#000";
  const textColor = "#fff";
  const headerTopPadding = Math.max(insets.top, 14);
  const railBottomPadding = getSafeBottomPadding(insets.bottom, 12, 8);
  const stageTopInset = headerTopPadding + (isWideLayout ? 72 : 64);
  const stageBottomInset = canNavigate
    ? railBottomPadding + (isWideLayout ? 90 : 82)
    : railBottomPadding + 20;
  const galleryViewportHeight = Math.max(1, height - stageTopInset - stageBottomInset);

  useEffect(() => {
    resolvedUrisRef.current = resolvedUris;
  }, [resolvedUris]);

  useEffect(() => {
    activeIndexRef.current = activeIndex;
  }, [activeIndex]);

  useEffect(() => {
    zoomActiveRef.current = zoomActive;
  }, [zoomActive]);

  const getDisplayUri = useCallback((item) => {
    const key = getAttachmentIdentity(item);
    return (key && resolvedUris[key]) || getAttachmentPreviewUri(item);
  }, [resolvedUris]);

  const activeUri = activeAttachment ? getDisplayUri(activeAttachment) : "";
  const showZoomControls = isWideLayout && !!activeUri;

  const clearGallerySettleTimer = useCallback(() => {
    if (!gallerySettleTimeoutRef.current) return;

    clearTimeout(gallerySettleTimeoutRef.current);
    gallerySettleTimeoutRef.current = null;
  }, []);

  const clearAndroidPagerSettleTimer = useCallback(() => {
    if (!androidPagerSettleTimeoutRef.current) return;

    clearTimeout(androidPagerSettleTimeoutRef.current);
    androidPagerSettleTimeoutRef.current = null;
  }, []);

  const forceAndroidPagerToActiveIndex = useCallback((animated = false) => {
    if (!USE_ANDROID_NATIVE_PAGER || !visible || !imageAttachments.length) return;
    if (closingRef.current) return;

    const pager = galleryPagerRef.current;
    if (!pager) return;

    const nextIndex = clampIndex(activeIndexRef.current, imageAttachments.length);
    if (animated) {
      pager.setPage?.(nextIndex);
    } else {
      pager.setPageWithoutAnimation?.(nextIndex);
    }
  }, [imageAttachments.length, visible]);

  const scheduleAndroidPagerSettle = useCallback((delayMs = ANDROID_PAGER_SETTLE_DELAY_MS) => {
    if (!USE_ANDROID_NATIVE_PAGER) return;

    clearAndroidPagerSettleTimer();
    androidPagerSettleTimeoutRef.current = setTimeout(() => {
      androidPagerSettleTimeoutRef.current = null;
      if (zoomActiveRef.current) return;
      forceAndroidPagerToActiveIndex(false);
    }, delayMs);
  }, [clearAndroidPagerSettleTimer, forceAndroidPagerToActiveIndex]);

  const rememberResolvedAttachment = useCallback((item) => {
    const key = getAttachmentIdentity(item);
    const uri = getAttachmentPreviewUri(item);
    if (!key || !uri) return;

    setResolvedUris((currentUris) => (
      currentUris[key] === uri ? currentUris : { ...currentUris, [key]: uri }
    ));
    onCacheStateChange?.(item);
  }, [onCacheStateChange]);

  const getPendingResolutionKey = (session, key) => `${session}:${key}`;

  const recoverPreviewImage = useCallback(async (item, retry = false) => {
    const key = getAttachmentIdentity(item);
    const session = previewSessionRef.current;
    const reportError = (message) => {
      if (previewSessionRef.current !== session) return;
      setImageErrors((current) => ({ ...current, [key]: message }));
    };

    if (imageRecoveryPendingRef.current.has(key)) return;
    if (imageRecoveryAttemptsRef.current.has(key) && !retry) {
      reportError(t("attachments.errors.open_failed", lang));
      return;
    }

    imageRecoveryAttemptsRef.current.add(key);
    imageRecoveryPendingRef.current.add(key);
    reportError("");
    try {
      await resolvingAttachmentsRef.current.get(getPendingResolutionKey(session, key));
      if (previewSessionRef.current !== session) return;

      const prepared = await ensureLocalAttachment(item, { forceDownload: true });
      if (previewSessionRef.current !== session) return;

      rememberResolvedAttachment(prepared);
      reportError("");
      // A refreshed file can keep the same URI; remount its native image view.
      setImageRetryTokens((current) => ({ ...current, [key]: (current[key] || 0) + 1 }));
    } catch (error) {
      reportError(formatAttachmentError(error, lang));
    } finally {
      if (previewSessionRef.current === session) imageRecoveryPendingRef.current.delete(key);
    }
  }, [lang, rememberResolvedAttachment]);

  const resolveAttachmentForPreview = useCallback(async (
    item,
    { active = false, cacheInBackground = false } = {}
  ) => {
    const key = getAttachmentIdentity(item);
    if (!key || !isImageAttachment(item)) return;
    // Large or animated neighbours keep their thumbnail until the user swipes to them.
    if (!active && (item.size > 2 * 1024 * 1024 || item.mimeType === "image/gif")) return;
    const session = previewSessionRef.current;
    const pendingKey = getPendingResolutionKey(session, key);

    const initialUri = resolvedUrisRef.current[key] || getAttachmentPreviewUri(item);
    const canUseInitialAndroidUri = IS_ANDROID && !!initialUri;
    if (active) {
      setState((prev) => ({
        ...prev,
        error: "",
      }));
    }

    if (initialUri) {
      setResolvedUris((currentUris) => (
        currentUris[key] ? currentUris : { ...currentUris, [key]: initialUri }
      ));
    }

    if (resolvingAttachmentsRef.current.has(pendingKey)) {
      return resolvingAttachmentsRef.current.get(pendingKey);
    }

    let settled = false;
    let pending;
    pending = (async () => {
      try {
        const cacheState = await getAttachmentCacheState(item, { includeUri: true });
        if (previewSessionRef.current !== session) return;
        if (
          (cacheState.status === "local" || cacheState.status === "source")
          && cacheState.uri
        ) {
          rememberResolvedAttachment({
            ...item,
            localUri: cacheState.uri,
            openUri: cacheState.uri,
            cacheState: cacheState.status,
          });
          return;
        }

        if (canUseInitialAndroidUri) {
          if (!cacheInBackground) return;
        }

        const prepared = await ensureLocalAttachment(item);
        if (previewSessionRef.current !== session) return;
        rememberResolvedAttachment(prepared);
        setImageErrors((current) => (current[key] ? { ...current, [key]: "" } : current));
      } catch (error) {
        if (previewSessionRef.current !== session) return;
        if (!canUseInitialAndroidUri) {
          setImageErrors((current) => ({ ...current, [key]: formatAttachmentError(error, lang) }));
        }
      } finally {
        settled = true;
        if (resolvingAttachmentsRef.current.get(pendingKey) === pending) {
          resolvingAttachmentsRef.current.delete(pendingKey);
        }
      }
    })();
    if (!settled) {
      resolvingAttachmentsRef.current.set(pendingKey, pending);
    }
    return pending;
  }, [lang, rememberResolvedAttachment]);

  const scrollGalleryToIndex = useCallback((index, animated = true) => {
    const nextIndex = clampIndex(index, imageAttachments.length);
    if (!imageAttachments.length) return;

    if (USE_ANDROID_NATIVE_PAGER) {
      const pager = galleryPagerRef.current;
      if (!pager) return;

      clearAndroidPagerSettleTimer();
      androidPagerStateRef.current = animated ? "settling" : "idle";
      if (animated) {
        pager.setPage?.(nextIndex);
      } else {
        pager.setPageWithoutAnimation?.(nextIndex);
      }
      scheduleAndroidPagerSettle(
        animated ? ANDROID_PAGER_FORCE_SETTLE_DELAY_MS : ANDROID_PAGER_SETTLE_DELAY_MS
      );
      return;
    }

    galleryListRef.current?.scrollToIndex({
      index: nextIndex,
      animated,
      viewPosition: 0,
    });
  }, [clearAndroidPagerSettleTimer, imageAttachments.length, scheduleAndroidPagerSettle]);

  const resetZoomState = useCallback((force = false) => {
    if (force || zoomActiveRef.current) {
      setZoomResetToken((currentToken) => currentToken + 1);
    }

    zoomActiveRef.current = false;
    setZoomActive(false);
  }, []);

  const handleZoomChange = useCallback((index, nextZoomed) => {
    if (index !== activeIndexRef.current) return;
    zoomActiveRef.current = nextZoomed;
    setZoomActive(nextZoomed);
  }, []);

  const sendZoomCommand = useCallback((type) => {
    triggerHaptic("selection");
    zoomCommandTokenRef.current += 1;
    setZoomCommand({ type, token: zoomCommandTokenRef.current });
  }, []);

  const goToIndex = useCallback((nextIndex, animated = true) => {
    if (nextIndex < 0 || nextIndex >= imageAttachments.length) return;
    const currentIndex = activeIndexRef.current;

    if (nextIndex !== currentIndex) {
      triggerHaptic("selection");
      resetZoomState();
      setState((prev) => ({ ...prev, error: "" }));
      activeIndexRef.current = nextIndex;
      setActiveIndex(nextIndex);
    }
    scrollGalleryToIndex(nextIndex, animated);
  }, [imageAttachments.length, resetZoomState, scrollGalleryToIndex]);

  const goToOffset = useCallback((offset) => {
    if (!canNavigate) return;
    const count = imageAttachments.length;
    goToIndex((activeIndexRef.current + offset + count) % count);
  }, [canNavigate, goToIndex, imageAttachments.length]);

  const handleZoomEdgeSwipe = useCallback((offset) => {
    if (!canNavigate) return;

    const count = imageAttachments.length;
    const nextIndex = (activeIndexRef.current + offset + count) % count;

    triggerHaptic("swipe");
    goToIndex(nextIndex, false);
  }, [canNavigate, goToIndex, imageAttachments.length]);

  const finishClose = useCallback(() => {
    closingRef.current = false;
    onClose?.();
  }, [onClose]);

  const animateClose = useCallback((fromGesture = false) => {
    "worklet";

    if (dismissClosing.value) return;
    dismissClosing.value = true;
    runOnJS(triggerHaptic)("sheetClose");

    const config = {
      duration: GALLERY_CLOSE_DURATION_MS,
      easing: Easing.out(Easing.cubic),
    };
    const travel = fromGesture ? Math.min(height * 0.12, 100) : 12;
    dragY.value = withTiming(dragY.value + travel, config);
    imageScale.value = withTiming(imageScale.value * 0.98, config);
    exitProgress.value = withTiming(1, config, (finished) => {
      if (finished) runOnJS(finishClose)();
    });
  }, [
    dismissClosing,
    dragY,
    exitProgress,
    finishClose,
    height,
    imageScale,
  ]);

  const close = useCallback(() => {
    if (closingRef.current || dismissClosing.value) return;
    closingRef.current = true;
    runOnUI(animateClose)(false);
  }, [animateClose, dismissClosing]);

  useEffect(() => {
    previewSessionRef.current += 1;
    resolvingAttachmentsRef.current.clear();
    imageRecoveryAttemptsRef.current.clear();
    imageRecoveryPendingRef.current.clear();
    setImageErrors({});
    return () => {
      previewSessionRef.current += 1;
      resolvingAttachmentsRef.current.clear();
    };
  }, [attachment, visible]);

  useEffect(() => {
    if (!visible || !attachment) return;

    activeIndexRef.current = requestedIndex;
    setActiveIndex(requestedIndex);
    resetZoomState(true);

    const frame = requestAnimationFrame(() => {
      scrollGalleryToIndex(requestedIndex, false);
    });
    return () => cancelAnimationFrame(frame);
  }, [attachment, requestedIndex, resetZoomState, scrollGalleryToIndex, visible]);

  useEffect(() => {
    if (!visible) return undefined;

    closingRef.current = false;
    galleryMomentumActiveRef.current = false;
    clearGallerySettleTimer();
    clearAndroidPagerSettleTimer();
    androidPagerStateRef.current = "idle";
    resetZoomState(true);
    dragX.value = 0;
    dragY.value = 0;
    imageScale.value = 0.985;
    backdropOpacity.value = 0;
    backdropGradientOpacity.value = 0;
    chromeOpacity.value = 0;
    dismissClosing.value = false;
    exitProgress.value = 0;
    headerTranslateY.value = -12;
    railTranslateY.value = 18;

    const frame = requestAnimationFrame(() => {
      backdropOpacity.value = withTiming(1, { duration: 220, easing: Easing.out(Easing.cubic) });
      backdropGradientOpacity.value = withTiming(1, { duration: 220, easing: Easing.out(Easing.cubic) });
      chromeOpacity.value = withTiming(1, { duration: 210, easing: Easing.out(Easing.cubic) });
      headerTranslateY.value = withTiming(0, { duration: 240, easing: Easing.out(Easing.cubic) });
      railTranslateY.value = withTiming(0, { duration: 260, easing: Easing.out(Easing.cubic) });
      imageScale.value = withSpring(1, GALLERY_SPRING);
    });

    return () => {
      clearGallerySettleTimer();
      clearAndroidPagerSettleTimer();
      cancelAnimationFrame(frame);
    };
  }, [
    backdropOpacity,
    backdropGradientOpacity,
    chromeOpacity,
    clearAndroidPagerSettleTimer,
    clearGallerySettleTimer,
    dismissClosing,
    exitProgress,
    dragX,
    dragY,
    headerTranslateY,
    imageScale,
    railTranslateY,
    resetZoomState,
    visible,
  ]);

  useEffect(() => {
    if (!visible || !activeAttachment) return;

    resolveAttachmentForPreview(activeAttachment, {
      active: true,
      cacheInBackground: false,
    });

    if (IS_ANDROID) return;

    [activeIndex - 1, activeIndex + 1]
      .filter((index) => index >= 0 && index < imageAttachments.length)
      .forEach((index) => resolveAttachmentForPreview(imageAttachments[index]));
  }, [activeAttachment, activeIndex, imageAttachments, resolveAttachmentForPreview, visible]);

  useEffect(() => {
    if (!visible || !IS_ANDROID) return;

    const timeoutId = setTimeout(() => {
      [activeIndex, activeIndex - 1, activeIndex + 1]
        .filter((index) => index >= 0 && index < imageAttachments.length)
        .forEach((index) => {
          resolveAttachmentForPreview(imageAttachments[index], {
            active: index === activeIndexRef.current,
            cacheInBackground: true,
          });
        });
    }, ANDROID_PREVIEW_CACHE_DELAY_MS);

    return () => clearTimeout(timeoutId);
  }, [activeIndex, imageAttachments, resolveAttachmentForPreview, visible]);

  useEffect(() => {
    if (!visible || !canNavigate) return;

    thumbnailListRef.current?.scrollToIndex({
      index: activeIndex,
      animated: !IS_ANDROID,
      viewPosition: 0.5,
    });
  }, [activeIndex, canNavigate, visible]);

  useEffect(() => {
    if (!visible || Platform.OS !== "web" || typeof document === "undefined") return undefined;

    const handleKeyDown = (event) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        goToOffset(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        goToOffset(1);
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    };

    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [close, goToOffset, visible]);

  const modalAnimatedStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value * (1 - exitProgress.value),
  }));

  const backdropGradientAnimatedStyle = useAnimatedStyle(() => ({
    opacity: backdropGradientOpacity.value * (1 - exitProgress.value),
  }));

  const stageAnimatedStyle = useAnimatedStyle(() => ({
    opacity: 1 - exitProgress.value,
    transform: [
      { translateX: dragX.value },
      { translateY: dragY.value },
      { scale: imageScale.value },
    ],
  }));

  const topChromeAnimatedStyle = useAnimatedStyle(() => ({
    opacity: chromeOpacity.value * (1 - exitProgress.value),
    transform: [{ translateY: headerTranslateY.value }],
  }));

  const bottomChromeAnimatedStyle = useAnimatedStyle(() => ({
    opacity: chromeOpacity.value * (1 - exitProgress.value),
    transform: [{ translateY: railTranslateY.value }],
  }));

  const dismissGesture = useMemo(() => {
    const dismissPanGesture = Gesture.Pan()
      .enabled(!zoomActive)
      .maxPointers(1)
      .activeOffsetY(IS_ANDROID ? ANDROID_DISMISS_ACTIVATION_Y : 18);

    dismissPanGesture.failOffsetX(
      IS_ANDROID
        ? [-ANDROID_DISMISS_FAIL_OFFSET_X, ANDROID_DISMISS_FAIL_OFFSET_X]
        : [-10, 10]
    );

    if (IS_ANDROID) {
      dismissPanGesture.averageTouches(true);
    }

    const panGesture = dismissPanGesture
      .onUpdate((event) => {
        "worklet";

        if (dismissClosing.value) return;

        const y = Math.max(0, event.translationY);
        const progress = Math.min(1, y / Math.max(height * 0.45, 1));

        dragY.value = y;
        dragX.value = event.translationX * 0.06;
        imageScale.value = Math.max(0.88, 1 - progress * 0.13);
        backdropOpacity.value = Math.max(0.18, 1 - progress * 0.72);
        chromeOpacity.value = backdropOpacity.value;
        headerTranslateY.value = 0;
        railTranslateY.value = 0;
      })
      .onEnd((event) => {
        "worklet";

        if (dismissClosing.value) return;

        const absX = Math.abs(event.translationX);
        const absY = Math.abs(event.translationY);
        const shouldClose = (
          (event.translationY > DISMISS_COMMIT_DISTANCE && absY > absX * DISMISS_COMMIT_VERTICAL_RATIO)
          || (
            event.translationY > DISMISS_FLING_DISTANCE
            && event.velocityY > DISMISS_FLING_VELOCITY
            && absY > absX * DISMISS_FLING_VERTICAL_RATIO
          )
        );

        if (shouldClose) {
          animateClose(true);
          return;
        }

        dragX.value = withSpring(0, GALLERY_SPRING);
        dragY.value = withSpring(0, GALLERY_SPRING);
        imageScale.value = withSpring(1, GALLERY_SPRING);
        backdropOpacity.value = withTiming(1, { duration: 160, easing: Easing.out(Easing.cubic) });
        chromeOpacity.value = withTiming(1, { duration: 160, easing: Easing.out(Easing.cubic) });
        headerTranslateY.value = withSpring(0, GALLERY_SPRING);
        railTranslateY.value = withSpring(0, GALLERY_SPRING);
      })
      .onFinalize((_, success) => {
        "worklet";

        if (success || dismissClosing.value) return;

        if (dragY.value < 0.5 && Math.abs(dragX.value) < 0.5) {
          return;
        }

        if (IS_ANDROID && dragY.value > DISMISS_CANCEL_COMMIT_DISTANCE) {
          animateClose(true);
          return;
        }

        dragX.value = withSpring(0, GALLERY_SPRING);
        dragY.value = withSpring(0, GALLERY_SPRING);
        imageScale.value = withSpring(1, GALLERY_SPRING);
        backdropOpacity.value = withTiming(1, { duration: 160, easing: Easing.out(Easing.cubic) });
        chromeOpacity.value = withTiming(1, { duration: 160, easing: Easing.out(Easing.cubic) });
        headerTranslateY.value = withSpring(0, GALLERY_SPRING);
        railTranslateY.value = withSpring(0, GALLERY_SPRING);
      });

    return panGesture;
  }, [
    animateClose,
    backdropOpacity,
    chromeOpacity,
    dismissClosing,
    dragX,
    dragY,
    headerTranslateY,
    height,
    imageScale,
    railTranslateY,
    zoomActive,
  ]);

  const settleGalleryToOffset = useCallback((offsetX, animated = true) => {
    if (!imageAttachments.length) return;

    const pageWidth = Math.max(width, 1);
    const nextIndex = clampIndex(Math.round(offsetX / pageWidth), imageAttachments.length);
    const targetOffset = nextIndex * pageWidth;
    const currentIndex = activeIndexRef.current;

    if (nextIndex !== currentIndex) {
      triggerHaptic("selection");
      resetZoomState();
      setState((prev) => ({ ...prev, error: "" }));
      activeIndexRef.current = nextIndex;
      setActiveIndex(nextIndex);
    }

    if (Math.abs(offsetX - targetOffset) <= GALLERY_SNAP_EPSILON) return;

    requestAnimationFrame(() => {
      galleryListRef.current?.scrollToOffset({
        offset: targetOffset,
        animated,
      });
    });
  }, [imageAttachments.length, resetZoomState, width]);

  const handleGalleryMomentumBegin = useCallback(() => {
    galleryMomentumActiveRef.current = true;
    clearGallerySettleTimer();
  }, [clearGallerySettleTimer]);

  const handleGalleryMomentumEnd = useCallback((event) => {
    galleryMomentumActiveRef.current = false;
    clearGallerySettleTimer();
    settleGalleryToOffset(event.nativeEvent.contentOffset.x, IS_ANDROID);
  }, [clearGallerySettleTimer, settleGalleryToOffset]);

  const handleGalleryPageSelected = useCallback((event) => {
    const nextIndex = clampIndex(
      Number(event?.nativeEvent?.position) || 0,
      imageAttachments.length
    );
    const currentIndex = activeIndexRef.current;

    androidPagerStateRef.current = "idle";
    if (nextIndex !== currentIndex) {
      triggerHaptic("selection");
      resetZoomState();
      setState((prev) => ({ ...prev, error: "" }));
      activeIndexRef.current = nextIndex;
      setActiveIndex(nextIndex);
    }

    scheduleAndroidPagerSettle(ANDROID_PAGER_SETTLE_DELAY_MS);
  }, [imageAttachments.length, resetZoomState, scheduleAndroidPagerSettle]);

  const handleAndroidPagerScrollStateChanged = useCallback((event) => {
    if (!USE_ANDROID_NATIVE_PAGER) return;

    const nextState = event?.nativeEvent?.pageScrollState || "idle";
    androidPagerStateRef.current = nextState;

    if (nextState === "dragging") {
      clearAndroidPagerSettleTimer();
      return;
    }

    scheduleAndroidPagerSettle(
      nextState === "settling"
        ? ANDROID_PAGER_FORCE_SETTLE_DELAY_MS
        : ANDROID_PAGER_SETTLE_DELAY_MS
    );
  }, [clearAndroidPagerSettleTimer, scheduleAndroidPagerSettle]);

  const handleGalleryScrollEndDrag = useCallback((event) => {
    const offsetX = event.nativeEvent.contentOffset.x;

    clearGallerySettleTimer();
    gallerySettleTimeoutRef.current = setTimeout(() => {
      gallerySettleTimeoutRef.current = null;
      if (galleryMomentumActiveRef.current) return;

      settleGalleryToOffset(offsetX, true);
    }, GALLERY_SETTLE_DELAY_MS);
  }, [clearGallerySettleTimer, settleGalleryToOffset]);

  const handleDownload = async () => {
    if (!activeAttachment || state.saving || state.sharing) return;
    const session = previewSessionRef.current;

    const activeUri = getDisplayUri(activeAttachment);
    const downloadableAttachment = activeUri
      ? { ...activeAttachment, localUri: activeUri, openUri: activeUri }
      : activeAttachment;

    try {
      triggerHaptic("open");
      setState((prev) => ({ ...prev, saving: true, error: "" }));

      if (Platform.OS === "web") {
        await openAttachment(downloadableAttachment, { download: true });
        if (previewSessionRef.current !== session) return;
        setState((prev) => ({ ...prev, saving: false }));
        return;
      }

      const prepared = await openAttachment(downloadableAttachment, { download: true });
      if (previewSessionRef.current !== session) return;
      rememberResolvedAttachment(prepared);
      setState((prev) => ({
        ...prev,
        saving: false,
        error: "",
      }));
      triggerHaptic("success");
    } catch (error) {
      if (previewSessionRef.current !== session) return;
      triggerHaptic("error");
      setState((prev) => ({
        ...prev,
        saving: false,
        error: formatAttachmentError(error, lang),
      }));
    }
  };

  const handleShare = async () => {
    if (!activeAttachment || state.saving || state.sharing) return;
    const session = previewSessionRef.current;

    const activeUri = getDisplayUri(activeAttachment);
    const shareableAttachment = activeUri
      ? { ...activeAttachment, localUri: activeUri, openUri: activeUri }
      : activeAttachment;

    try {
      triggerHaptic("open");
      setState((prev) => ({ ...prev, sharing: true, error: "" }));

      const prepared = await shareAttachment(shareableAttachment);
      if (previewSessionRef.current !== session) return;
      rememberResolvedAttachment(prepared);
      setState((prev) => ({
        ...prev,
        sharing: false,
        error: "",
      }));
      triggerHaptic("success");
    } catch (error) {
      if (previewSessionRef.current !== session) return;
      triggerHaptic("error");
      setState((prev) => ({
        ...prev,
        sharing: false,
        error: formatAttachmentError(error, lang),
      }));
    }
  };

  const handleThumbnailPress = useCallback((index) => {
    const shouldAnimate = Math.abs(index - activeIndexRef.current) <= 1;
    goToIndex(index, shouldAnimate);
  }, [goToIndex]);

  const renderGalleryItem = useCallback(({ item, index }) => {
    const isActive = index === activeIndex;
    const uri = getDisplayUri(item);
    const previousUri = !IS_ANDROID && index > 0
      ? getDisplayUri(imageAttachments[index - 1])
      : "";
    const nextUri = !IS_ANDROID && index < imageAttachments.length - 1
      ? getDisplayUri(imageAttachments[index + 1])
      : "";

    const imagePage = (
      <ZoomableImagePage
        key={`${getAttachmentIdentity(item)}:${imageRetryTokens[getAttachmentIdentity(item)] || 0}`}
        attachment={item}
        uri={uri}
        previousUri={previousUri}
        nextUri={nextUri}
        index={index}
        pageWidth={width}
        pageHeight={galleryViewportHeight}
        active={isActive}
        zoomActive={zoomActive && isActive}
        resetToken={zoomResetToken}
        zoomCommand={zoomCommand}
        onZoomChange={handleZoomChange}
        onImageError={recoverPreviewImage}
        onZoomEdgeSwipe={handleZoomEdgeSwipe}
        showEdgePreviews={!IS_ANDROID}
        dismissGesture={IS_ANDROID && isActive ? dismissGesture : null}
      />
    );

    return (
      <View
        style={[
          styles.galleryPage,
          {
            width,
            height,
            paddingTop: stageTopInset,
            paddingBottom: stageBottomInset,
          },
        ]}
      >
        {imagePage}
      </View>
    );
  }, [
    activeIndex,
    galleryViewportHeight,
    getDisplayUri,
    imageRetryTokens,
    imageAttachments,
    dismissGesture,
    handleZoomEdgeSwipe,
    handleZoomChange,
    height,
    recoverPreviewImage,
    stageBottomInset,
    stageTopInset,
    width,
    zoomActive,
    zoomCommand,
    zoomResetToken,
  ]);

  const renderThumbnail = useCallback(({ item, index }) => {
    const uri = getDisplayUri(item);
    const isActive = index === activeIndex;

    return (
      <TouchableOpacity
        activeOpacity={0.78}
        onPress={() => handleThumbnailPress(index)}
        accessibilityLabel={`${t('attachments.open', lang)}: ${item.name || index + 1}`}
        accessibilityState={{ selected: isActive }} aria-selected={isActive}
        style={[
          styles.thumbnailButton,
          isActive ? styles.thumbnailButtonActive : null,
        ]}
        accessibilityRole="button"
      >
        <StagedAttachmentImage
          uri={item.imagePreview?.uri || uri}
          attachment={item}
          resizeMode="cover"
          baseColor="rgba(255,255,255,0.1)"
          loaderScanning={false}
          style={styles.thumbnailImage}
        />
      </TouchableOpacity>
    );
  }, [activeIndex, getDisplayUri, handleThumbnailPress, lang]);

  const handleScrollToIndexFailed = useCallback((info) => {
    const fallbackOffset = Math.max(0, info.index * Math.max(width, 1));
    requestAnimationFrame(() => {
      galleryListRef.current?.scrollToOffset({ offset: fallbackOffset, animated: false });
    });
  }, [width]);

  const handleThumbnailScrollToIndexFailed = useCallback((info) => {
    requestAnimationFrame(() => {
      thumbnailListRef.current?.scrollToOffset({
        offset: Math.max(0, info.index * 68 - 24),
        animated: true,
      });
    });
  }, []);

  const galleryExtraData = useMemo(() => ({
    activeIndex,
    imageRetryTokens,
    resolvedUris,
    zoomActive,
    zoomCommandToken: zoomCommand?.token || 0,
    zoomResetToken,
  }), [activeIndex, imageRetryTokens, resolvedUris, zoomActive, zoomCommand?.token, zoomResetToken]);

  const galleryKeyExtractor = useCallback(
    (item, index) => getAttachmentIdentity(item) || `image-${index}`,
    [],
  );

  const getGalleryItemLayout = useCallback((_, index) => ({
    length: Math.max(width, 1),
    offset: Math.max(width, 1) * index,
    index,
  }), [width]);

  if (!visible || !activeAttachment) return null;

  const renderAndroidPagerPage = (item, index) => {
    const shouldRenderPage = Math.abs(index - activeIndex) <= ANDROID_PAGER_RENDER_DISTANCE;

    return (
      <View
        key={getAttachmentIdentity(item) || `android-image-${index}`}
        collapsable={false}
        style={styles.androidPagerPage}
      >
        {shouldRenderPage ? renderGalleryItem({ item, index }) : null}
      </View>
    );
  };

  const galleryStage = (
    <Animated.View style={[styles.imageStage, stageAnimatedStyle]}>
      {USE_ANDROID_NATIVE_PAGER ? (
        <AndroidPagerView
          ref={galleryPagerRef}
          style={styles.androidPager}
          initialPage={requestedIndex}
          scrollEnabled={!zoomActive}
          orientation="horizontal"
          overScrollMode="never"
          overdrag={false}
          offscreenPageLimit={1}
          pageMargin={0}
          onPageSelected={handleGalleryPageSelected}
          onPageScrollStateChanged={handleAndroidPagerScrollStateChanged}
        >
          {imageAttachments.map(renderAndroidPagerPage)}
        </AndroidPagerView>
      ) : (
        <FlatList
          ref={galleryListRef}
          data={imageAttachments}
          extraData={galleryExtraData}
          style={styles.galleryList}
          initialScrollIndex={requestedIndex}
          keyExtractor={galleryKeyExtractor}
          renderItem={renderGalleryItem}
          horizontal
          pagingEnabled
          scrollEnabled={!zoomActive}
          bounces={false}
          overScrollMode="never"
          showsHorizontalScrollIndicator={false}
          decelerationRate="fast"
          disableIntervalMomentum
          snapToAlignment="start"
          snapToInterval={Math.max(width, 1)}
          initialNumToRender={3}
          maxToRenderPerBatch={3}
          windowSize={3}
          removeClippedSubviews={false}
          getItemLayout={getGalleryItemLayout}
          onMomentumScrollBegin={handleGalleryMomentumBegin}
          onMomentumScrollEnd={handleGalleryMomentumEnd}
          onScrollEndDrag={handleGalleryScrollEndDrag}
          onScrollToIndexFailed={handleScrollToIndexFailed}
        />
      )}

      {showArrowNavigation && (
        <>
          <TouchableOpacity
            activeOpacity={0.72}
            onPress={() => goToOffset(-1)}
            accessibilityLabel={t('common.previous', lang)}
            style={[styles.navButton, styles.navButtonLeft]}
            accessibilityRole="button"
          >
            <CaretLeft size={28} color={textColor} weight="bold" />
          </TouchableOpacity>
          <TouchableOpacity
            activeOpacity={0.72}
            onPress={() => goToOffset(1)}
            accessibilityLabel={t('common.next', lang)}
            style={[styles.navButton, styles.navButtonRight]}
            accessibilityRole="button"
          >
            <CaretRight size={28} color={textColor} weight="bold" />
          </TouchableOpacity>
        </>
      )}
    </Animated.View>
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      presentationStyle="overFullScreen"
      onRequestClose={close}
      statusBarTranslucent
    >
      <GestureHandlerRootView style={styles.modalRoot} accessibilityViewIsModal={IS_IOS}
        onAccessibilityEscape={IS_IOS ? close : undefined}>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.backdrop,
            { backgroundColor },
            modalAnimatedStyle,
          ]}
        />

        <GradientBackground
          component={Animated.View}
          pointerEvents="none"
          colors={DISMISS_GRADIENT_COLORS}
          locations={DISMISS_GRADIENT_LOCATIONS}
          angle={90}
          smoothColors={false}
          style={[styles.backdrop, backdropGradientAnimatedStyle]}
        />

        <View style={styles.container}>
          <Animated.View
            style={[
              styles.header,
              {
                paddingTop: headerTopPadding,
              },
              topChromeAnimatedStyle,
            ]}
          >
            <View style={styles.titleWrap}>
              <Text style={[styles.title, { color: textColor }]} numberOfLines={1}>
                {activeAttachment.name || t("attachments.file", lang)}
              </Text>
              {!!counterLabel && (
                <Text style={styles.counterText} numberOfLines={1}>
                  {counterLabel}
                </Text>
              )}
              {!!errorLabel && (
                <View style={styles.errorRow}>
                  <WarningCircle size={14} color={themeColors?.dangerColor} weight="bold" />
                  <Text style={[styles.errorText, { color: themeColors?.dangerColor }]} numberOfLines={1}>
                    {errorLabel}
                  </Text>
                </View>
              )}
              {!!activeImageError && (
                <TouchableOpacity
                  onPress={() => recoverPreviewImage(activeAttachment, true)}
                  accessibilityRole="button"
                  accessibilityLabel={t("common.retry", lang)}
                  style={styles.retryButton}
                >
                  <Text style={styles.retryText}>{t("common.retry", lang)}</Text>
                </TouchableOpacity>
              )}
            </View>

            <View style={styles.headerActions}>
              {showZoomControls && (
                <View style={styles.zoomControls}>
                  <TouchableOpacity
                    activeOpacity={0.72}
                    onPress={() => sendZoomCommand("out")}
                    style={styles.headerButton}
                    accessibilityRole="button"
                    accessibilityLabel={t("attachments.zoom_out", lang)}
                  >
                    <MagnifyingGlassMinus size={22} color={textColor} weight="bold" />
                  </TouchableOpacity>
                  <TouchableOpacity
                    activeOpacity={0.72}
                    disabled={!zoomActive}
                    onPress={() => sendZoomCommand("reset")}
                    style={[styles.headerButton, !zoomActive ? styles.disabledButton : null]}
                    accessibilityRole="button"
                    accessibilityLabel={t("common.reset", lang)}
                  >
                    <CornersIn size={22} color={textColor} weight="bold" />
                  </TouchableOpacity>
                  <TouchableOpacity
                    activeOpacity={0.72}
                    onPress={() => sendZoomCommand("in")}
                    style={styles.headerButton}
                    accessibilityRole="button"
                    accessibilityLabel={t("attachments.zoom_in", lang)}
                  >
                    <MagnifyingGlassPlus size={22} color={textColor} weight="bold" />
                  </TouchableOpacity>
                </View>
              )}

              {Platform.OS === "android" && (
                <TouchableOpacity
                  activeOpacity={0.72}
                  disabled={state.saving || state.sharing}
                  onPress={handleShare}
                  style={[styles.headerButton, state.sharing ? styles.disabledButton : null]}
                  accessibilityRole="button"
                  accessibilityLabel={getAttachmentShareLabel(lang)}
                >
                  {state.sharing ? (
                    <MorphingLoader size={24} color={textColor} />
                  ) : (
                    <ShareNetwork size={23} color={textColor} weight="bold" />
                  )}
                </TouchableOpacity>
              )}

              <TouchableOpacity
                activeOpacity={0.72}
                disabled={state.saving || state.sharing}
                onPress={handleDownload}
                style={[styles.headerButton, state.saving ? styles.disabledButton : null]}
                accessibilityRole="button"
                accessibilityLabel={t("attachments.download", lang)}
              >
                {state.saving ? (
                  <MorphingLoader size={24} color={textColor} />
                ) : (
                  <DownloadSimple size={23} color={textColor} weight="bold" />
                )}
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              activeOpacity={0.72}
              onPress={close}
              style={styles.headerButton}
              accessibilityRole="button"
              accessibilityLabel={t("common.close", lang)}
            >
              <X size={24} color={textColor} weight="bold" />
            </TouchableOpacity>
          </Animated.View>

          {IS_ANDROID ? (
            galleryStage
          ) : (
            <GestureDetector gesture={dismissGesture}>
              {galleryStage}
            </GestureDetector>
          )}

          {canNavigate && (
            <Animated.View
              style={[
                styles.thumbnailRail,
                {
                  paddingBottom: railBottomPadding,
                },
                bottomChromeAnimatedStyle,
              ]}
            >
              <FlatList
                ref={thumbnailListRef}
                data={imageAttachments}
                extraData={`${activeIndex}:${Object.keys(resolvedUris).length}`}
                keyExtractor={(item, index) => getAttachmentIdentity(item) || `thumb-${index}`}
                renderItem={renderThumbnail}
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.thumbnailContent}
                initialNumToRender={IS_ANDROID ? 4 : 6}
                maxToRenderPerBatch={IS_ANDROID ? 3 : 6}
                windowSize={IS_ANDROID ? 4 : 5}
                removeClippedSubviews={IS_ANDROID}
                getItemLayout={(_, index) => ({
                  length: 68,
                  offset: 68 * index,
                  index,
                })}
                onScrollToIndexFailed={handleThumbnailScrollToIndexFailed}
              />
            </Animated.View>
          )}
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  container: {
    flex: 1,
    overflow: "hidden",
  },
  header: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    zIndex: 20,
    minHeight: 72,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingBottom: 10,
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
    backgroundColor: "rgba(0,0,0,0.42)",
  },
  headerButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.12)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  zoomControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  disabledButton: {
    opacity: 0.46,
  },
  titleWrap: {
    flex: 1,
    minWidth: 0,
    alignItems: "center",
  },
  title: {
    maxWidth: "100%",
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "800",
  },
  counterText: {
    color: "rgba(255,255,255,0.66)",
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "800",
    marginTop: 1,
  },
  errorRow: {
    maxWidth: "100%",
    minHeight: 18,
    flexDirection: "row",
    alignItems: "center",
    marginTop: 2,
  },
  errorText: {
    flexShrink: 1,
    minWidth: 0,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "700",
    marginLeft: 4,
  },
  retryButton: {
    minWidth: 44,
    minHeight: 44,
    justifyContent: "center",
    alignSelf: "center",
  },
  retryText: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "700",
    textDecorationLine: "underline",
  },
  imageStage: {
    ...StyleSheet.absoluteFill,
    zIndex: 1,
    overflow: "hidden",
  },
  galleryList: {
    flex: 1,
  },
  androidPager: {
    ...StyleSheet.absoluteFill,
  },
  androidPagerPage: {
    width: "100%",
    height: "100%",
  },
  galleryPage: {
    alignItems: "center",
    justifyContent: "center",
  },
  zoomViewport: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  image: {
    width: "100%",
    height: "100%",
  },
  edgePreviewImage: {
    ...StyleSheet.absoluteFill,
    width: "100%",
    height: "100%",
  },
  zoomLoadingOverlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 10,
  },
  navButton: {
    position: "absolute",
    top: "50%",
    width: 48,
    height: 56,
    marginTop: -28,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.14)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  navButtonLeft: {
    left: 18,
  },
  navButtonRight: {
    right: 18,
  },
  thumbnailRail: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 18,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
    backgroundColor: "rgba(0,0,0,0.58)",
  },
  thumbnailContent: {
    minHeight: 62,
    paddingHorizontal: 14,
    gap: 8,
  },
  thumbnailButton: {
    width: 58,
    height: 58,
    borderRadius: 8,
    overflow: "hidden",
    borderWidth: 2,
    borderColor: "rgba(255,255,255,0.18)",
    backgroundColor: "rgba(255,255,255,0.1)",
  },
  thumbnailButtonActive: {
    borderColor: "#fff",
  },
  thumbnailImage: {
    width: "100%",
    height: "100%",
  },
});
