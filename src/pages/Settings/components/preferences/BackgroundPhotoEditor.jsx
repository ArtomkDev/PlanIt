import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ImageSquare, Trash } from 'phosphor-react-native';
import { StudyBackgroundImage, StudyLandscape } from '../../../../components/StudyBackground';
import AppSlider from '../../../../components/ui/AppSlider';
import AppSwitch from '../../../../components/ui/AppSwitch';
import SelectionButton from '../../../../components/ui/SelectionButton';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { useScheduleActions, useScheduleData } from '../../../../context/ScheduleProvider';
import { pickStudyBackground, readStudyBackground, saveStudyBackground } from '../../../../services/studyBackground';
import { triggerHaptic } from '../../../../utils/haptics';
import { t } from '../../../../utils/i18n';
import {
  resolveStudyBackground, screenStudyBackground, sharedStudyBackgroundLook, STUDY_BACKGROUND_OPACITY,
  STUDY_BACKGROUND_SATURATION, STUDY_BACKGROUND_SLOTS, STUDY_BACKGROUND_SOURCES,
} from '../../../../utils/studyBackground';
import { Choice, ChoicePanel } from './AppearanceChoice';

const slotLabels = {
  all: 'premium.photo_all', schedule: 'common.schedule', tasks: 'common.tasks',
  assistant: 'task_assistant.tab', settings: 'common.settings',
};
const WIDE_LAYOUT = 560;

const withScreen = (appearance, screen, value) => {
  const { [screen]: _previous, ...others } = appearance.screenBackgrounds ?? {};
  return { ...appearance, screenBackgrounds: value ? { ...others, [screen]: value } : others };
};

function LookSlider({ label, value, limits, mark, colors, onChange, onDone }) {
  // The slider works in percent; settings keep fractions.
  const percent = Math.round(value * 100);
  const resolve = raw => (mark && Math.abs(raw - mark) < 4 ? mark : Math.round(raw));
  return <View style={styles.slider}>
    <View style={styles.sliderHead}>
      <Text style={[TYPE.label, { color: colors.textColor }]}>{label}</Text>
      <Text style={[TYPE.label, styles.number, { color: colors.textColor2 }]}>{percent}%</Text>
    </View>
    <AppSlider value={percent} min={limits.min * 100} max={limits.max * 100} step={5} ticks={mark ? [mark] : undefined}
      resolveValue={resolve} onValueChange={next => onChange(next / 100)} onSlidingComplete={next => onDone(next / 100)}
      themeColors={colors} accessibilityLabel={label} hapticKey={'background-' + label} />
  </View>;
}

export default function BackgroundPhotoEditor({ colors, lang, guard }) {
  const { user, global } = useScheduleData();
  const { setGlobalDraft } = useScheduleActions();
  const uid = user?.uid;
  const appearance = global?.appearance;
  const copy = key => t('premium.' + key, lang);
  const [slot, setSlot] = useState('all');
  const [photos, setPhotos] = useState({});
  const [live, setLive] = useState(null);
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState(false);
  const [wide, setWide] = useState(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    if (uid) Promise.all(STUDY_BACKGROUND_SLOTS.map(key => readStudyBackground(uid, key))).then(values => {
      if (mounted.current) setPhotos(Object.fromEntries(STUDY_BACKGROUND_SLOTS.map((key, index) => [key, values[index]])));
    }).catch(() => { if (mounted.current) setError(true); });
    return () => { mounted.current = false; };
  }, [uid]);

  const shared = slot === 'all';
  const own = shared ? null : screenStudyBackground(appearance, slot);
  const shown = resolveStudyBackground(appearance, slot, colors.landscape);
  const look = own ?? sharedStudyBackgroundLook(appearance);
  const value = key => (live?.slot === slot && live.key === key ? live.value : look[key]);
  const preview = shown?.slot && photos[shown.slot];
  const landscape = !preview && shown?.landscape;
  const adjustable = (shared || !!own) && !!shown;

  const setAppearance = update => setGlobalDraft(previous => ({ ...previous, appearance: update(previous.appearance ?? {}) }));
  const run = async task => {
    if (!uid || busy) return;
    setBusy(true);
    setError(false);
    try {
      await task();
    } catch {
      if (mounted.current) setError(true);
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const store = async (key, uri) => {
    await saveStudyBackground(uid, key, uri);
    if (mounted.current) setPhotos(previous => ({ ...previous, [key]: uri }));
  };

  const choose = key => guard(() => run(async () => {
    setChoosing(true);
    try {
      const uri = await pickStudyBackground();
      if (!uri || !mounted.current) return;
      await store(key, uri);
      const background = Date.now();
      setAppearance(previous => key === 'all' ? { ...previous, background }
        : withScreen(previous, key, { ...screenStudyBackground(previous, key), source: 'own', background }));
    } finally {
      if (mounted.current) setChoosing(false);
    }
  }));
  const removeShared = () => guard(() => run(async () => {
    await store('all', null);
    setAppearance(previous => ({ ...previous, background: null }));
  }));
  // A screen's own photo is kept only while the screen uses it.
  const changeScreen = (key, next) => run(async () => {
    if (photos[key]) await store(key, null);
    setAppearance(previous => withScreen(previous, key, next && { ...screenStudyBackground(previous, key), ...next }));
  });
  const toggleSeparate = enabled => guard(() => {
    triggerHaptic('selection');
    changeScreen(slot, enabled && { source: 'shared', background: null, ...sharedStudyBackgroundLook(appearance) });
  });
  const changeSource = source => guard(() => {
    triggerHaptic('selection');
    if (source === 'own') choose(slot);
    else changeScreen(slot, { source, background: null });
  });
  const changeLook = (key, next) => guard(() => {
    setLive(null);
    setAppearance(previous => (slot === 'all'
      ? { ...previous, backgroundStyle: { ...sharedStudyBackgroundLook(previous), [key]: next } }
      : withScreen(previous, slot, { ...screenStudyBackground(previous, slot), [key]: next })));
  });
  const selectSlot = key => {
    triggerHaptic('selection');
    setLive(null);
    setSlot(key);
  };

  const separate = copy('photo_separate');
  return <View style={styles.section} onLayout={event => setWide(event.nativeEvent.layout.width >= WIDE_LAYOUT)}>
    <View accessibilityRole="radiogroup" accessibilityLabel={copy('photo_screen')} style={styles.slots}>
      {STUDY_BACKGROUND_SLOTS.map(key => {
        const checked = slot === key;
        const custom = !!appearance?.screenBackgrounds?.[key];
        const label = t(slotLabels[key], lang);
        return <SelectionButton key={key} accessibilityRole="radio" accessibilityState={{ checked, selected: checked }}
          aria-checked={checked} accessibilityLabel={custom ? label + ', ' + separate : label}
          onPress={() => { if (!checked) selectSlot(key); }}
          style={[styles.slot, {
            borderColor: checked ? colors.accentTextColor : colors.borderColor,
            backgroundColor: checked ? colors.accentSoft : colors.backgroundColor2,
          }]}>
          <Text numberOfLines={1} style={[TYPE.caption, { color: checked ? colors.accentTextColor : colors.textColor }]}>{label}</Text>
          {custom && <View style={[styles.dot, { backgroundColor: colors.accentColor }]} />}
        </SelectionButton>;
      })}
    </View>

    <View style={[styles.body, wide && styles.bodyWide]}>
      <View accessible={false} style={[styles.preview, wide && styles.previewWide, landscape && styles.landscapePreview,
        { backgroundColor: colors.backgroundColor, borderColor: colors.borderColor }]}>
        {preview || landscape ? <>
          {preview
            ? <StudyBackgroundImage uri={preview} opacity={value('opacity')} saturation={value('saturation')} />
            : <StudyLandscape name={landscape} opacity={value('opacity')} saturation={value('saturation')} />}
          <View style={[styles.sample, { backgroundColor: colors.backgroundColor2, borderColor: colors.borderColor }]}>
            <Text numberOfLines={1} style={[TYPE.subtitle, { color: colors.textColor }]}>{t('premium.sample_class', lang)}</Text>
            <Text numberOfLines={1} style={[TYPE.caption, { color: colors.textColor2 }]}>{t('premium.preview_task', lang)}</Text>
          </View>
        </> : <View style={styles.empty}>
          <ImageSquare size={28} color={colors.textColor2} />
          <Text style={[TYPE.caption, { color: colors.textColor2 }]}>{copy('photo_source_none')}</Text>
        </View>}
      </View>

      <View style={[styles.controls, wide && styles.controlsWide]}>
        {shared ? <SettingsGroup themeColors={colors}>
          <SettingsRow icon={ImageSquare} label={copy(photos.all ? 'photo_change' : 'photo')} themeColors={colors}
            disabled={busy} loading={choosing} onPress={() => choose('all')} />
          {!!appearance?.background && <SettingsRow icon={Trash} label={copy('no_photo')} themeColors={colors}
            showCaret={false} disabled={busy} onPress={removeShared} />}
        </SettingsGroup> : <SettingsGroup themeColors={colors}>
          <SettingsRow label={separate} themeColors={colors} showCaret={false} skipHaptic disabled={busy}
            accessibilityRole="switch" accessibilityState={{ checked: !!own, busy }} aria-checked={!!own}
            rightContentPointerEvents="none" onPress={() => toggleSeparate(!own)}
            rightContent={<AppSwitch accessibilityLabel={separate} value={!!own} onValueChange={toggleSeparate}
              themeColors={colors} interactive={false} />} />
          {(own?.source === 'own' || (own && choosing)) && <SettingsRow icon={ImageSquare} label={copy(photos[slot] ? 'photo_change' : 'photo')}
            themeColors={colors} disabled={busy} loading={choosing} onPress={() => choose(slot)} />}
        </SettingsGroup>}

        {(!!own || adjustable) && <ChoicePanel colors={colors}>
          {!!own && <Choice label={copy('photo_source')} values={STUDY_BACKGROUND_SOURCES} selected={own.source}
            option={key => copy('photo_source_' + key)} colors={colors} onSelect={changeSource} />}
          {adjustable && <>
            <LookSlider label={copy('photo_visibility')} value={value('opacity')} limits={STUDY_BACKGROUND_OPACITY}
              colors={colors} onChange={next => setLive({ slot, key: 'opacity', value: next })}
              onDone={next => changeLook('opacity', next)} />
            <LookSlider label={copy('photo_saturation')} value={value('saturation')} limits={STUDY_BACKGROUND_SATURATION}
              mark={100} colors={colors} onChange={next => setLive({ slot, key: 'saturation', value: next })}
              onDone={next => changeLook('saturation', next)} />
          </>}
        </ChoicePanel>}
      </View>
    </View>
    {error && <Text accessibilityRole="alert" style={[TYPE.caption, { color: colors.dangerColor }]}>{copy('photo_error')}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  section: { gap: SPACE.md },
  slots: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm },
  slot: { flexGrow: 1, minWidth: 96, minHeight: 40, paddingHorizontal: SPACE.md, borderWidth: 1,
    borderRadius: RADIUS.control, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: SPACE.xs },
  dot: { width: 6, height: 6, borderRadius: 3 },
  body: { gap: SPACE.md },
  bodyWide: { flexDirection: 'row', alignItems: 'flex-start' },
  preview: { height: 168, borderRadius: RADIUS.surface, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden',
    justifyContent: 'flex-end', padding: SPACE.lg },
  previewWide: { flex: 1, height: 260 },
  landscapePreview: { justifyContent: 'flex-start' },
  controls: { gap: SPACE.md },
  controlsWide: { flex: 1, minWidth: 0 },
  sample: { padding: SPACE.md, borderRadius: RADIUS.card, borderWidth: StyleSheet.hairlineWidth, gap: 2 },
  empty: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', gap: SPACE.xs },
  slider: { gap: SPACE.xs },
  sliderHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: SPACE.sm },
  number: { fontVariant: ['tabular-nums'] },
});
