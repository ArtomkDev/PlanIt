import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AppButton from '../ui/AppButton';
import BottomSheet, { SheetScrollView } from '../ui/BottomSheet';
import TermsCheckbox from '../privacy/TermsCheckbox';
import { getFittedSheetSnapPoints, getSafeBottomPadding, SHEET_HANDLE_HEIGHT } from '../../config/layoutMetrics';
import { t } from '../../utils/i18n';

export default function SharedScheduleAccessSheet({ following, restrictedCopy, visible, onClose, onContinue, needsAcceptance, busy, errorText, colors, lang, onOpenDocument }) {
  const [accepted, setAccepted] = useState(false);
  const [chosen, setChosen] = useState(null);
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  useEffect(() => { if (!visible) setAccepted(false); }, [visible]);
  const disabled = busy || (needsAcceptance && !accepted);
  const title = t(restrictedCopy ? 'settings.layer.sign_in' : following ? 'share.follow' : 'share.save_copy', lang);
  const choices = [
    ...(!following && !restrictedCopy ? [['guest', 'auth.welcome.guest_btn']] : []), ['signin', 'auth.signin.submit'], ['signup', 'auth.signup.title'],
  ];
  const scrollBottomPadding = getSafeBottomPadding(insets.bottom, 24, 16);
  const sizing = getFittedSheetSnapPoints({
    contentHeight: SHEET_HANDLE_HEIGHT + 440 + (needsAcceptance ? 76 : 0) + (errorText ? 48 : 0) + scrollBottomPadding,
    windowHeight: height,
    topInset: insets.top,
    minHeight: 360,
    initialMaxRatio: 1,
    alwaysExpandable: true,
  });
  return <BottomSheet visible={visible} onClose={busy ? undefined : onClose} onRequestClose={busy ? () => {} : undefined}
    snapPoints={sizing.snapPoints} initialSnapIndex={sizing.initialSnapIndex} maxWidth={520}
    closeOnBackdropPress={!busy} enablePanDownToClose={!busy} backgroundColor={colors.backgroundColor}
    accessibilityLabel={title} closeAccessibilityLabel={t('common.close', lang)}>
    <SheetScrollView contentContainerStyle={[styles.content, { paddingBottom: scrollBottomPadding }]}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.textColor }]}>{title}</Text>
      <Text style={[styles.description, { color: colors.textColor2 }]}>{t(restrictedCopy ? 'share.view_sign_in' : following ? 'share.follow_session' : 'share.session_required', lang)}</Text>
      {needsAcceptance && <TermsCheckbox disabled={busy} acceptedTerms={accepted} onToggle={() => { if (!busy) setAccepted(value => !value); }}
        colors={colors} lang={lang} onOpenDocument={onOpenDocument} />}
      {!!errorText && <Text accessibilityRole="alert" style={[styles.description, { color: colors.dangerColor }]}>{errorText}</Text>}
      {choices.map(([mode, label], index) => <AppButton key={mode} variant={index === 0 ? 'primary' : 'secondary'} size="lg" fullWidth
        themeColors={colors} disabled={disabled} loading={busy && chosen === mode} label={t(label, lang)}
        onPress={() => { setChosen(mode); onContinue(mode, accepted); }} />)}
      <AppButton variant="ghost" size="lg" fullWidth themeColors={colors} disabled={busy} onPress={onClose}
        label={t('share.back_to_preview', lang)} />
    </SheetScrollView>
  </BottomSheet>;
}

const styles = StyleSheet.create({
  content: { padding: 24, gap: 16 },
  title: { fontSize: 24, fontWeight: '700' },
  description: { fontSize: 15, lineHeight: 23 },
});
