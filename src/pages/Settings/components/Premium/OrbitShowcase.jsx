import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { ArrowRight, LockSimple } from 'phosphor-react-native';
import { OrbitWordmark } from '../../../../components/ui/BrandIcons';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { t } from '../../../../utils/i18n';
import { FocusArt, OrbitFlight, WeeklyPlanArt } from './OrbitIllustrations';
import { OrbitPreview, PalettePreview, PictureShowcase } from './OrbitPreviews';

export const orbitColors = {
  buttonColor: '#8DEBD3', textOnButton: '#102825', hoverColor: '#FFFFFF22',
  accentColor: '#8DEBD3', accentTextColor: '#A9F4E2', textColor: '#FFFFFF',
  textColor2: '#D1DFDE', dangerColor: '#FFC2C0', radius: RADIUS.card,
};

export function OrbitHero({ wide, lang, children }) {
  return <LinearGradient colors={['#204446', '#15262E', '#181922']}
    start={wide ? { x: 1, y: 0 } : { x: 0.8, y: 0 }} end={wide ? { x: 0.2, y: 0.6 } : { x: 0.3, y: 0.8 }}
    style={[styles.hero, wide ? styles.banner : styles.compact]}>
    <View style={wide ? styles.panorama : styles.sky} pointerEvents="none"
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <OrbitFlight />
    </View>
    <View style={wide ? styles.wideOffer : styles.offer}>
      <View accessible accessibilityRole="header" accessibilityLabel={t('premium.title', lang)} style={styles.wordmark}>
        <OrbitWordmark width={wide ? 220 : 178} />
      </View>
      {children}
    </View>
  </LinearGradient>;
}

function BenefitCard({ wide, colors, children, label, desc, onPress, action, interactive = false }) {
  return <View style={[styles.card, wide && styles.column,
    { backgroundColor: colors.backgroundColor2, borderColor: colors.borderColor }]}>
    {interactive && children}
    <Pressable disabled={!onPress} onPress={onPress} accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={[label, desc, action].join('. ')}
      style={({ hovered, pressed }) => [styles.action, hovered && onPress && { backgroundColor: colors.hoverColor },
        pressed && onPress && styles.pressed]}>
      {!interactive && children}
      <View style={styles.body}>
        <Text style={[TYPE.title, { color: colors.textColor }]}>{label}</Text>
        <Text style={[TYPE.body, styles.description, { color: colors.textColor2 }]}>{desc}</Text>
        <View style={styles.link}>
          {!onPress && <LockSimple size={16} weight="bold" color={colors.textColor2} />}
          <Text style={[TYPE.label, styles.linkLabel, { color: onPress ? colors.textColor : colors.textColor2 }]}>{action}</Text>
          {onPress && <ArrowRight size={17} weight="bold" color={colors.textColor} />}
        </View>
      </View>
    </Pressable>
  </View>;
}

export function OrbitBenefits({ navigation, lang, colors, wide, isPremium }) {
  const [preset, setPreset] = useState('midnight');
  const copy = key => t('premium.' + key, lang);
  return <View style={styles.benefits}>
    <Text accessibilityRole="header" style={[styles.section, { color: colors.textColor }]}>{copy('features')}</Text>
    <View style={[styles.cards, wide && styles.row]}>
      <BenefitCard wide={wide} colors={colors} label={t('weekly_planner.title', lang)}
        desc={copy(isPremium ? 'plan_active' : 'plan_free')} action={copy('open_plan')}
        onPress={() => navigation.navigate('WeeklyPlanner')}>
        <OrbitPreview background="#FFD5B5"><WeeklyPlanArt /></OrbitPreview>
      </BenefitCard>
      <BenefitCard wide={wide} colors={colors} interactive label={copy('themes')} desc={copy('themes_hint')} action={copy('explore_themes')}
        onPress={() => navigation.navigate('Theme', { preset })}>
        <PalettePreview lang={lang} selected={preset} onSelect={setPreset} />
      </BenefitCard>
      <BenefitCard wide={wide} colors={colors} label={t('study.focus', lang)} desc={copy('focus_hint')}
        action={copy(isPremium ? 'open_focus' : 'orbit_only')}
        onPress={isPremium ? () => navigation.getParent().navigate('TasksTab', { study: 'focus' }) : undefined}>
        <OrbitPreview background="#9FDFD4"><FocusArt /></OrbitPreview>
      </BenefitCard>
    </View>
    <PictureShowcase lang={lang} colors={colors} wide={wide} />
  </View>;
}

const styles = StyleSheet.create({
  hero: { borderRadius: RADIUS.surface, overflow: 'hidden', alignItems: 'center' },
  compact: { paddingBottom: SPACE.xl },
  banner: { padding: 36, minHeight: 350, alignItems: 'flex-start', justifyContent: 'center' },
  panorama: { position: 'absolute', right: 0, width: '53%', height: '100%', maxHeight: 400 },
  sky: { width: '100%', height: 184, marginTop: SPACE.sm },
  offer: { alignItems: 'center', gap: SPACE.sm, width: '100%', maxWidth: 414 + 2 * SPACE.lg, paddingHorizontal: SPACE.lg },
  wideOffer: { alignItems: 'flex-start', gap: SPACE.sm, width: '49%', maxWidth: 414 },
  wordmark: { marginBottom: SPACE.xs },
  benefits: { marginVertical: SPACE.xl, gap: SPACE.md },
  section: { fontWeight: '800', fontSize: 22, lineHeight: 28, letterSpacing: -0.55 },
  cards: { flexDirection: 'column', gap: SPACE.lg },
  row: { flexDirection: 'row' },
  card: { overflow: 'hidden', borderRadius: RADIUS.surface, borderWidth: StyleSheet.hairlineWidth },
  column: { flex: 1 },
  action: { flexGrow: 1 },
  pressed: { opacity: 0.75 },
  body: { flexGrow: 1, gap: SPACE.sm, paddingHorizontal: SPACE.lg, paddingTop: SPACE.lg, paddingBottom: SPACE.sm },
  description: { flexGrow: 1 },
  link: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: 44 },
  linkLabel: { flexShrink: 1 },
});
