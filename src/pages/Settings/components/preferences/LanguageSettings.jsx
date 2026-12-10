import React, { useEffect, useRef } from "react";
import { StyleSheet, Text, View, Platform } from "react-native";
import { Check } from "phosphor-react-native";
import { useScheduleActions, useScheduleData, useScheduleSync } from "../../../../context/ScheduleProvider";
import themes from "../../../../config/themes";
import SettingsScreenLayout from "../../../../layouts/SettingsScreenLayout";
import { t, SUPPORTED_LANGUAGES } from "../../../../utils/i18n";

import SettingsSelectionRow from "../../../../components/ui/SettingsKit/SettingsSelectionRow";
import SettingsGroup from "../../../../components/ui/SettingsKit/SettingsGroup";
import SettingsRow from "../../../../components/ui/SettingsKit/SettingsRow";

function useLanguageChoice() {
  const { global, lang } = useScheduleData();
  const { setGlobalDraft, saveNow } = useScheduleActions();
  const { isDirty } = useScheduleSync();
  
  const [mode, accent] = global?.theme || ["light", "blue"];
  const themeColors = themes.getColors(mode, accent);
  const currentAppLang = lang;

  const prevLangRef = useRef(currentAppLang);

  const handleSelect = (code) => {
    if (code !== currentAppLang) {
      setGlobalDraft(prev => ({ ...prev, language: code }));
    }
  };

  useEffect(() => {
    if (prevLangRef.current === currentAppLang) return;
    prevLangRef.current = currentAppLang;
    if (isDirty) {
      saveNow();
    }
  }, [currentAppLang, isDirty, saveNow]);

  return { currentAppLang, themeColors, handleSelect };
}

export function LanguageOptions() {
  const { currentAppLang, themeColors, handleSelect } = useLanguageChoice();
  return (
    <SettingsGroup title={t('settings.menu.language.title', currentAppLang)} themeColors={themeColors}>
      {SUPPORTED_LANGUAGES.map((item) => {
        const isSelected = currentAppLang === item.code;
        const translatedName = t(`languages.${item.code}`, currentAppLang);
        return (
          <SettingsRow key={item.code} label={item.label} desc={translatedName !== item.label ? translatedName : undefined}
            themeColors={themeColors} accessibilityRole="radio" accessibilityState={{ checked: isSelected }} aria-checked={isSelected}
            showCaret={false} onPress={() => handleSelect(item.code)}
            rightContent={isSelected ? <Check size={20} color={themeColors.accentTextColor} weight="bold" /> : null} />
        );
      })}
    </SettingsGroup>
  );
}

const LanguageSettings = () => {
  const { currentAppLang, themeColors, handleSelect } = useLanguageChoice();

  return (
    <SettingsScreenLayout>
      <View style={styles.container}>
        <Text style={[styles.title, { color: themeColors.textColor }]}>
          {t('settings.language_screen.subtitle', currentAppLang)}
        </Text>
        <Text style={[styles.desc, { color: themeColors.textColor2 }]}>
          {t(Platform.OS === 'android' ? 'settings.language_screen.desc' : 'settings.language_screen.desc_without_widget', currentAppLang)}
        </Text>

        <View style={styles.listContent}>
          {SUPPORTED_LANGUAGES.map((item) => {
            const isSelected = currentAppLang === item.code;
            const translatedName = t(`languages.${item.code}`, currentAppLang);

            return (
              <View key={item.code} style={{ marginBottom: 12 }}>
                <SettingsSelectionRow
                  label={item.label}
                  hint={translatedName}
                  isSelected={isSelected}
                  themeColors={themeColors}
                  onPress={() => handleSelect(item.code)}
                  rightContent={
                    Platform.OS === 'web' ? (
                      <View style={[styles.webFlagCircle, { backgroundColor: isSelected ? themeColors.accentColor : themeColors.borderColor }]}>
                         <Text style={[styles.webFlagText, { color: isSelected ? themeColors.textOnAccent : themeColors.textColor }]}>
                           {item.code.toUpperCase()}
                         </Text>
                      </View>
                    ) : (
                      <Text style={styles.flag}>{item.flag}</Text>
                    )
                  }
                />
              </View>
            );
          })}
        </View>
      </View>
    </SettingsScreenLayout>
  );
};

const styles = StyleSheet.create({
  container: { 
    padding: 20 
  },
  title: { 
    fontSize: 20, 
    fontWeight: "700", 
    marginBottom: 8 
  },
  desc: { 
    fontSize: 14, 
    marginBottom: 24, 
    lineHeight: 20 
  },
  listContent: {
    paddingBottom: 20,
  },
  flag: { 
    fontSize: 28,
    textAlign: 'center',
    lineHeight: 34,
  },
  webFlagCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  webFlagText: {
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
});

export default LanguageSettings;
