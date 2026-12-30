import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { createAnimatedComponent, useAnimatedProps } from 'react-native-reanimated';
import { LinearGradient, Stop } from 'react-native-svg';
import tinycolor from 'tinycolor2';
import { OrbitWordmark } from '../../../../../components/ui/BrandIcons';
import { LinearGradient as BadgeGradient } from 'expo-linear-gradient';
import { TYPE } from '../../../../../config/uiTokens';
import useReducedMotionPreference from '../../../../../hooks/useReducedMotionPreference';
import { useAccountAccess } from '../../../AccountAccessContext';
import { useBannerAnimation } from '../../../useBannerAnimation';
import { getLocale, t } from '../../../../../utils/i18n';
import { avatarGradient } from './avatarColor';

const AnimatedGradient = createAnimatedComponent(LinearGradient);

export default function PremiumBadge({ lang, themeColors, color, scrollRef }) {
  const { account, isPremium, offlineUntil } = useAccountAccess();
  const until = account?.premiumUntil;
  if (offlineUntil > Date.now()) return <Text style={[styles.offline, { color: themeColors.textColor2 }]}>
    {t('premium.offline_until', lang, { time: new Date(offlineUntil).toLocaleString(getLocale(lang)) })}
  </Text>;
  const checking = isPremium && !account;
  if (!checking && until !== 'lifetime' && !(Number.isSafeInteger(until) && until > Date.now())) return null;
  const term = checking ? t('premium.checking_access', lang)
    : until === 'lifetime' ? t('settings.account_settings.premium_lifetime', lang)
    : account.savedOrbitDays > 0 && account.subscriptionUntil > Date.now()
      ? t('premium.saved_days', lang, { count: account.savedOrbitDays })
      : t('settings.account_settings.premium_until', lang, {
        time: new Date(until).toLocaleString(getLocale(lang), { dateStyle: 'medium', timeStyle: 'short' }),
      });
  return <ActiveBadge term={term} lang={lang} color={color} scrollRef={scrollRef} />;
}

function ActiveBadge({ term, lang, color, scrollRef }) {
  const reduced = useReducedMotionPreference();
  const { progress, bottom } = useBannerAnimation(scrollRef, reduced, 4800);
  const gradient = avatarGradient(color);
  const [left, highlight, right] = gradient;
  const background = gradient.map(color => tinycolor.mix('#090D21', color, 14).toHexString());
  // The outer thirds repeat the avatar gradient so the sweep loops without a color jump.
  const sweep = useAnimatedProps(() => {
    const shift = (progress.value % 1) * 200;
    return { x1: `${shift - 200}%`, x2: `${shift + 100}%` };
  });
  return (
    <BadgeGradient accessibilityLiveRegion="polite" style={styles.rim} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} colors={gradient}
      onLayout={({ nativeEvent: { layout } }) => { bottom.value = layout.y + layout.height; }}>
      <BadgeGradient style={styles.badge} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} colors={background}>
        <View accessible accessibilityLabel={t('settings.account_settings.premium', lang)}>
          <OrbitWordmark width={84} renderGradient={id => (
            <AnimatedGradient id={id} animatedProps={sweep} y1="0%" y2="0%">
              <Stop offset={0} stopColor={left} />
              <Stop offset={1 / 6} stopColor={highlight} />
              <Stop offset={2 / 6} stopColor={right} />
              <Stop offset={0.44} stopColor={right} />
              <Stop offset={0.5} stopColor="#FFFFFF" />
              <Stop offset={0.56} stopColor={left} />
              <Stop offset={4 / 6} stopColor={left} />
              <Stop offset={5 / 6} stopColor={highlight} />
              <Stop offset={1} stopColor={right} />
            </AnimatedGradient>
          )} />
        </View>
        <View style={styles.divider} />
        <Text style={styles.term}>{term}</Text>
      </BadgeGradient>
    </BadgeGradient>
  );
}

const styles = StyleSheet.create({
  rim: { marginTop: 16, maxWidth: '100%', padding: 2, borderRadius: 22, overflow: 'hidden' },
  badge: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 12, paddingVertical: 9, borderRadius: 20, overflow: 'hidden',
  },
  divider: { width: 1, height: 16, backgroundColor: '#FFFFFF45' },
  term: { ...TYPE.caption, flexShrink: 1, minWidth: 0, textAlign: 'center', color: '#F4F2FF' },
  offline: { ...TYPE.caption, marginTop: 12, textAlign: 'center' },
});
