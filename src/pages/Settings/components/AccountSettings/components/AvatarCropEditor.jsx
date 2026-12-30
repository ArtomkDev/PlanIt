import React, { useMemo, useState } from 'react';
import { Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import { MAX_ZOOM } from '../../../../../../shared/avatarContract.cjs';
import { ArrowCounterClockwise, Minus, Plus } from 'phosphor-react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import AppButton from '../../../../../components/ui/AppButton';
import AppSlider from '../../../../../components/ui/AppSlider';
import { SheetScrollView } from '../../../../../components/ui/BottomSheet';
import IconButton from '../../../../../components/ui/IconButton';
import { SPACE, TYPE } from '../../../../../config/uiTokens';
import { t } from '../../../../../utils/i18n';

const CENTER = { zoom: 1, x: 0, y: 0 };
const EditorImage = Animated.createAnimatedComponent(Image);
const MOVES = {
  ArrowLeft: [-0.05, 0, 'photo_move_left'],
  ArrowRight: [0.05, 0, 'photo_move_right'],
  ArrowUp: [0, -0.05, 'photo_move_up'],
  ArrowDown: [0, 0.05, 'photo_move_down'],
};

// Offsets are measured in fractions of the frame so the crop survives a window resize.
function constrainCrop(zoom, x, y, width, height) {
  'worklet';
  const limitX = (width * zoom - 1) / 2;
  const limitY = (height * zoom - 1) / 2;
  return { zoom, x: Math.max(-limitX, Math.min(limitX, x)), y: Math.max(-limitY, Math.min(limitY, y)) };
}

export default function AvatarCropEditor({ source, colors, lang, busy, onSave, onPreview, previewBusy, onImageError }) {
  const { width, height } = useWindowDimensions();
  const frame = Math.min(280, width - 56, Math.max(144, height - 392));
  const shortSide = Math.min(source.width, source.height);
  const imageWidth = source.width / shortSide;
  const imageHeight = source.height / shortSide;
  const pose = useSharedValue(CENTER);
  const pinchStart = useSharedValue(null);
  const [percent, setPercent] = useState(100);
  const [ready, setReady] = useState(false);
  const copy = key => t('settings.account_settings.' + key, lang);
  const hint = copy(source.gif ? 'photo_gif_position' : 'photo_position');
  const zoomLabel = copy('photo_zoom');
  const controlsDisabled = busy || !ready;

  const gesture = useMemo(() => {
    const pan = Gesture.Pan().enabled(!busy).minDistance(2).maxPointers(1).onChange(event => {
      if (pinchStart.value || event.numberOfPointers !== 1) return;
      const { zoom, x, y } = pose.value;
      pose.value = constrainCrop(zoom, x + event.changeX / frame, y + event.changeY / frame, imageWidth, imageHeight);
    });
    const pinch = Gesture.Pinch().enabled(!busy).onStart(event => {
      pinchStart.value = { ...pose.value, focalX: event.focalX / frame - 0.5, focalY: event.focalY / frame - 0.5 };
    }).onUpdate(event => {
      const start = pinchStart.value;
      if (!start) return;
      const zoom = Math.max(1, Math.min(MAX_ZOOM, start.zoom * event.scale));
      const ratio = zoom / start.zoom;
      pose.value = constrainCrop(zoom, (start.x - start.focalX) * ratio + event.focalX / frame - 0.5,
        (start.y - start.focalY) * ratio + event.focalY / frame - 0.5, imageWidth, imageHeight);
    }).onFinalize(() => {
      pinchStart.value = null;
      runOnJS(setPercent)(Math.round(pose.value.zoom * 100));
    });
    return Gesture.Simultaneous(pan, pinch);
  }, [busy, frame, imageWidth, imageHeight, pinchStart, pose]);

  const imageTransform = useAnimatedStyle(() => {
    const { zoom, x, y } = pose.value;
    return { transform: [{ translateX: x * frame }, { translateY: y * frame }, { scale: zoom }] };
  });
  const changeZoom = value => {
    const current = pose.value;
    const zoom = value / 100;
    const ratio = zoom / current.zoom;
    pose.value = constrainCrop(zoom, current.x * ratio, current.y * ratio, imageWidth, imageHeight);
    setPercent(value);
  };
  const stepZoom = delta => changeZoom(Math.max(100, Math.min(MAX_ZOOM * 100, Math.round(pose.value.zoom * 100) + delta)));
  const move = key => {
    const offset = MOVES[key];
    if (busy || !offset) return;
    const { zoom, x, y } = pose.value;
    pose.value = constrainCrop(zoom, x + offset[0], y + offset[1], imageWidth, imageHeight);
  };
  const reset = () => {
    pose.value = CENTER;
    setPercent(100);
  };

  return <>
    <SheetScrollView contentContainerStyle={styles.content}>
      <GestureDetector gesture={gesture} touchAction="none" userSelect="none">
        <View collapsable={false} accessible accessibilityLabel={hint}
          accessibilityActions={Object.entries(MOVES).map(([name, [, , key]]) => ({ name, label: copy(key) }))}
          onAccessibilityAction={event => move(event.nativeEvent.actionName)}
          {...(Platform.OS === 'web' && { tabIndex: 0, onKeyDown: event => {
            if (!Object.hasOwn(MOVES, event.key)) return;
            event.preventDefault();
            move(event.key);
          } })}
          style={[styles.preview, { width: frame, height: frame, borderRadius: frame / 2,
            backgroundColor: colors.backgroundColor3 }, Platform.OS === 'web' && !busy && styles.grab]}>
          <EditorImage pointerEvents="none" accessible={false} source={{ uri: source.uri }} contentFit="fill"
            cachePolicy="none" onLoad={() => setReady(true)} onError={() => { setReady(false); onImageError(); }}
            style={[styles.image, { width: imageWidth * frame, height: imageHeight * frame,
              left: (1 - imageWidth) * frame / 2, top: (1 - imageHeight) * frame / 2 }, imageTransform]} />
        </View>
      </GestureDetector>
      <Text style={[TYPE.caption, styles.hint, { color: colors.textColor2 }]}>{hint}</Text>
      <View style={styles.zoomGroup}>
        <View style={styles.zoomLabel}>
          <Text style={[TYPE.label, { color: colors.textColor }]}>{zoomLabel}</Text>
          <Text style={[TYPE.caption, styles.percent, { color: colors.textColor2 }]}>{percent}%</Text>
        </View>
        <View style={styles.controls}>
          <IconButton icon={Minus} themeColors={colors} disabled={controlsDisabled || percent <= 100}
            accessibilityLabel={t('attachments.zoom_out', lang)} onPress={() => stepZoom(-20)} />
          <View style={styles.slider}>
            <AppSlider min={100} max={MAX_ZOOM * 100} value={percent} onValueChange={changeZoom}
              disabled={controlsDisabled} accessibilityLabel={zoomLabel} themeColors={colors} hapticKey="avatar-zoom" />
          </View>
          <IconButton icon={Plus} themeColors={colors} disabled={controlsDisabled || percent >= MAX_ZOOM * 100}
            accessibilityLabel={t('attachments.zoom_in', lang)} onPress={() => stepZoom(20)} />
          <IconButton icon={ArrowCounterClockwise} variant="tinted" themeColors={colors} disabled={controlsDisabled}
            accessibilityLabel={t('common.reset', lang)} tooltip={t('common.reset', lang)} onPress={reset} />
        </View>
      </View>
    </SheetScrollView>
    <View style={styles.footer}>
      {onPreview && <AppButton fullWidth themeColors={colors} label={copy('photo_until_restart')}
        disabled={controlsDisabled} loading={previewBusy} onPress={() => onPreview(pose.value)} />}
      <AppButton fullWidth themeColors={colors} variant={onPreview ? 'secondary' : 'primary'}
        label={onPreview ? copy('photo_upload') : t('common.save', lang)} disabled={controlsDisabled}
        loading={busy && !previewBusy} onPress={() => onSave(pose.value)} />
    </View>
  </>;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: SPACE.xl, paddingVertical: SPACE.md, gap: SPACE.md },
  preview: { alignSelf: 'center', overflow: 'hidden' },
  image: { position: 'absolute' },
  grab: { cursor: 'grab' },
  hint: { textAlign: 'center' },
  controls: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
  zoomGroup: { gap: SPACE.xs },
  slider: { flex: 1, minWidth: 0 },
  zoomLabel: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  percent: { fontVariant: ['tabular-nums'] },
  footer: { paddingHorizontal: SPACE.xl, paddingTop: SPACE.sm, paddingBottom: SPACE.lg, gap: SPACE.sm },
});
