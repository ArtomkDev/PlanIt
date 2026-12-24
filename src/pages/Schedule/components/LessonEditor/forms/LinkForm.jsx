import React, { useEffect, useRef, useState } from "react";
import {
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import TextInput from '../../../../../components/ui/AppTextInput';
import { Link as LinkIcon, TextT, Trash } from "phosphor-react-native";
import { getLinkTypeMeta, LINK_TYPES } from "../../../../../config/contactTypes";
import {
  getContactTypeColor,
  getLinkOpenUrl,
  getLinkValueError,
  inferLinkIconId,
  inferLinkType,
  normalizeContactIcon,
} from "../../../../../utils/contactData";
import { useScheduleData } from "../../../../../context/ScheduleProvider";
import { hasScheduleDataChanged } from "../../../../../utils/scheduleDataFingerprint";
import { t } from "../../../../../utils/i18n";
import AppButton from "../../../../../components/ui/AppButton";
import { SheetScrollView } from "../../../../../components/ui/BottomSheet";
import { CONTROL_HEIGHT, RADIUS, SPACE } from "../../../../../config/uiTokens";
import EditorFormActions from "../ui/EditorFormActions";
import ContactAppearancePicker from "./ContactAppearancePicker";

export default function LinkEditor({
  linkId,
  localLinkData,
  onSaveLocal,
  onDirtyChange,
  onDelete,
  onBack,
  saveLabel,
  onOpenColorPicker,
  themeColors,
}) {
  const { lang } = useScheduleData();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [type, setType] = useState("website");
  const [icon, setIcon] = useState("globe");
  const [color, setColor] = useState(getContactTypeColor("website"));
  const [appearanceEdited, setAppearanceEdited] = useState(false);
  const [errorKey, setErrorKey] = useState("");
  const nameInputRef = useRef(null);
  const initialForm = useRef(null);

  // The sheet is still sliding in, and a browser that scrolls to the field would leave its header cut off.
  useEffect(() => {
    if (Platform.OS === "web") nameInputRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!localLinkData) return;
    const initialType = getLinkTypeMeta(localLinkData.type, localLinkData.url).id;
    const initialIcon = normalizeContactIcon(
      localLinkData.icon || inferLinkIconId(localLinkData.url, initialType),
      initialType,
    );
    const initialColor = /^#[0-9a-f]{6}$/i.test(localLinkData.color || "") ? localLinkData.color : getContactTypeColor(initialType);
    initialForm.current = [localLinkData.name || "", localLinkData.url || "", initialType, initialIcon, initialColor];
    setName(localLinkData.name || "");
    setUrl(localLinkData.url || "");
    setType(initialType);
    setIcon(initialIcon);
    setColor(initialColor);
    setAppearanceEdited(Boolean(localLinkData.icon || localLinkData.color));
    setErrorKey("");
  }, [linkId, localLinkData]);

  useEffect(() => {
    onDirtyChange?.(initialForm.current !== null && hasScheduleDataChanged(initialForm.current, [name, url, type, icon, color]));
  }, [color, icon, name, onDirtyChange, type, url]);

  const selectedType = getLinkTypeMeta(type, url);

  const handleUrlChange = (value) => {
    setUrl(value);
    setErrorKey("");
    if (!localLinkData?.type && type === "website") {
      const inferredType = inferLinkType(value);
      setType(inferredType);
      if (!appearanceEdited) {
        setIcon(inferLinkIconId(value, inferredType));
        setColor(getContactTypeColor(inferredType));
      }
    }
  };

  const handleSave = () => {
    const nextErrorKey = getLinkValueError(type, url);
    if (nextErrorKey) {
      setErrorKey(nextErrorKey);
      return;
    }

    const cleanUrl = getLinkOpenUrl({ type, url });
    const cleanType = getLinkTypeMeta(type, cleanUrl).id;
    onSaveLocal({
      ...localLinkData,
      id: linkId,
      name: name.trim() || t("schedule.lesson_editor.new_link", lang),
      url: cleanUrl,
      type: cleanType,
      icon: normalizeContactIcon(icon, cleanType),
      color,
    });
  };

  return (
    <View style={{ flex: 1 }}>
      <SheetScrollView
        underHeader
        style={{ flex: 1 }}
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        <View style={styles.formGroup}>
          <Text style={[styles.label, { color: themeColors.textColor2 }]}>
            {t("schedule.lesson_editor.link_name_label", lang)}
          </Text>
          <View dataSet={{ planitField: "true" }} style={[styles.inputContainer, { backgroundColor: themeColors.backgroundColor2 }]}>
            <TextT size={20} color={themeColors.textColor2} weight="bold" style={styles.inputIcon} />
            <TextInput
              ref={nameInputRef}
              style={[styles.input, { color: themeColors.textColor }]}
              accessibilityLabel={t("schedule.lesson_editor.link_name_label", lang)}
              placeholder={t("schedule.lesson_editor.link_name_placeholder", lang)}
              placeholderTextColor={themeColors.textColor2}
              value={name}
              onChangeText={setName}
            />
          </View>
        </View>

        <View style={styles.formGroup}>
          <Text style={[styles.label, { color: themeColors.textColor2 }]}>
            {t("schedule.lesson_editor.link_type_label", lang)}
          </Text>
          <View style={styles.typeRow} accessibilityRole="radiogroup">
            {LINK_TYPES.map((item) => {
              const selected = item.id === selectedType.id;
              const Icon = item.icon;
              return (
                <TouchableOpacity
                  key={item.id}
                  style={[
                    styles.typeButton,
                    {
                      backgroundColor: selected ? item.color : themeColors.backgroundColor2,
                      borderColor: selected ? item.color : themeColors.borderColor,
                    },
                  ]}
                  onPress={() => {
                    setType(item.id);
                    setErrorKey("");
                  }}
                  accessibilityRole="radio"
                  accessibilityLabel={t(item.labelKey, lang)}
                  accessibilityState={{ selected, checked: selected }} aria-selected={selected} aria-checked={selected}
                  activeOpacity={0.75}
                >
                  <Icon size={16} color={selected ? "#fff" : item.color} weight={selected ? "fill" : "bold"} />
                  <Text style={[styles.typeButtonText, { color: selected ? "#fff" : themeColors.textColor }]}>
                    {t(item.labelKey, lang)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        <View style={styles.formGroup}>
          <Text style={[styles.label, { color: themeColors.textColor2 }]}>
            {t("schedule.lesson_editor.link_value_label", lang)}
          </Text>
          <View
            style={[
              styles.inputContainer,
              { backgroundColor: themeColors.backgroundColor2, borderColor: errorKey ? themeColors.dangerColor : "transparent" },
              errorKey ? styles.inputErrorBorder : null,
            ]}
          >
            <LinkIcon size={20} color={errorKey ? themeColors.dangerColor : themeColors.textColor2} weight="bold" style={styles.inputIcon} />
            <TextInput
              style={[styles.input, { color: themeColors.textColor }]}
              accessibilityLabel={t("schedule.lesson_editor.link_value_label", lang)}
              accessibilityHint={t(selectedType.placeholderKey, lang)}
              accessibilityState={{ invalid: Boolean(errorKey) }}
              placeholder={t(selectedType.placeholderKey, lang)}
              placeholderTextColor={themeColors.textColor2}
              value={url}
              onChangeText={handleUrlChange}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType={type === "telegram" ? "default" : "url"}
              textContentType={type === "telegram" ? "none" : "URL"}
              autoComplete={type === "telegram" ? "off" : "url"}
            />
          </View>
          {errorKey ? (
            <Text style={[styles.errorText, { color: themeColors.dangerColor }]} accessibilityRole="alert" accessibilityLiveRegion="polite">
              {t(errorKey, lang)}
            </Text>
          ) : null}
        </View>

        <View style={styles.formGroup}>
          <Text style={[styles.label, { color: themeColors.textColor2 }]}>
            {t("schedule.lesson_editor.link_appearance_label", lang)}
          </Text>
          <ContactAppearancePicker
            iconId={icon}
            color={color}
            onIconChange={(nextIcon) => {
              setIcon(nextIcon);
              setAppearanceEdited(true);
            }}
            onColorChange={(nextColor) => {
              setColor(nextColor);
              setAppearanceEdited(true);
            }}
            onCustomColorPress={onOpenColorPicker ? () => onOpenColorPicker(color, (nextColor) => {
              setColor(nextColor);
              setAppearanceEdited(true);
            }) : undefined}
            themeColors={themeColors}
            lang={lang}
          />
        </View>

        <Text style={[styles.legalHint, { color: themeColors.textColor2 }]}>
          {t("schedule.lesson_editor.link_rights_hint", lang)}
        </Text>

        {onDelete && (
          <AppButton
            variant="dangerSoft"
            icon={Trash}
            label={t("schedule.lesson_editor.delete_entity", lang)}
            onPress={onDelete}
            themeColors={themeColors}
            fullWidth
            style={styles.deleteButton}
          />
        )}
      </SheetScrollView>
      <EditorFormActions themeColors={themeColors} onSave={handleSave} onCancel={onBack} saveLabel={saveLabel} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingTop: 24, paddingBottom: 24 },
  formGroup: { marginBottom: 24 },
  label: { fontSize: 15, lineHeight: 22, fontWeight: "600", marginBottom: 10 },
  inputContainer: { flexDirection: "row", alignItems: "center", borderRadius: 14, paddingHorizontal: 14, minHeight: 56 },
  inputErrorBorder: { borderWidth: 1 },
  inputIcon: { marginRight: 10 },
  input: { flex: 1, fontSize: 16, paddingVertical: 14 },
  errorText: { fontSize: 13, fontWeight: "600", marginTop: 7, marginHorizontal: 4 },
  typeRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  typeButton: { minHeight: CONTROL_HEIGHT.md, borderRadius: RADIUS.control, borderWidth: 1, paddingHorizontal: 11, flexDirection: "row", alignItems: "center", gap: 6 },
  typeButtonText: { fontSize: 13, fontWeight: "700" },
  legalHint: { fontSize: 13, lineHeight: 19, marginHorizontal: 4 },
  deleteButton: { marginTop: SPACE.lg },
});
