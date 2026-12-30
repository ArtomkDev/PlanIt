import React, { useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { RADIUS, SPACE, TYPE } from '../../config/uiTokens';
import { t } from '../../utils/i18n';
import { getLegalDocumentBrowserUrl } from '../../utils/legalDocumentLinks';
import AppButton from '../ui/AppButton';
import TermsCheckbox from './TermsCheckbox';

export default function AiAgeConfirmation({ age, colors, lang, disabled = false }) {
  const [checked, setChecked] = useState(false);
  const [linkError, setLinkError] = useState(false);
  const openDocument = type => {
    setLinkError(false);
    Linking.openURL(getLegalDocumentBrowserUrl(type, lang)).catch(() => setLinkError(true));
  };
  const blocked = disabled || age.pending;
  if (age.retry) return <View style={styles.retry}>
    <Text accessibilityRole="alert" style={[TYPE.caption, { color: colors.dangerColor }]}>
      {t('recognition.age_read_error', lang)}
    </Text>
    <AppButton themeColors={colors} fullWidth label={t('common.retry', lang)} disabled={disabled} onPress={age.retry} />
  </View>;
  return <View style={[styles.card, { backgroundColor: colors.backgroundColor2, borderColor: colors.borderColor }]}>
    <Text accessibilityRole="header" style={[TYPE.subtitle, { color: colors.textColor }]}>
      {t('recognition.age_required', lang)}
    </Text>
    <TermsCheckbox colors={colors} lang={lang} statement={t('recognition.adult', lang)}
      acceptedTerms={checked} onToggle={() => setChecked(value => !value)} disabled={blocked}
      onOpenDocument={openDocument} error={age.error ? t('recognition.age_error', lang) : undefined} />
    {linkError && <Text accessibilityRole="alert" style={[TYPE.caption, { color: colors.dangerColor }]}>
      {t('settings.about_screen.link_open_failed', lang)}
    </Text>}
    <Text style={[TYPE.caption, { color: colors.textColor2 }]}>
      {t(age.guest ? 'recognition.guest_age' : 'recognition.remember_age', lang)}
    </Text>
    <AppButton themeColors={colors} fullWidth label={t('recognition.confirm_age', lang)}
      disabled={!checked || blocked} loading={age.pending}
      onPress={() => { if (checked && !blocked) age.setConfirmed(true); }} />
  </View>;
}

const styles = StyleSheet.create({
  retry: { gap: SPACE.sm },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS.card, padding: SPACE.lg, gap: SPACE.md },
});
