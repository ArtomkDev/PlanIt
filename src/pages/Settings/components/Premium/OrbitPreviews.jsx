import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { BookOpen, CalendarBlank, Check, CheckCircle, Timer } from 'phosphor-react-native';
import Svg, { Circle } from 'react-native-svg';
import SelectionButton from '../../../../components/ui/SelectionButton';
import { premiumThemes } from '../../../../config/themes';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { useTimeFormat } from '../../../../context/TimeFormatContext';
import { t } from '../../../../utils/i18n';

export function PlanPreview({ lang, narrow }) {
  const clock = useTimeFormat();
  const timeWidth = clock.is24Hour ? 43 : 60;
  return <LinearGradient colors={['#141733', '#272651', '#5D58AB']} start={{ x: 0, y: 0 }}
    end={{ x: 1, y: 1 }} style={styles.stage} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <View style={styles.timeline}>
      <View style={[styles.track, { left: timeWidth + 12 }]} />
      <View style={styles.slot}>
        <Text style={[styles.time, { width: timeWidth }]}>{clock.time('14:00')}</Text>
        <View style={[styles.dot, { backgroundColor: '#ADA8FF' }]} />
        <View style={[styles.block, { backgroundColor: '#C7C3FF' }]}>
          {!narrow && clock.is24Hour && <BookOpen size={18} color="#272451" weight="bold" />}
          <Text style={[styles.name, { color: '#272451' }]}>{t('premium.sample_class', lang)}</Text>
        </View>
      </View>
      <View style={styles.slot}>
        <Text style={[styles.time, { width: timeWidth }]}>{clock.time('15:30')}</Text>
        <View style={[styles.dot, { backgroundColor: '#80EDD6' }]} />
        <View style={[styles.block, { backgroundColor: '#9FF2DD' }]}>
          {!narrow && clock.is24Hour && <CheckCircle size={18} color="#103A36" weight="bold" />}
          <Text style={[styles.name, { color: '#103A36' }]}>{t('premium.sample_task', lang)}</Text>
        </View>
      </View>
    </View>
  </LinearGradient>;
}

const swatches = ['sakura', 'linen', 'lagoon', 'pine', 'midnight'];

export function PalettePreview({ lang, selected, onSelect }) {
  const { accent, surface } = premiumThemes[selected];
  return <View style={[styles.stage, { backgroundColor: surface.backgroundColor3 }]}>
    <View style={[styles.sample, { backgroundColor: surface.backgroundColor2, borderColor: surface.borderColor }]}>
      <View style={styles.sampleHeading}>
        <CalendarBlank size={18} weight="fill" color={accent} />
        <Text accessibilityLiveRegion="polite" style={[TYPE.label, { color: accent }]}>{t('premium.' + selected, lang)}</Text>
      </View>
      <Text style={[TYPE.label, { color: surface.textColor }]}>{t('premium.preview_class', lang)}</Text>
    </View>
    <View style={[styles.strip, { backgroundColor: surface.backgroundColor2 }]}>
      {swatches.map(id => <SelectionButton key={id} accessibilityRole="radio"
        accessibilityState={{ checked: id === selected }} accessibilityLabel={t('premium.' + id, lang)}
        onPress={() => onSelect(id)} style={styles.target}>
        <View style={[styles.swatch, { backgroundColor: premiumThemes[id].accent }, id === selected && { borderColor: surface.textColor }]}>
          {id === selected && <Check size={15} color={surface.backgroundColor2} weight="bold" />}
        </View>
      </SelectionButton>)}
    </View>
  </View>;
}

export function FocusPreview() {
  return <LinearGradient colors={['#10192F', '#12395B', '#208599']} start={{ x: 0.2, y: 0 }} end={{ x: 1, y: 1 }}
    style={styles.stage} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <View style={styles.dial}>
      <Svg width={144} height={144} viewBox="0 0 144 144" style={StyleSheet.absoluteFill}>
        <Circle cx={72} cy={72} r={68} stroke="#B9F5FF" strokeWidth={5} strokeDasharray="1.5 5.62" opacity={0.45} fill="none" />
        <Circle cx={72} cy={72} r={58} stroke="#FFFFFF" strokeWidth={5} opacity={0.15} fill="none" />
        <Circle cx={72} cy={72} r={58} stroke="#94F4FF" strokeWidth={5} strokeLinecap="round"
          strokeDasharray="273.3 364.5" transform="rotate(-90 72 72)" fill="none" />
        <Circle cx={14} cy={72} r={5} fill="#FFFFFF" />
      </Svg>
      <Timer color="#A4F5FF" size={18} weight="bold" />
      <Text style={styles.countdown}>18:45</Text>
    </View>
  </LinearGradient>;
}

const styles = StyleSheet.create({
  stage: { minHeight: 170, alignItems: 'center', justifyContent: 'center', padding: SPACE.md, gap: SPACE.md },
  timeline: { width: '100%', maxWidth: 252, gap: SPACE.md },
  track: { position: 'absolute', top: '20%', bottom: '20%', width: 1, backgroundColor: '#B6AAF990' },
  slot: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  time: { ...TYPE.caption, fontVariant: ['tabular-nums'], color: '#E7E8FF' },
  dot: { height: 9, width: 9, borderRadius: 5 },
  block: { alignItems: 'center', flexDirection: 'row', flex: 1, gap: SPACE.sm, paddingHorizontal: SPACE.sm, paddingVertical: SPACE.md, borderRadius: RADIUS.control },
  name: { ...TYPE.caption, fontWeight: '600', flexShrink: 1 },
  sample: { width: '100%', maxWidth: 226, borderRadius: RADIUS.card, padding: SPACE.md, gap: SPACE.xs, borderWidth: 1 },
  sampleHeading: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
  strip: { flexDirection: 'row', borderRadius: RADIUS.pill, width: '100%', maxWidth: 226, paddingHorizontal: 2 },
  target: { flex: 1, height: 44, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: 'transparent',
    alignItems: 'center', justifyContent: 'center' },
  dial: { width: 144, height: 144, justifyContent: 'center', alignItems: 'center', gap: SPACE.xs },
  countdown: { fontVariant: ['tabular-nums'], color: '#FFFFFF', fontSize: 32, fontWeight: '600', letterSpacing: -1.3 },
});
