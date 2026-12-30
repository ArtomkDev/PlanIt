import React, { useSyncExternalStore } from 'react';
import { View, Text, StyleSheet, Linking, Share, Platform } from 'react-native';
import { 
  Certificate, ChartBar, Cookie, EnvelopeSimple, FileText, Globe, Heart, IdentificationCard, ShareNetwork,
  ShieldCheck, Star, Trash,
} from 'phosphor-react-native';
import * as Device from 'expo-device';
import { useNavigation } from '@react-navigation/native';

import SettingsScreenLayout from '../../../layouts/SettingsScreenLayout';
import { useSettingsPresentation } from '../../../layouts/SettingsPresentationContext';
import { useScheduleData } from '../../../context/ScheduleProvider';
import { useAppDialog } from '../../../context/AppDialogContext';
import themes from '../../../config/themes';
import { WEBSITE_URL } from '../../../config/website.cjs';
import { createSupportEmailLink } from '../../../config/support';
import { DONATION_OPTIONS } from '../../../config/donation';
import { APP_STORE_REVIEW_URL, GOOGLE_PLAY_URL } from '../../../config/storeLinks.cjs';
import { t } from '../../../utils/i18n';
import { getLegalDocumentBrowserUrl } from '../../../utils/legalDocumentLinks';
import { mobileAnalytics } from '../../../utils/analytics/analytics';
import { APP_NAME, APP_VERSION_LABEL, PLATFORM_NAME } from '../../../utils/appInfo';

import SettingsGroup from '../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../components/ui/SettingsKit/SettingsRow';
import AppSwitch from '../../../components/ui/AppSwitch';
import PlanItWordmark from '../../../components/ui/PlanItWordmark';

const STORE_REVIEW_URL = Platform.select({ android: GOOGLE_PLAY_URL, ios: APP_STORE_REVIEW_URL });
const SUPPORT_EMAIL_BODY = `\n\n${[APP_NAME, APP_VERSION_LABEL, PLATFORM_NAME, Device.osVersion].filter(Boolean).join(' ')}`;

function AnalyticsSetting({ lang, themeColors }) {
  const dialog = useAppDialog();
  const status = useSyncExternalStore(mobileAnalytics.subscribe, mobileAnalytics.getStatus);
  const enabled = status === 'on';
  const failed = status === 'error';
  const description = t(failed ? 'settings.about_screen.analytics_retry' : 'settings.about_screen.analytics_desc', lang);

  const changeConsent = async () => {
    try {
      await mobileAnalytics.setEnabled(status === 'off');
    } catch {
      dialog.alert({
        title: t('common.error', lang),
        message: t('settings.about_screen.analytics_failed', lang),
      });
    }
  };

  return (
    <SettingsRow
      label={t('settings.about_screen.analytics', lang)}
      desc={description}
      icon={ChartBar}
      themeColors={themeColors}
      onPress={changeConsent}
      loading={status === 'loading' || status === 'saving'}
      accessibilityHint={description}
      accessibilityRole={failed ? 'button' : 'switch'}
      accessibilityState={failed ? undefined : { checked: enabled }}
      showCaret={false}
      rightContentPointerEvents="none"
      rightContent={!failed && <AppSwitch interactive={false} themeColors={themeColors} value={enabled} onValueChange={changeConsent} />}
    />
  );
}

export default function AboutApp() {
  const { embedded } = useSettingsPresentation();
  const { lang, global } = useScheduleData();
  const dialog = useAppDialog();
  const navigation = useNavigation();
  const theme = global?.theme || ['light', 'blue'];
  const [mode, accent] = theme;
  const themeColors = themes.getColors(mode, accent);

  const openLink = (url) => Linking.openURL(url).catch(() => {
    dialog.alert({ title: t('common.error', lang), message: t('settings.about_screen.link_open_failed', lang) });
  });

  // Linking.openURL on web sends the app origin as Referer, which Monobank's payment page rejects; the website opens it without one.
  const openDonation = (url) => {
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const openLegalDocument = (documentType) => {
    navigation.navigate('LegalDocument', { documentType });
  };

  const canShare = Platform.OS !== 'web' || typeof navigator?.share === 'function';

  const handleShare = async () => {
    try {
      await Share.share({
        message: t('settings.about_screen.share_message', lang, { appName: APP_NAME, url: WEBSITE_URL }),
        url: WEBSITE_URL,
      });
    } catch (error) {
      if (error?.name !== 'AbortError') {
        dialog.alert({ title: t('common.error', lang), message: t('common.action_failed', lang) });
      }
    }
  };

  return (
    <SettingsScreenLayout title={t('settings.sections.about', lang)}>
      <View style={styles.container}>
        
        {/* Beside the settings menu the page already has a title, so the wordmark is a smaller mark above the rows. */}
        <View style={[styles.header, embedded && styles.embeddedHeader]}>
          <PlanItWordmark fontSize={embedded ? 32 : 52} color={themeColors.textColor} isDark={mode === 'dark' || mode === 'oled'} />
        </View>

        <SettingsGroup themeColors={themeColors}>
          {APP_VERSION_LABEL && (
            <SettingsRow
              label={t('settings.about_screen.version', lang)}
              value={APP_VERSION_LABEL}
              themeColors={themeColors}
            />
          )}
          <SettingsRow 
            label={t('settings.about_screen.platform', lang)} 
            value={PLATFORM_NAME}
            themeColors={themeColors} 
          />
          <SettingsRow
            label={t('settings.diagnostics.title', lang)}
            onPress={() => navigation.navigate('Diagnostics')}
            themeColors={themeColors}
          />
        </SettingsGroup>

        <SettingsGroup 
          title={t('settings.about_screen.support_section', lang)} 
          themeColors={themeColors}
        >
          <SettingsRow 
            label={t('settings.about_screen.website', lang)} 
            icon={Globe} 
            onPress={() => openLink(WEBSITE_URL)} 
            themeColors={themeColors} 
          />
          <SettingsRow 
            label={t('settings.about_screen.contact_support', lang)} 
            icon={EnvelopeSimple} 
            onPress={() => openLink(createSupportEmailLink(`${APP_NAME} Support`, SUPPORT_EMAIL_BODY))}
            themeColors={themeColors} 
          />
          {STORE_REVIEW_URL && (
            <SettingsRow
              label={t('settings.about_screen.rate_app', lang)}
              icon={Star}
              onPress={() => openLink(STORE_REVIEW_URL)}
              themeColors={themeColors}
            />
          )}
          {canShare && (
            <SettingsRow
              label={t('settings.about_screen.share_app', lang)}
              icon={ShareNetwork}
              onPress={handleShare}
              showCaret={false}
              themeColors={themeColors}
            />
          )}
        </SettingsGroup>

        {/* Store policies require their own billing for payments inside native apps, so donation links are web-only. */}
        {Platform.OS === 'web' && DONATION_OPTIONS.length > 0 ? (
          <SettingsGroup title={t('settings.about_screen.donate', lang)} themeColors={themeColors}>
            {DONATION_OPTIONS.map((option) => (
              <SettingsRow
                key={option.id}
                label={option.name}
                icon={Heart}
                iconWeight="fill"
                onPress={() => openDonation(option.url)}
                themeColors={themeColors}
              />
            ))}
          </SettingsGroup>
        ) : null}
        {Platform.OS === 'web' && DONATION_OPTIONS.length > 0 ? (
          <Text style={[styles.donationNote, { color: themeColors.textColor2 }]}>
            {t('settings.about_screen.donate_note', lang)}
          </Text>
        ) : null}

        <SettingsGroup 
          title={t('settings.about_screen.legal_section', lang)} 
          themeColors={themeColors}
        >
          <SettingsRow 
            label={t('settings.about_screen.privacy_policy', lang)} 
            icon={ShieldCheck} 
            iconWeight="bold"
            onPress={() => openLegalDocument('privacy')}
            themeColors={themeColors} 
          />
          {mobileAnalytics && <AnalyticsSetting lang={lang} themeColors={themeColors} />}
          <SettingsRow 
            label={t('settings.about_screen.terms_of_use', lang)} 
            icon={FileText} 
            iconWeight="bold"
            onPress={() => openLegalDocument('terms')}
            themeColors={themeColors} 
          />
          <SettingsRow
            label={t('settings.about_screen.provider_details', lang)}
            icon={IdentificationCard}
            iconWeight="bold"
            accessibilityRole="link"
            onPress={() => openLink(getLegalDocumentBrowserUrl('provider', lang))}
            themeColors={themeColors}
          />
          <SettingsRow
            label={t('settings.about_screen.cookie_policy', lang)}
            icon={Cookie}
            iconWeight="bold"
            onPress={() => openLegalDocument('cookies')}
            themeColors={themeColors}
          />
          <SettingsRow
            label={t('settings.about_screen.account_deletion', lang)}
            icon={Trash}
            iconWeight="bold"
            onPress={() => openLegalDocument('delete')}
            themeColors={themeColors}
          />
          <SettingsRow
            label={t('settings.about_screen.open_source_licenses', lang)}
            icon={Certificate}
            iconWeight="bold"
            onPress={() => openLegalDocument('licenses')}
            themeColors={themeColors}
          />
        </SettingsGroup>

      </View>
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  container: { 
    padding: 16, 
    paddingBottom: 40 
  },
  header: { 
    alignItems: 'center', 
    marginBottom: 32, 
    marginTop: 10 
  },
  donationNote: {
    fontSize: 13,
    lineHeight: 18,
    paddingHorizontal: 4,
    marginTop: -12,
    marginBottom: 24,
  },
  embeddedHeader: {
    alignItems: 'flex-start',
    marginTop: 0,
    marginBottom: 20,
    paddingHorizontal: 4,
  }
});
