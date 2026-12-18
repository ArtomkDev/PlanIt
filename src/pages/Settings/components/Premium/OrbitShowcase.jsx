import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { ArrowRight, CaretLeft, CaretRight, LockSimple } from 'phosphor-react-native';
import { OrbitWordmark } from '../../../../components/ui/BrandIcons';
import IconButton from '../../../../components/ui/IconButton';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { t } from '../../../../utils/i18n';
import { FocusPreview, PalettePreview, PlanPreview } from './OrbitPreviews';

const horizon = require('../../../../../assets/orbit/horizon.webp');
const compact = require('../../../../../assets/orbit/compact.webp');

export const orbitColors = {
  buttonColor: '#FFFFFF', textOnButton: '#0B1028', hoverColor: '#FFFFFF22',
  accentColor: '#FFFFFF', accentTextColor: '#D4DBFF', textColor: '#FFFFFF',
  textColor2: '#CED2E5', dangerColor: '#FFC2C0', radius: RADIUS.card,
};

export function OrbitHero({ wide, lang, children }) {
  return <View style={[styles.hero, wide ? styles.banner : styles.compact]}>
    <Image source={wide ? horizon : compact} accessible={false} contentFit="cover"
      contentPosition={wide ? { left: '64%', top: '50%' } : 'center'} style={wide ? styles.panorama : styles.sky} />
    <LinearGradient pointerEvents="none" style={wide ? styles.panorama : styles.sky}
      colors={wide ? ['#080A19', '#080A19C4', '#080A1900'] : ['#080A1900', '#080A1970', '#080A19']}
      locations={wide ? [0.2, 0.45, 0.68] : [0.4, 0.62, 0.92]} start={{ x: 0, y: 0 }}
      end={wide ? { x: 1, y: 0 } : { x: 0, y: 1 }} />
    <View style={[styles.offer, wide && styles.wideOffer]}>
      <View accessible accessibilityRole="header" accessibilityLabel={t('premium.title', lang)} style={styles.wordmark}>
        <OrbitWordmark width={wide ? 220 : 178} />
      </View>
      {children}
    </View>
  </View>;
}

function BenefitCard({ width, colors, children, label, desc, onPress, action, interactive = false }) {
  const Icon = onPress ? ArrowRight : LockSimple;
  const actionColor = onPress ? colors.accentTextColor : colors.textColor2;
  return <View style={[styles.card, width ? { width } : styles.column,
    width && Platform.OS === 'web' && { scrollSnapAlign: 'start' },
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
        <View style={[styles.link, !onPress && styles.locked]}>
          <Text style={[TYPE.label, styles.shrink, { color: actionColor }]}>{action}</Text>
          <Icon size={17} weight="bold" color={actionColor} />
        </View>
      </View>
    </Pressable>
  </View>;
}

export function OrbitBenefits({ navigation, lang, colors, width, wide, isPremium, reduceMotion }) {
  const scroll = useRef(null);
  const [index, setIndex] = useState(0);
  const [preset, setPreset] = useState('midnight');
  useEffect(() => { setIndex(0); }, [width]);
  const copy = key => t('premium.' + key, lang);
  const cardWidth = Math.min(width - SPACE.xxl, 372);
  const step = cardWidth + SPACE.md;
  const card = { width: wide ? undefined : cardWidth, colors };
  const items = [
    <BenefitCard key="plan" {...card} label={t('weekly_planner.title', lang)}
      desc={copy(isPremium ? 'plan_active' : 'plan_free')} action={copy('open_plan')}
      onPress={() => navigation.navigate('WeeklyPlanner')}>
      <PlanPreview lang={lang} narrow={wide && width < 790} />
    </BenefitCard>,
    <BenefitCard key="themes" interactive {...card} label={copy('themes')} desc={copy('themes_hint')} action={copy('explore_themes')}
      onPress={() => navigation.navigate('Theme', { preset })}>
      <PalettePreview lang={lang} selected={preset} onSelect={setPreset} />
    </BenefitCard>,
    <BenefitCard key="focus" {...card} label={t('study.focus', lang)} desc={copy('focus_hint')}
      action={copy(isPremium ? 'open_focus' : 'orbit_only')}
      onPress={isPremium ? () => navigation.getParent().navigate('TasksTab', { study: 'focus' }) : undefined}>
      <FocusPreview />
    </BenefitCard>,
  ];
  const trackPage = ({ nativeEvent }) => {
    const next = Math.round(nativeEvent.contentOffset.x / step);
    if (next !== index) setIndex(Math.max(0, Math.min(items.length - 1, next)));
  };
  const move = delta => scroll.current?.scrollTo({ x: (index + delta) * step, animated: !reduceMotion });
  return <View style={styles.benefits}>
    <View style={styles.heading}>
      <Text accessibilityRole="header" style={[styles.section, { color: colors.textColor }]}>{copy('features')}</Text>
      {!wide && <>
        <IconButton themeColors={colors} variant="tinted" size={36} icon={CaretLeft}
          accessibilityLabel={copy('previous_benefit')} disabled={index === 0} onPress={() => move(-1)} />
        <IconButton themeColors={colors} variant="tinted" size={36} icon={CaretRight}
          accessibilityLabel={copy('next_benefit')} disabled={index === items.length - 1} onPress={() => move(1)} />
      </>}
    </View>
    {wide ? <View style={styles.row}>{items}</View> :
      <ScrollView key={width} horizontal showsHorizontalScrollIndicator={false} ref={scroll} snapToInterval={step}
        decelerationRate="fast" scrollEventThrottle={32} onScroll={trackPage}
        style={Platform.OS === 'web' && { scrollSnapType: 'x mandatory' }}
        contentContainerStyle={[styles.row, { paddingRight: width - cardWidth }]}>
        {items}
      </ScrollView>}
  </View>;
}

const styles = StyleSheet.create({
  hero: { borderRadius: SPACE.xl, overflow: 'hidden', alignItems: 'center', backgroundColor: '#080A19' },
  compact: { paddingHorizontal: SPACE.lg, paddingTop: 128, paddingBottom: SPACE.xl },
  banner: { padding: 36, minHeight: 350, alignItems: 'flex-start', justifyContent: 'center' },
  panorama: { position: 'absolute', top: 0, right: 0, width: '100%', height: '100%' },
  sky: { position: 'absolute', top: 0, width: '100%', height: 210 },
  offer: { alignItems: 'center', gap: SPACE.sm, width: '100%', maxWidth: 414 },
  wideOffer: { width: '49%', alignItems: 'flex-start' },
  wordmark: { marginBottom: SPACE.sm },
  benefits: { marginTop: SPACE.xl, marginBottom: SPACE.xl, gap: SPACE.md },
  heading: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  section: { flex: 1, fontWeight: '800', fontSize: 22, lineHeight: 28, letterSpacing: -0.55 },
  row: { flexDirection: 'row', gap: SPACE.md },
  card: { overflow: 'hidden', borderRadius: RADIUS.surface, borderWidth: StyleSheet.hairlineWidth },
  column: { flex: 1 },
  action: { flexGrow: 1 },
  pressed: { opacity: 0.75 },
  body: { flexGrow: 1, gap: SPACE.xs, padding: SPACE.lg },
  description: { flexGrow: 1 },
  link: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, marginTop: SPACE.sm },
  locked: { flexDirection: 'row-reverse', justifyContent: 'flex-end' },
  shrink: { flexShrink: 1 },
});
