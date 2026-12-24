import React, { Children, useEffect, useRef, useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useActiveScreen, useBannerClocks } from '../../useBannerAnimation';
import { ArrowRight, LockSimple } from 'phosphor-react-native';
import { OrbitWordmark } from '../../../../components/ui/BrandIcons';
import PaginationDots from '../../../../components/ui/PaginationDots';
import { cloudRecognitionEnabled } from '../../../../config/scheduleRecognition';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { supportsAppIcons } from '../../../../services/appIconService';
import { taskAssistantEnabled } from '../../../../services/taskAssistantService';
import { t } from '../../../../utils/i18n';
import { OrbitArt } from './OrbitArt';
import OrbitFlight, { FLIGHT_CLOCKS } from './OrbitFlight';
import { OrbitSky, orbitSkyTop } from './OrbitIllustrations';
import { glassPack, IconPreview, OrbitPreview, PalettePreview, PictureOptions, PicturePreview, swatches, usePreviewCycle } from './OrbitPreviews';

export const orbitColors = {
  buttonColor: '#8DEBD3', textOnButton: '#102825', hoverColor: '#FFFFFF22',
  accentColor: '#8DEBD3', accentTextColor: '#A9F4E2', textColor: '#FFFFFF',
  textColor2: '#DEDCF6', dangerColor: '#FFC2C0', radius: RADIUS.card,
};

export function OrbitLogo({ wide, lang }) {
  return <View accessible accessibilityRole="header" accessibilityLabel={t('premium.title', lang)}>
    <OrbitWordmark width={wide ? 200 : 136} />
  </View>;
}

export function OrbitHero({ wide, lang, headerHeight, children, scrollRef, reduceMotion }) {
  const { clocks, bottom } = useBannerClocks(scrollRef, reduceMotion, FLIGHT_CLOCKS);
  const { height } = useWindowDimensions();
  const sky = <View style={StyleSheet.absoluteFill} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <OrbitSky wide={wide} />
  </View>;
  // Web attaches the layout observer on mount. Keep the poster distinct from the compact offer at the same index.
  const flight = <View key="flight" style={wide ? styles.panorama : styles.sky} pointerEvents="none"
    onLayout={({ nativeEvent: { layout } }) => { bottom.value = layout.y + layout.height; }}
    accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <OrbitFlight wide={wide} clock={clocks.flight} />
  </View>;
  if (wide) return <View style={styles.banner}>
    {sky}
    <View style={styles.wideOffer}>
      <OrbitLogo lang={lang} wide />
      {children}
    </View>
    {flight}
  </View>;

  return <View style={styles.compact}>
    {!!headerHeight && <View pointerEvents="none" style={[styles.skyExtension, { height }]} />}
    <View style={[styles.hero, { paddingTop: headerHeight || SPACE.xl }]}>
      {sky}
      {!headerHeight && <OrbitLogo lang={lang} />}
      {flight}
    </View>
    <View style={styles.offer}>{children}</View>
  </View>;
}

function BenefitCard({ colors, children, label, desc, onPress, action, controls }) {
  return <View style={[styles.card, { backgroundColor: colors.backgroundColor2, borderColor: colors.borderColor }]}>
    {children}
    <View style={styles.body}>
      <Text accessibilityRole="header" style={[TYPE.title, { color: colors.textColor }]}>{label}</Text>
      <Text style={[TYPE.body, styles.description, { color: colors.textColor2 }]}>{desc}</Text>
      {controls ?? <Pressable disabled={!onPress} onPress={onPress} accessibilityRole={onPress ? 'button' : 'text'}
        accessibilityLabel={action} style={({ hovered, pressed }) => [styles.link,
          { backgroundColor: hovered && onPress ? colors.hoverColor : colors.backgroundColor3 },
          pressed && styles.pressed]}>
        {!onPress && <LockSimple size={16} weight="bold" color={colors.textColor2} />}
        <Text style={[TYPE.label, styles.linkLabel, { color: onPress ? colors.textColor : colors.textColor2 }]}>{action}</Text>
        {onPress && <ArrowRight size={18} weight="bold" color={colors.accentTextColor} style={styles.arrow} />}
      </Pressable>}
    </View>
  </View>;
}

function BenefitSection({ title, colors, width, reduceMotion, sectionRef, children }) {
  const cards = Children.toArray(children);
  const scroll = useRef(null);
  const [active, setActive] = useState(0);
  const carousel = cards.length > 1 && width < 720;
  const cardWidth = Math.min(400, Math.round((width || 360) * 0.89));
  const interval = cardWidth + SPACE.md;
  const offset = useRef(0);
  const scrollX = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const x = offset.current * interval;
    scrollX.setValue(x);
    scroll.current?.scrollTo({ x, animated: false });
  }, [carousel, interval, scrollX]);

  function select(index) {
    if (index !== offset.current) {
      offset.current = index;
      setActive(index);
    }
  }

  return <View ref={sectionRef} collapsable={sectionRef ? false : undefined} style={carousel && styles.carouselSection}>
    <Text accessibilityRole="header" style={[styles.section, { color: colors.textColor }]}>{title}</Text>
    {carousel ? <>
      <Animated.ScrollView ref={scroll} horizontal showsHorizontalScrollIndicator={false}
        snapToInterval={interval} decelerationRate="fast" disableIntervalMomentum
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], {
          useNativeDriver: Platform.OS !== 'web',
          listener: ({ nativeEvent }) => {
            const index = Math.round(nativeEvent.contentOffset.x / interval);
            select(Math.max(0, Math.min(cards.length - 1, index)));
          },
        })}
        scrollEventThrottle={16} style={styles.carousel}
        contentContainerStyle={[styles.row, { paddingLeft: SPACE.lg, paddingRight: SPACE.lg + Math.max(0, width - cardWidth) }]}>
        {cards.map(card => <View key={card.key} style={[styles.slide, { width: cardWidth }]}>{card}</View>)}
      </Animated.ScrollView>
      <PaginationDots themeColors={colors} activeIndex={active} labels={cards.map(card => card.props.label)}
        position={!reduceMotion && scrollX.interpolate({ inputRange: [0, interval], outputRange: [0, 1] })}
        onSelect={index => {
          select(index);
          scroll.current?.scrollTo({ x: index * interval, animated: !reduceMotion });
        }} />
    </> : <View style={styles.row}>
      {cards.map(card => <View key={card.key} style={styles.column}>{card}</View>)}
    </View>}
  </View>;
}

function usePreviewRowVisible(frame, enabled) {
  const [visible, setVisible] = useState(false);
  const { height } = useWindowDimensions();
  useEffect(() => {
    const node = frame.current;
    if (!enabled || !node) {
      setVisible(false);
      return;
    }
    let stopped = false;
    if (typeof IntersectionObserver !== 'undefined') {
      const observer = new IntersectionObserver(entries => {
        if (!stopped) setVisible(entries[entries.length - 1].isIntersecting);
      });
      observer.observe(node);
      return () => {
        stopped = true;
        observer.disconnect();
      };
    }
    const measure = () => node.measureInWindow((_, y, width, rowHeight) => {
      if (!stopped) setVisible(width > 0 && rowHeight > 0 && y < height && y + rowHeight > 0);
    });
    measure();
    const timer = setInterval(measure, 600);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [enabled, frame, height]);
  return enabled && visible;
}

function StyleBenefits({ navigation, lang, isPremium, scanning, ...section }) {
  const active = useActiveScreen() && !scanning;
  const animate = !section.reduceMotion;
  const theme = usePreviewCycle(swatches, 'midnight', true);
  const { onSelect, ...picture } = usePreviewCycle(glassPack.pictures, glassPack.pictures[0]);
  // Horizontal paging changes which card is centered, not the lifetime of either clock.
  const sectionRef = useRef(null);
  const playing = usePreviewRowVisible(sectionRef, active && animate && !!(theme.advance || picture.advance));
  const { colors } = section;
  const copy = (key, params) => t('premium.' + key, lang, params);
  const pack = t('schedule.lesson_editor.picture_packs.' + glassPack.id, lang);
  return <BenefitSection {...section} sectionRef={sectionRef} title={copy('features')}>
    {supportsAppIcons && <BenefitCard colors={colors} label={copy('exclusive_app_icons')}
      desc={copy(Platform.OS === 'web' ? 'web_app_icon_packs' : 'app_icon_packs')}
      action={copy(isPremium ? 'change_icon' : 'preview_icons')} onPress={() => navigation.navigate('AppIcon')}>
      <IconPreview />
    </BenefitCard>}
    <BenefitCard colors={colors} label={copy('themes')} desc={copy('themes_hint')}
      action={copy('explore_themes')} onPress={() => navigation.navigate('Theme', { preset: theme.selected })}>
      <PalettePreview lang={lang} {...theme} animate={animate} playing={playing} />
    </BenefitCard>
    <BenefitCard colors={colors} label={copy('compare_pictures')} desc={copy('pictures_hint', { pack })}
      controls={<PictureOptions lang={lang} colors={colors} pack={pack} selected={picture.selected} onSelect={onSelect} />}>
      <PicturePreview lang={lang} {...picture} animate={animate} playing={playing} />
    </BenefitCard>
  </BenefitSection>;
}

export function OrbitBenefits({ navigation, lang, colors, width, isPremium, reduceMotion }) {
  const [scanning, setScanning] = useState(false);
  const ImportModal = scanning ? require('../../../../components/modals/ImportScheduleModal').default : null;
  const copy = (key, params) => t('premium.' + key, lang, params);
  const section = { colors, width, reduceMotion };
  const studyAction = study => () => navigation.getParent().navigate('TasksTab', { study });
  return <View style={styles.benefits}>
    <BenefitSection {...section} title={copy('planning_section')}>
      <BenefitCard colors={colors} label={t('weekly_planner.title', lang)}
        desc={copy(isPremium ? 'plan_active' : 'plan_free')} action={copy('open_plan')}
        onPress={() => navigation.navigate('WeeklyPlanner')}>
        <OrbitPreview gradient={['#FF97AA', '#FFDBA1']}><OrbitArt name="plan" /></OrbitPreview>
      </BenefitCard>
      <BenefitCard colors={colors} label={t('study.focus', lang)} desc={copy('focus_hint')}
        action={copy('open_focus')} onPress={studyAction('focus')}>
        <OrbitPreview gradient={['#5FC8CA', '#C1F5BA']}><OrbitArt name="focus" /></OrbitPreview>
      </BenefitCard>
      <BenefitCard colors={colors} label={t('study.report', lang)} desc={copy('report_hint')}
        action={copy('open_report')} onPress={studyAction('report')}>
        <OrbitPreview gradient={['#8984EF', '#E4BAFA']}><OrbitArt name="report" /></OrbitPreview>
      </BenefitCard>
    </BenefitSection>
    <BenefitSection {...section} title={copy(taskAssistantEnabled || cloudRecognitionEnabled ? 'files_ai_section' : 'files_section')}>
      <BenefitCard colors={colors} label={copy('storage')} desc={copy('storage_limit')}
        action={copy('open_files')} onPress={() => navigation.navigate('FileLibrary')}>
        <OrbitPreview gradient={['#70ACFF', '#ACEDFF']}><OrbitArt name="cloud" /></OrbitPreview>
      </BenefitCard>
      {taskAssistantEnabled && <BenefitCard colors={colors} label={copy('assistant_title')}
        desc={copy('assistant_hint')} action={copy('open_assistant')}
        onPress={() => navigation.getParent().navigate('AssistantTab')}>
        <OrbitPreview gradient={['#AA8AF9', '#FABEEA']}><OrbitArt name="assistant" /></OrbitPreview>
      </BenefitCard>}
      {cloudRecognitionEnabled && <BenefitCard colors={colors} label={copy('scan_title')}
        desc={copy('scan_hint')} action={copy('open_scan')} onPress={() => setScanning(true)}>
        <OrbitPreview gradient={['#40BEB6', '#B7EFEC']}><OrbitArt name="scan" /></OrbitPreview>
      </BenefitCard>}
    </BenefitSection>
    <StyleBenefits {...section} navigation={navigation} lang={lang} isPremium={isPremium} scanning={scanning} />
    {ImportModal && <ImportModal visible initialRecognition onClose={() => setScanning(false)} />}
  </View>;
}

const styles = StyleSheet.create({
  hero: { width: '100%', overflow: 'hidden', alignItems: 'center' },
  compact: { marginHorizontal: -SPACE.lg, alignItems: 'center' },
  skyExtension: { position: 'absolute', bottom: '100%', left: 0, right: 0, backgroundColor: orbitSkyTop },
  banner: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 288,
    marginTop: -20, // Remove the gap below the SettingsScreenLayout header.
    marginHorizontal: -SPACE.lg, paddingLeft: '5%', paddingRight: '2%', paddingBottom: SPACE.xl,
    overflow: 'hidden',
  },
  panorama: { width: Platform.OS === 'web' ? '49%' : '52%', aspectRatio: 360 / 218, maxHeight: 370 },
  sky: { width: '100%', aspectRatio: 2.1, maxHeight: 240 },
  offer: { alignItems: 'center', gap: SPACE.sm, width: '100%', maxWidth: 414 + 2 * SPACE.lg, paddingHorizontal: SPACE.lg },
  wideOffer: {
    alignItems: 'flex-start', gap: SPACE.sm,
    ...(Platform.OS === 'web'
      ? { width: '50%', maxWidth: 460, marginVertical: SPACE.lg }
      : { width: '46%', maxWidth: 414, marginVertical: SPACE.xxl }),
  },
  benefits: { marginVertical: SPACE.xl, gap: SPACE.xl },
  section: { fontWeight: '800', fontSize: 22, lineHeight: 28, letterSpacing: -0.55, marginBottom: SPACE.md },
  row: { flexDirection: 'row', gap: SPACE.md },
  carouselSection: { marginBottom: -SPACE.lg },
  carousel: {
    marginHorizontal: -SPACE.lg,
    ...(Platform.OS === 'web' && { scrollSnapType: 'x mandatory', scrollPaddingLeft: SPACE.lg }),
  },
  slide: Platform.OS === 'web' ? { scrollSnapAlign: 'start' } : {},
  column: { flex: 1, maxWidth: 460 },
  card: { flexGrow: 1, overflow: 'hidden', borderRadius: RADIUS.surface, borderWidth: StyleSheet.hairlineWidth },
  pressed: { opacity: 0.75 },
  body: { flexGrow: 1, gap: SPACE.sm, padding: SPACE.lg },
  description: { flexGrow: 1, marginBottom: SPACE.sm },
  link: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: SPACE.sm, minHeight: 44,
    borderRadius: RADIUS.button, paddingHorizontal: SPACE.xxl, paddingVertical: SPACE.sm },
  arrow: { position: 'absolute', right: SPACE.md },
  linkLabel: { flexShrink: 1, textAlign: 'center' },
});
