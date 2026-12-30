import { StatusBar } from "expo-status-bar";
import React from "react";
import {
  Animated,
  Linking,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Globe } from "phosphor-react-native";
import { useFocusEffect, useRoute } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import themes from "../../../config/themes";
import { getLegalDocument } from "../../../config/legalDocuments.generated";
import AppButton from "../../../components/ui/AppButton";
import SettingsHeader from "../../../components/ui/SettingsHeader";
import { useScheduleData } from "../../../context/ScheduleProvider";
import { useAppDialog } from "../../../context/AppDialogContext";
import { TYPE } from "../../../config/uiTokens";
import { t } from "../../../utils/i18n";
import { triggerHaptic } from "../../../utils/haptics";
import { getLegalDocumentBrowserUrl } from "../../../utils/legalDocumentLinks";
import { getSettingsHeaderHeight } from '../../../config/layoutMetrics';
import { useSettingsPresentation } from '../../../layouts/SettingsPresentationContext';

// Each language is named in itself, so the switch reads the same whichever document is open.
const DOCUMENT_LANGUAGE_NAMES = { en: "English", uk: "Українська" };

// The English text is the binding version, so every document opens in English and the whole page,
// header included, follows the language picked for the document.
export default function LegalDocumentScreen() {
  const route = useRoute();
  const insets = useSafeAreaInsets();
  const { embedded, split } = useSettingsPresentation();
  const { global } = useScheduleData();
  const dialog = useAppDialog();
  const [documentLanguage, setDocumentLanguage] = React.useState("en");
  const nextLanguage = documentLanguage === "uk" ? "en" : "uk";
  const [mode, accent] = global?.theme || ["light", "blue"];
  const themeColors = themes.getColors(mode, accent);
  const documentType = route.params?.documentType;
  const document = getLegalDocument(documentType, documentLanguage);
  const scrollY = React.useRef(new Animated.Value(0)).current;
  const scrollRef = React.useRef(null);
  const sectionOffsets = React.useRef({});
  const headerHeight = getSettingsHeaderHeight(insets.top);
  const topPadding = embedded ? 24 : headerHeight + 24;
  const browserUrl = getLegalDocumentBrowserUrl(documentType, documentLanguage);

  useFocusEffect(React.useCallback(() => {
    setDocumentLanguage("en");
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    scrollY.setValue(0);
  }, [documentType, scrollY]));

  const openInBrowser = (url) => {
    triggerHaptic("open");
    Linking.openURL(url).catch(() => {
      dialog.alert({
        title: t("common.error", documentLanguage),
        message: t("settings.about_screen.link_open_failed", documentLanguage),
        buttonLabel: t("common.ok", documentLanguage),
      });
    });
  };

  const renderBlock = (section, block, index) => {
    const key = `${section.title}-${block.type}-${index}`;

    if (block.type === "link") {
      return (
        <TouchableOpacity key={key} accessibilityRole="link"
          onPress={() => openInBrowser(getLegalDocumentBrowserUrl(block.documentType, documentLanguage))}>
          <Text style={[styles.paragraph, { color: themeColors.accentTextColor, textDecorationLine: "underline" }]}>
            {block.text}
          </Text>
        </TouchableOpacity>
      );
    }

    if (block.type === "subheading") {
      return (
        <Text key={key} style={[styles.subheading, { color: themeColors.textColor }]}>
          {block.text}
        </Text>
      );
    }

    if (block.type === "bullet") {
      return (
        <View key={key} style={styles.bulletRow}>
          <Text style={[styles.bulletMark, { color: themeColors.accentTextColor }]}>
            {"\u2022"}
          </Text>
          <Text style={[styles.bulletText, { color: themeColors.textColor2 }]}>
            {block.text}
          </Text>
        </View>
      );
    }

    if (block.type === "definition") {
      return (
        <View key={key} style={styles.definitionBlock}>
          <Text style={[styles.definitionTerm, { color: themeColors.textColor }]}>
            {block.term}
          </Text>
          <Text style={[styles.paragraph, { color: themeColors.textColor2 }]}>
            {block.text}
          </Text>
        </View>
      );
    }

    if (block.type === "tableRow") {
      return (
        <View
          key={key}
          style={[
            styles.tableRow,
            {
              backgroundColor: themeColors.backgroundColor2,
              borderColor: themeColors.borderColor,
            },
          ]}
        >
          {block.cells.map((cell, cellIndex) => (
            <Text
              key={`${key}-cell-${cellIndex}`}
              style={[
                styles.tableCell,
                {
                  color: cellIndex === 0 ? themeColors.textColor : themeColors.textColor2,
                  fontWeight: cellIndex === 0 ? "700" : "500",
                },
              ]}
            >
              {cell}
            </Text>
          ))}
        </View>
      );
    }

    return (
      <Text key={key} style={[styles.paragraph, { color: themeColors.textColor2 }]}>
        {block.text}
      </Text>
    );
  };

  return (
    <View style={[styles.screen, { backgroundColor: themeColors.backgroundColor, paddingLeft: insets.left, paddingRight: insets.right }]}>
      <StatusBar style={mode === "light" ? "dark" : "light"} />
      <View style={{ flex: 1 }}>
      <SettingsHeader
        title={document.title}
        scrollY={scrollY}
        embedded={embedded}
        parentTitle={t('settings.sections.about', documentLanguage)}
        rightButton={(
          <AppButton
            variant="ghost"
            icon={Globe}
            themeColors={themeColors}
            label={nextLanguage.toUpperCase()}
            accessibilityLabel={DOCUMENT_LANGUAGE_NAMES[nextLanguage]}
            haptic="selection"
            onPress={() => setDocumentLanguage(nextLanguage)}
          />
        )}
      />

      <Animated.ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: topPadding,
            paddingBottom: Math.max(insets.bottom, 20) + 24,
          },
        ]}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: Platform?.OS !== 'web' }
        )}
        scrollEventThrottle={16}
      >
        <View style={split && styles.reader}>
        {split && (
          <View accessibilityRole="navigation" style={styles.contents}>
            {document.sections.map(section => (
              <TouchableOpacity key={section.title} accessibilityRole="button" style={styles.contentsItem}
                onPress={() => scrollRef.current?.scrollTo({ y: (sectionOffsets.current[section.title] || 0) + topPadding, animated: false })}>
                <Text style={{ color: themeColors.accentTextColor }}>{section.title}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
        <View style={embedded && [styles.article, !split && styles.centeredArticle]}>
        <Text style={[styles.title, { color: themeColors.textColor }]}>
          {document.title}
        </Text>
        {documentLanguage !== "en" && (
          <Text style={[styles.paragraph, { color: themeColors.textColor2 }]}>
            {t("settings.about_screen.document_language_notice", documentLanguage)}
          </Text>
        )}
        <Text style={[styles.meta, { color: themeColors.textColor2 }]}>
          {document.effectiveDateLine || document.effectiveDate}
        </Text>
        <AppButton
          variant="tinted"
          icon={Globe}
          themeColors={themeColors}
          label={t("settings.about_screen.open_in_browser", documentLanguage)}
          onPress={() => openInBrowser(browserUrl)}
          style={styles.browserButton}
        />

        {document.sections.map((section) => (
          <View key={section.title} style={styles.section}
            onLayout={split ? event => { sectionOffsets.current[section.title] = event.nativeEvent.layout.y; } : undefined}>
            <Text style={[styles.sectionTitle, { color: themeColors.textColor }]}>
              {section.title}
            </Text>
            {(section.blocks || []).map((block, index) => renderBlock(section, block, index))}
          </View>
        ))}
        </View>
        </View>
      </Animated.ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  reader: { flexDirection: 'row', justifyContent: 'center', alignItems: 'flex-start', gap: 28 },
  contents: { width: 218, gap: 4 },
  contentsItem: { minHeight: 40, justifyContent: 'center', paddingVertical: 6 },
  article: { flex: 1, minWidth: 0, maxWidth: 720, width: '100%' },
  centeredArticle: { alignSelf: 'center' },
  screen: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 20,
  },
  title: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: "800",
    letterSpacing: 0,
  },
  meta: {
    marginTop: 8,
    fontSize: 13,
    lineHeight: 18,
  },
  browserButton: {
    marginTop: 16,
  },
  section: {
    marginTop: 28,
  },
  sectionTitle: {
    ...TYPE.title,
    marginBottom: 8,
  },
  paragraph: {
    fontSize: 15,
    lineHeight: 23,
    marginTop: 8,
  },
  subheading: {
    ...TYPE.subtitle,
    marginTop: 16,
  },
  bulletRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginTop: 9,
  },
  bulletMark: {
    width: 18,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: "800",
  },
  bulletText: {
    flex: 1,
    minWidth: 0,
    fontSize: 15,
    lineHeight: 22,
  },
  definitionBlock: {
    marginTop: 12,
  },
  definitionTerm: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: "800",
  },
  tableRow: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    marginTop: 10,
    padding: 12,
  },
  tableCell: {
    fontSize: 14,
    lineHeight: 21,
    marginTop: 4,
  },
});
