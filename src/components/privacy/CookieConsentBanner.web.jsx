import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { ArrowRight, Cookie } from 'phosphor-react-native';

import AppButton from '../ui/AppButton';
import CloseButton from '../ui/CloseButton';
import DialogCard, { DialogScrim, getDialogMotionStyle } from '../ui/DialogCard';
import { DURATION, EXIT_DURATION } from '../../config/motion';
import { RADIUS, SHADOW, SURFACE } from '../../config/uiTokens';
import usePresence from '../../hooks/usePresence';
import useReducedMotionPreference from '../../hooks/useReducedMotionPreference';
import {
  readCookieConsent,
  saveCookieConsent,
  subscribeToCookieConsent,
  subscribeToCookiePreferenceRequests,
} from '../../services/cookieConsentService';
import { t } from '../../utils/i18n';
import { getLegalDocumentBrowserUrl } from '../../utils/legalDocumentLinks';

// planitflow.com palette: the banner looks the same in the web app and on the website.
const PALETTE = {
  light: {
    surface: '#ffffff',
    surfaceMuted: '#f5f5f8',
    text: '#18181b',
    muted: '#515866',
    border: '#dfe1e8',
    borderStrong: '#c9cdd7',
    brand: '#f45b8a',
    brandStrong: '#b92f60',
    brandSoft: '#fbe7ee',
  },
  dark: {
    surface: '#18181b',
    surfaceMuted: '#27272a',
    text: '#fafafa',
    muted: '#b4b4bf',
    border: '#27272a',
    borderStrong: '#3f3f46',
    brand: '#3ef7d2',
    brandStrong: '#82ffe6',
    brandSoft: '#0d332e',
  },
};

const SCRIM_COLOR = `rgba(0, 0, 0, ${SURFACE.scrimOpacity})`;

// The shared buttons read their colors from an app theme; this gives them the website palette instead.
const getButtonTheme = (palette) => ({
  backgroundColor3: palette.surfaceMuted,
  textColor: palette.text,
  textColor2: palette.muted,
  hoverColor: `${palette.text}0F`,
});

function ConsentCategory({ title, description, badge, isBadgeActive, palette, isLast }) {
  return (
    <View style={[styles.category, !isLast && { borderBottomWidth: 1, borderBottomColor: palette.borderStrong }]}>
      <View style={styles.categoryText}>
        <Text style={[styles.categoryTitle, { color: palette.text }]}>{title}</Text>
        <Text style={[styles.categoryDescription, { color: palette.muted }]}>{description}</Text>
      </View>
      <Text
        style={[
          styles.badge,
          isBadgeActive
            ? { backgroundColor: palette.brandSoft, color: palette.brandStrong, borderColor: palette.brandSoft }
            : { color: palette.muted, borderColor: palette.borderStrong },
        ]}
      >
        {badge}
      </Text>
    </View>
  );
}

export default function CookieConsentBanner({ lang = 'en', isDark = false }) {
  const { width } = useWindowDimensions();
  const palette = isDark ? PALETTE.dark : PALETTE.light;
  const [consent, setConsent] = useState(() => readCookieConsent());
  const [isPreferenceEditorOpen, setIsPreferenceEditorOpen] = useState(false);
  const appearance = useRef(new Animated.Value(0)).current;
  const reduceMotion = useReducedMotionPreference();
  // Stays mounted until the dialog has faded out, so the banner returns only after it is gone.
  const preferences = usePresence(isPreferenceEditorOpen, {
    enterDuration: DURATION.slow,
    exitDuration: EXIT_DURATION.slow,
    reduceMotion,
  });
  const buttonTheme = useMemo(() => getButtonTheme(palette), [palette]);
  const isWide = width >= 640;
  const showBanner = !consent && !preferences.mounted;

  useEffect(() => {
    const unsubscribeConsent = subscribeToCookieConsent((nextConsent) => {
      setConsent(nextConsent);
    });
    const unsubscribePreferences = subscribeToCookiePreferenceRequests(() => {
      setIsPreferenceEditorOpen(true);
    });

    return () => {
      unsubscribeConsent();
      unsubscribePreferences();
    };
  }, []);

  useEffect(() => {
    if (!showBanner) {
      appearance.setValue(0);
      return undefined;
    }

    let animation;
    let isActive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((reduceMotion) => {
      if (!isActive) return;
      animation = Animated.timing(appearance, {
        toValue: 1,
        duration: reduceMotion ? 0 : 220,
        useNativeDriver: false,
      });
      animation.start();
    });

    return () => {
      isActive = false;
      animation?.stop();
    };
  }, [appearance, showBanner]);

  const closePreferences = () => setIsPreferenceEditorOpen(false);

  const chooseAnalytics = (status) => {
    const nextConsent = saveCookieConsent(status);
    setConsent(nextConsent);
    closePreferences();
  };

  if (!showBanner && !preferences.mounted) return null;

  const title = t('cookie_consent.title', lang);
  const analyticsBadge = !consent
    ? t('cookie_consent.analytics_optional', lang)
    : t(consent.analytics === 'granted' ? 'cookie_consent.analytics_on' : 'cookie_consent.analytics_off', lang);
  const surfaceStyle = { backgroundColor: palette.surface, borderColor: palette.border };

  const content = (
    <>
      <View style={styles.header}>
        <View style={[styles.iconTile, { backgroundColor: palette.brandSoft }]}>
          <Cookie size={24} weight="duotone" color={palette.brand} />
        </View>
        <Text style={[styles.title, { color: palette.text }]} accessibilityRole="header" aria-level={2}>
          {title}
        </Text>
        {preferences.mounted && (
          <CloseButton
            themeColors={buttonTheme}
            iconColor={palette.muted}
            accessibilityLabel={t('cookie_consent.close', lang)}
            onPress={closePreferences}
            style={styles.closeButton}
          />
        )}
      </View>

      <Text style={[styles.description, { color: palette.muted }]}>
        {t('cookie_consent.description', lang)}
      </Text>

      {/* The first-visit banner stays short; the categories are listed when the choice is reviewed from Settings. */}
      {preferences.mounted && <View style={[styles.categories, { backgroundColor: palette.surfaceMuted, borderColor: palette.border }]}>
        <ConsentCategory
          title={t('cookie_consent.necessary_title', lang)}
          description={t('cookie_consent.necessary_desc', lang)}
          badge={t('cookie_consent.necessary_badge', lang)}
          isBadgeActive
          palette={palette}
        />
        <ConsentCategory
          title={t('cookie_consent.analytics_title', lang)}
          description={t('cookie_consent.analytics_desc', lang)}
          badge={analyticsBadge}
          isBadgeActive={consent?.analytics === 'granted'}
          palette={palette}
          isLast
        />
      </View>}

      <View style={styles.actions}>
        {[
          { status: 'denied', label: t('cookie_consent.reject', lang) },
          { status: 'granted', label: t('cookie_consent.accept', lang) },
        ].map(({ status, label }) => (
          <AppButton
            key={status}
            label={label}
            variant="secondary"
            themeColors={buttonTheme}
            style={[styles.choiceButton, { borderColor: palette.borderStrong }]}
            onPress={() => chooseAnalytics(status)}
          />
        ))}
      </View>

      <Pressable
        onPress={() => Linking.openURL(getLegalDocumentBrowserUrl('cookies', lang))}
        style={styles.policyLink}
        accessibilityRole="link"
      >
        {({ hovered }) => {
          const color = hovered ? palette.brandStrong : palette.muted;
          return (
            <>
              <Text style={[styles.policyLinkText, { color }]}>{t('cookie_consent.read_policy', lang)}</Text>
              <ArrowRight size={14} weight="bold" color={color} />
            </>
          );
        }}
      </Pressable>
    </>
  );

  if (preferences.mounted) {
    return (
      <Modal transparent visible animationType="none" onRequestClose={closePreferences} aria-label={title}>
        <View style={styles.dialogLayout}>
          <DialogScrim progress={preferences.progress} color={SCRIM_COLOR} onPress={closePreferences} />
          <DialogCard
            as={Animated.View}
            surface
            wide={false}
            style={[styles.card, styles.dialog, surfaceStyle, getDialogMotionStyle(preferences.progress, reduceMotion)]}
          >
            {content}
          </DialogCard>
        </View>
      </Modal>
    );
  }

  return (
    <Animated.View
      style={[
        styles.card,
        styles.banner,
        isWide ? styles.bannerWide : styles.bannerNarrow,
        surfaceStyle,
        {
          opacity: appearance,
          transform: [{ translateY: appearance.interpolate({ inputRange: [0, 1], outputRange: [24, 0] }) }],
        },
      ]}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
    >
      {content}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    maxHeight: 'calc(100dvh - 32px)',
    overflowY: 'auto',
    padding: 20,
  },
  banner: {
    position: 'fixed',
    zIndex: 10000,
    borderRadius: RADIUS.surface,
    borderWidth: StyleSheet.hairlineWidth,
    boxShadow: SHADOW.popover.web,
  },
  dialogLayout: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  dialog: { width: '100%', maxWidth: SURFACE.dialogWidth.sm, overscrollBehavior: 'contain' },
  bannerWide: {
    left: 20,
    bottom: 20,
    width: SURFACE.popoverWidth.md,
  },
  bannerNarrow: {
    left: 16,
    right: 16,
    bottom: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconTile: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    flex: 1,
    fontSize: 18,
    lineHeight: 23,
    fontWeight: '900',
    letterSpacing: -0.4,
  },
  // The 44px button reaches into the card padding so its icon keeps the position the smaller one had.
  closeButton: { marginRight: -10 },
  description: {
    marginTop: 12,
    fontSize: 14,
    lineHeight: 22,
  },
  categories: {
    marginTop: 16,
    paddingHorizontal: 14,
    borderRadius: RADIUS.card,
    borderWidth: 1,
  },
  category: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
  },
  categoryText: {
    flex: 1,
    minWidth: 0,
  },
  categoryTitle: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
  },
  categoryDescription: {
    fontSize: 13,
    lineHeight: 18,
  },
  badge: {
    flexShrink: 0,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '700',
  },
  actions: {
    marginTop: 16,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  // The border keeps the muted fill readable on the white card of the website palette. Labels that do not fit
  // side by side put the buttons on separate lines.
  choiceButton: {
    flexGrow: 1,
    paddingHorizontal: 12,
    borderWidth: 1,
  },
  policyLink: {
    alignSelf: 'flex-start',
    minHeight: 36,
    marginTop: 8,
    marginBottom: -8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  policyLinkText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
