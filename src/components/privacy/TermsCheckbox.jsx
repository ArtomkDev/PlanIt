import React, { forwardRef, useId } from 'react';
import { Platform, View, Text, StyleSheet } from 'react-native';
import { CheckSquare, Square } from 'phosphor-react-native';
import SelectionButton from '../ui/SelectionButton';
import { t } from '../../utils/i18n';
import { triggerHaptic } from '../../utils/haptics';

const TermsCheckbox = forwardRef(function TermsCheckbox({
  acceptedTerms, onToggle, error, colors, lang, onOpenDocument, disabled = false, statement,
}, ref) {
  const errorId = useId();
  const prefix = statement ? statement + ' ' : '';
  const toggleTerms = () => {
    if (disabled) return;
    triggerHaptic(acceptedTerms ? "toggleOff" : "toggleOn");
    onToggle();
  };

  const openDocument = (documentType) => {
    triggerHaptic("open");
    onOpenDocument?.(documentType);
  };

  const documentLinkProps = (documentType) => ({
    accessibilityRole: 'link',
    onPress: () => openDocument(documentType),
    ...(Platform.OS === 'web' && {
      tabIndex: 0,
      onKeyDown: (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) openDocument(documentType);
      },
    }),
  });

  return (
    <View>
      <View style={styles.checkboxContainer}>
        <SelectionButton
          ref={ref}
          accessibilityState={{ checked: acceptedTerms, disabled }} aria-checked={acceptedTerms} aria-disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          disabled={disabled}
          accessibilityLabel={prefix + t('auth.terms.accept_label', lang)}
          accessibilityHint={error}
          style={styles.checkboxButton}
          onPress={toggleTerms}
        >
          {acceptedTerms ?
            <CheckSquare size={22} color={colors.accentColor} weight="fill" /> :
            <Square size={22} color={error ? colors.dangerColor : colors.textColor2} weight={error ? "bold" : "regular"} />
          }
        </SelectionButton>
        <Text style={[styles.checkboxText, { color: colors.textColor2 }]}>
          <Text onPress={toggleTerms}>{prefix + t('auth.terms.agree_prefix', lang)}</Text>
          <Text {...documentLinkProps('privacy')} style={{ color: colors.accentTextColor }}>
            {t('auth.terms.privacy_policy', lang)}
          </Text>
          <Text onPress={toggleTerms}>{t('auth.terms.and', lang)}</Text>
          <Text {...documentLinkProps('terms')} style={{ color: colors.accentTextColor }}>
            {t('auth.terms.terms_conditions', lang)}
          </Text>
        </Text>
      </View>
      {error ? (
        <Text nativeID={errorId} accessibilityLiveRegion="polite" style={[styles.fieldError, styles.termsError, { color: colors.dangerColor }]}>{error}</Text>
      ) : null}
    </View>
  );
});

export default TermsCheckbox;
const styles = StyleSheet.create({
 checkboxContainer: { flexDirection: 'row', alignItems: 'center', gap: 4 },
 checkboxButton: { width: 44, height: 48, alignItems: 'center', justifyContent: 'center' },
 checkboxText: { fontSize: 14, lineHeight: 21, flex: 1 },
 fieldError: { fontSize: 13, marginTop: 6 },
 termsError: { marginLeft: 48 },
});
