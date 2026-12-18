import React, { useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { ArrowClockwise } from 'phosphor-react-native';
import { useScheduleData } from '../../../context/ScheduleProvider';
import useAppTheme from '../../../hooks/useAppTheme';
import { t } from '../../../utils/i18n';
import { editRecognitionPhoto, releaseSource } from '../../../services/scheduleRecognitionService';
import AppButton from '../../ui/AppButton';

export default function RecognitionCrop({ source, otherBytes, onDone, onCancel, refine }) {
  const { lang } = useScheduleData();
  const { colors } = useAppTheme();
  const [size, setSize] = useState(null);
  const [area, setArea] = useState(null);
  const [points, setPoints] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  const copy = key => t('recognition.' + key, lang);
  const button = { themeColors: colors, disabled: busy, variant: 'secondary' };

  useEffect(() => {
    mounted.current = true;
    Image.getSize(source.uri, (width, height) => {
      if (mounted.current) setSize({ width, height });
    }, () => { if (mounted.current) setError('invalid'); });
    return () => { mounted.current = false; };
  }, [source.uri]);

  const select = ({ nativeEvent, currentTarget }) => {
    if (!area || busy) return;
    const bounds = currentTarget?.getBoundingClientRect?.();
    const locationX = bounds ? nativeEvent.clientX - bounds.left : nativeEvent.locationX;
    const locationY = bounds ? nativeEvent.clientY - bounds.top : nativeEvent.locationY;
    const x = Math.max(0, Math.min(1, locationX / area.width));
    const y = Math.max(0, Math.min(1, locationY / area.height));
    if (Number.isFinite(x + y)) setPoints(current => [...(current.length === 1 ? current : []), { x, y }]);
  };
  const [first, last = first] = points;
  const left = first && Math.min(first.x, last.x);
  const top = first && Math.min(first.y, last.y);
  const width = first && Math.abs(first.x - last.x);
  const height = first && Math.abs(first.y - last.y);
  const crop = size && width * size.width >= 16 && height * size.height >= 16 && {
    originX: Math.floor(left * size.width), originY: Math.floor(top * size.height),
    width: Math.floor(width * size.width), height: Math.floor(height * size.height),
  };
  const edit = async action => {
    setBusy(true);
    try {
      const photo = await editRecognitionPhoto(source, action, otherBytes);
      if (mounted.current) onDone(photo);
      else await releaseSource(photo);
    } catch (reason) {
      if (mounted.current) {
        setBusy(false);
        setError(reason.message === 'size' ? 'size' : 'invalid');
      }
    }
  };
  return <View style={styles.stack}>
    <Text style={{ color: colors.textColor }}>{copy(refine ? 'fragment_hint' : 'crop_hint')}</Text>
    {size && <Pressable accessibilityRole="button" accessibilityLabel={copy('crop_hint')}
      onLayout={event => setArea(event.nativeEvent.layout)} onPress={select}
      style={{ width: '100%', alignSelf: 'center', maxWidth: 420 * size.width / size.height, aspectRatio: size.width / size.height, overflow: 'hidden' }}>
      <Image pointerEvents="none" source={{ uri: source.uri }} style={StyleSheet.absoluteFill} resizeMode="contain" />
      {!!first && <View pointerEvents="none" style={[styles.selection, { left: left * 100 + '%', top: top * 100 + '%',
        width: width * 100 + '%', height: height * 100 + '%', borderColor: colors.accentColor }]} />}
    </Pressable>}
    {error && <Text accessibilityRole="alert" style={{ color: colors.dangerColor }}>{copy(error)}</Text>}
    <AppButton {...button} variant="primary" label={copy('crop_apply')} disabled={busy || !crop}
      loading={busy} onPress={() => edit({ crop })} />
    {!refine && <AppButton {...button} label={copy('rotate')} icon={ArrowClockwise} onPress={() => edit({ rotate: 90 })} />}
    <AppButton {...button} label={t('common.cancel', lang)} variant="ghost" onPress={onCancel} />
  </View>;
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  selection: { position: 'absolute', borderWidth: 3, minWidth: 8, minHeight: 8, backgroundColor: 'rgba(0,130,180,0.18)' },
});
