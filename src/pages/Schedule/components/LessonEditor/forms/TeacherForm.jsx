import React, { useEffect, useRef, useState } from "react";
import {
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import TextInput from '../../../../../components/ui/AppTextInput';
import { CaretDown, Plus, Trash, User } from "phosphor-react-native";
import {
  getContactIconComponent,
  getTeacherContactTypeMeta,
  TEACHER_CONTACT_TYPES,
} from "../../../../../config/contactTypes";
import {
  getContactValueError,
  getTeacherAppearance,
  getTeacherContactOpenUrl,
  normalizeContactIcon,
  normalizeTeacherContacts,
} from "../../../../../utils/contactData";
import { useScheduleData } from "../../../../../context/ScheduleProvider";
import { hasScheduleDataChanged } from "../../../../../utils/scheduleDataFingerprint";
import { t } from "../../../../../utils/i18n";
import AppButton from "../../../../../components/ui/AppButton";
import { SheetScrollView } from "../../../../../components/ui/BottomSheet";
import { CONTROL_HEIGHT, RADIUS, SPACE } from "../../../../../config/uiTokens";
import EditorFormActions from "../ui/EditorFormActions";
import ContactAppearancePicker from "./ContactAppearancePicker";

const createLocalContactId = (seed = "") => `${Date.now().toString(36)}${String(seed)}${Math.random().toString(36).slice(2, 6)}`;

const getKeyboardType = (type) => {
  if (type === "phone") return "phone-pad";
  if (type === "email") return "email-address";
  if (type === "website") return "url";
  return "default";
};

const getAutoComplete = (type) => {
  if (type === "phone") return "tel";
  if (type === "email") return "email";
  if (type === "website") return "url";
  return "off";
};

export default function TeacherEditor({
  teacherId,
  localTeacherData,
  allowContacts = true,
  initialContactId,
  initialContact,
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
  const [icon, setIcon] = useState("user");
  const [color, setColor] = useState("#6366F1");
  const [contacts, setContacts] = useState([]);
  const [expandedContactId, setExpandedContactId] = useState(null);
  const [nameError, setNameError] = useState(false);
  const [errors, setErrors] = useState({});
  const nameInputRef = useRef(null);
  const initialForm = useRef(null);

  // The sheet is still sliding in, and a browser that scrolls to the field would leave its header cut off.
  useEffect(() => {
    if (Platform.OS === "web") nameInputRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!localTeacherData) return;
    const normalizedContacts = allowContacts ? normalizeTeacherContacts(localTeacherData, createLocalContactId) : [];
    const appearance = getTeacherAppearance(localTeacherData);
    initialForm.current = [localTeacherData.name || "", appearance.icon, appearance.color, normalizedContacts];
    setName(localTeacherData.name || "");
    setIcon(appearance.icon);
    setColor(appearance.color);
    setContacts(normalizedContacts);
    const requestedContact = normalizedContacts.find((contact) => (
      (initialContactId && contact.id === initialContactId)
      || (
        initialContact
        && contact.type === initialContact.type
        && contact.value === initialContact.value
      )
    ));
    setExpandedContactId(requestedContact?.id || null);
    setNameError(false);
    setErrors({});
  }, [allowContacts, initialContact, initialContactId, localTeacherData, teacherId]);

  useEffect(() => {
    onDirtyChange?.(initialForm.current !== null && hasScheduleDataChanged(initialForm.current, [name, icon, color, contacts]));
  }, [color, contacts, icon, name, onDirtyChange]);

  const addContact = () => {
    const meta = getTeacherContactTypeMeta("phone");
    const id = createLocalContactId("contact");
    setContacts((prev) => [
      ...prev,
      {
        id,
        type: meta.id,
        label: "",
        value: "",
        icon: meta.iconId,
        color: meta.color,
      },
    ]);
    setExpandedContactId(id);
  };

  const updateContact = (id, updates) => {
    setContacts((prev) => prev.map((contact) => contact.id === id ? { ...contact, ...updates } : contact));
    setErrors((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const updateContactType = (contact, nextType) => {
    const previousMeta = getTeacherContactTypeMeta(contact.type);
    const nextMeta = getTeacherContactTypeMeta(nextType);
    updateContact(contact.id, {
      type: nextMeta.id,
      icon: contact.icon === previousMeta.iconId ? nextMeta.iconId : contact.icon,
      color: contact.color === previousMeta.color ? nextMeta.color : contact.color,
    });
  };

  const removeContact = (id) => {
    setContacts((prev) => prev.filter((contact) => contact.id !== id));
    setExpandedContactId((current) => current === id ? null : current);
    setErrors((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const handleSave = () => {
    const trimmedName = name.trim();
    const nextErrors = {};
    const preparedContacts = contacts.map((contact) => {
      const value = contact.value.trim();
      if (!value) return null;
      const meta = getTeacherContactTypeMeta(contact.type);
      const errorKey = getContactValueError(meta.id, value);
      if (errorKey) {
        nextErrors[contact.id] = errorKey;
        return null;
      }
      return {
        id: contact.id || createLocalContactId(meta.id),
        type: meta.id,
        label: contact.label.trim(),
        value,
        url: getTeacherContactOpenUrl({ type: meta.id, value }),
        icon: normalizeContactIcon(contact.icon, meta.id),
        color: contact.color || meta.color,
      };
    }).filter(Boolean);

    if (!trimmedName || Object.keys(nextErrors).length > 0) {
      setNameError(!trimmedName);
      setErrors(nextErrors);
      if (!trimmedName) {
        nameInputRef.current?.focus?.();
      } else {
        setExpandedContactId(Object.keys(nextErrors)[0]);
      }
      return;
    }

    const cleanContacts = normalizeTeacherContacts({ contacts: preparedContacts }, createLocalContactId);
    onSaveLocal({
      ...(allowContacts ? localTeacherData : localTeacherData?.shortName && { shortName: localTeacherData.shortName }),
      id: teacherId,
      name: trimmedName,
      icon: normalizeContactIcon(icon, "user"),
      color,
      ...(allowContacts && {
        phone: cleanContacts.find((contact) => contact.type === "phone")?.value || "",
        email: cleanContacts.find((contact) => contact.type === "email")?.value || "",
        contacts: cleanContacts,
      }),
    });
  };

  const renderTypeButton = (contact, type) => {
    const selected = contact.type === type.id;
    const Icon = type.icon;
    return (
      <TouchableOpacity
        key={type.id}
        style={[
          styles.typeButton,
          {
            backgroundColor: selected ? type.color : themeColors.backgroundColor,
            borderColor: selected ? type.color : themeColors.borderColor,
          },
        ]}
        onPress={() => updateContactType(contact, type.id)}
        activeOpacity={0.75}
        accessibilityRole="radio"
        accessibilityLabel={t(type.labelKey, lang)}
        accessibilityState={{ selected, checked: selected }} aria-selected={selected} aria-checked={selected}
      >
        <Icon size={16} color={selected ? "#fff" : type.color} weight={selected ? "fill" : "bold"} />
        <Text style={[styles.typeButtonText, { color: selected ? "#fff" : themeColors.textColor }]}>
          {t(type.labelKey, lang)}
        </Text>
      </TouchableOpacity>
    );
  };

  const renderContact = (contact, index) => {
    const meta = getTeacherContactTypeMeta(contact.type);
    const contactColor = contact.color || meta.color;
    const iconId = normalizeContactIcon(contact.icon, meta.id);
    const Icon = getContactIconComponent(iconId, meta.id);
    const errorKey = errors[contact.id];
    const expanded = expandedContactId === contact.id;
    const summary = contact.label || contact.value || t(meta.labelKey, lang);

    return (
      <View
        key={contact.id}
        style={[
          styles.contactCard,
          {
            backgroundColor: themeColors.backgroundColor2,
            borderColor: errorKey ? themeColors.dangerColor : expanded ? contactColor + "88" : themeColors.borderColor,
          },
        ]}
      >
        <View style={styles.contactHeader}>
          <TouchableOpacity
            style={styles.contactSummary}
            onPress={() => setExpandedContactId(expanded ? null : contact.id)}
            activeOpacity={0.72}
            accessibilityRole="button"
            accessibilityLabel={`${t("schedule.lesson_editor.teacher_contact_item", lang)} ${index + 1}: ${summary}`}
            accessibilityHint={t("schedule.lesson_editor.teacher_contact_edit_hint", lang)}
            accessibilityState={{ expanded }} aria-expanded={expanded}
          >
            <View style={[styles.contactIcon, { backgroundColor: contactColor + "18" }]}>
              <Icon size={20} color={contactColor} weight="bold" />
            </View>
            <View style={styles.contactSummaryText}>
              <Text style={[styles.contactTitle, { color: themeColors.textColor }]} numberOfLines={1}>
                {summary}
              </Text>
              {/* An empty contact is already titled by its type, so the type is not repeated under it. */}
              {(errorKey || contact.label || contact.value) && (
                <Text style={[styles.contactSubtitle, { color: errorKey ? themeColors.dangerColor : themeColors.textColor2 }]} numberOfLines={1}>
                  {errorKey ? t(errorKey, lang) : t(meta.labelKey, lang)}
                </Text>
              )}
            </View>
            <CaretDown
              size={16}
              color={themeColors.textColor2}
              weight="bold"
              style={expanded ? styles.caretOpen : null}
            />
          </TouchableOpacity>
        </View>

        {expanded ? (
          <View style={styles.contactDetails}>
            <View style={styles.typeRow} accessibilityRole="radiogroup">
              {TEACHER_CONTACT_TYPES.map((type) => renderTypeButton(contact, type))}
            </View>

            <Text style={[styles.fieldLabel, styles.fieldSpacing, { color: themeColors.textColor2 }]}>
              {t(meta.labelKey, lang)}
            </Text>
            <View
              dataSet={{ planitField: "true" }} 
              style={[
                styles.inputContainer,
                styles.compactInput,
                { backgroundColor: themeColors.backgroundColor, borderColor: errorKey ? themeColors.dangerColor : "transparent" },
                errorKey ? styles.inputErrorBorder : null,
              ]}
            >
              <TextInput
                style={[styles.input, { color: themeColors.textColor }]}
                accessibilityLabel={t(meta.labelKey, lang)}
                accessibilityHint={t(meta.placeholderKey, lang)}
                accessibilityState={{ invalid: Boolean(errorKey) }}
                placeholder={t(meta.placeholderKey, lang)}
                placeholderTextColor={themeColors.textColor2}
                value={contact.value}
                onChangeText={(value) => updateContact(contact.id, { value })}
                keyboardType={getKeyboardType(contact.type)}
                textContentType={contact.type === "email" ? "emailAddress" : contact.type === "phone" ? "telephoneNumber" : contact.type === "website" ? "URL" : "none"}
                autoComplete={getAutoComplete(contact.type)}
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>
            {errorKey ? (
              <Text style={[styles.errorText, { color: themeColors.dangerColor }]} accessibilityRole="alert" accessibilityLiveRegion="polite">
                {t(errorKey, lang)}
              </Text>
            ) : null}

            <Text style={[styles.fieldLabel, styles.fieldSpacing, { color: themeColors.textColor2 }]}>
              {t("schedule.lesson_editor.teacher_contact_label", lang)}
            </Text>
            <View dataSet={{ planitField: "true" }} style={[styles.inputContainer, styles.compactInput, { backgroundColor: themeColors.backgroundColor }]}>
              <TextInput
                style={[styles.input, { color: themeColors.textColor }]}
                accessibilityLabel={t("schedule.lesson_editor.teacher_contact_label", lang)}
                placeholder={t("schedule.lesson_editor.teacher_contact_label_placeholder", lang)}
                placeholderTextColor={themeColors.textColor2}
                value={contact.label}
                onChangeText={(label) => updateContact(contact.id, { label })}
              />
            </View>

            <ContactAppearancePicker
              iconId={iconId}
              color={contactColor}
              onIconChange={(nextIcon) => updateContact(contact.id, { icon: nextIcon })}
              onColorChange={(nextColor) => updateContact(contact.id, { color: nextColor })}
              onCustomColorPress={onOpenColorPicker ? () => onOpenColorPicker(
                contactColor,
                (nextColor) => updateContact(contact.id, { color: nextColor }),
              ) : undefined}
              themeColors={themeColors}
              lang={lang}
            />

            <AppButton
              variant="dangerSoft"
              icon={Trash}
              label={t("schedule.lesson_editor.teacher_contact_remove", lang)}
              onPress={() => removeContact(contact.id)}
              themeColors={themeColors}
              fullWidth
              style={styles.removeButton}
            />
          </View>
        ) : null}
      </View>
    );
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
            {t("schedule.lesson_editor.teacher_name_label", lang)}
          </Text>
          <View
            dataSet={{ planitField: "true" }}
            style={[
              styles.inputContainer,
              {
                backgroundColor: themeColors.backgroundColor2,
                borderColor: nameError ? themeColors.dangerColor : "transparent",
              },
              nameError ? styles.inputErrorBorder : null,
            ]}
          >
            <User size={20} color={nameError ? themeColors.dangerColor : themeColors.textColor2} weight="bold" style={styles.inputIcon} />
            <TextInput
              ref={nameInputRef}
              style={[styles.input, { color: themeColors.textColor }]}
              accessibilityLabel={t("schedule.lesson_editor.teacher_name_label", lang)}
              accessibilityHint={nameError ? t("schedule.lesson_editor.teacher_name_required", lang) : undefined}
              accessibilityState={{ invalid: nameError }}
              aria-invalid={nameError || undefined}
              placeholder={t("schedule.lesson_editor.teacher_name_placeholder", lang)}
              placeholderTextColor={themeColors.textColor2}
              value={name}
              onChangeText={(next) => {
                setName(next);
                if (nameError && next.trim()) setNameError(false);
              }}
              textContentType="name"
              autoComplete="name"
            />
          </View>
          {nameError ? (
            <Text style={[styles.errorText, { color: themeColors.dangerColor }]} accessibilityRole="alert" accessibilityLiveRegion="polite">
              {t("schedule.lesson_editor.teacher_name_required", lang)}
            </Text>
          ) : null}
        </View>

        {allowContacts && <View style={styles.formGroup}>
          <Text style={[styles.label, { color: themeColors.textColor2 }]}>
            {t("schedule.lesson_editor.teacher_contacts_label", lang)}
          </Text>
          <Text style={[styles.privacyHint, { color: themeColors.textColor2 }]}>
            {t("schedule.lesson_editor.teacher_contacts_privacy_hint", lang)}
          </Text>
          {contacts.map(renderContact)}
          <AppButton
            variant="tinted"
            icon={Plus}
            label={t("schedule.lesson_editor.teacher_contact_add", lang)}
            onPress={addContact}
            themeColors={themeColors}
            fullWidth
          />
        </View>}

        <View style={styles.formGroup}>
          <Text style={[styles.label, { color: themeColors.textColor2 }]}>
            {t("schedule.lesson_editor.teacher_appearance_label", lang)}
          </Text>
          <ContactAppearancePicker
            iconId={icon}
            color={color}
            onIconChange={setIcon}
            onColorChange={setColor}
            onCustomColorPress={onOpenColorPicker ? () => onOpenColorPicker(color, setColor) : undefined}
            themeColors={themeColors}
            lang={lang}
          />
        </View>

        {onDelete && (
          <AppButton
            variant="dangerSoft"
            icon={Trash}
            label={t("schedule.lesson_editor.delete_entity", lang)}
            onPress={onDelete}
            themeColors={themeColors}
            fullWidth
          />
        )}
      </SheetScrollView>
      <EditorFormActions themeColors={themeColors} onSave={handleSave} onCancel={onBack} saveLabel={saveLabel} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingTop: 24, paddingBottom: 24 },
  formGroup: { marginBottom: 20 },
  label: { fontSize: 15, lineHeight: 22, fontWeight: "600", marginBottom: 10 },
  privacyHint: { fontSize: 12, lineHeight: 18, marginHorizontal: 4, marginBottom: 10 },
  fieldLabel: { fontSize: 12, fontWeight: "700", marginBottom: 7 },
  fieldSpacing: { marginTop: 12 },
  inputContainer: { flexDirection: "row", alignItems: "center", borderRadius: 14, paddingHorizontal: 14, minHeight: 56 },
  inputErrorBorder: { borderWidth: 1 },
  inputIcon: { marginRight: 10 },
  input: { flex: 1, fontSize: 16, paddingVertical: 14, minWidth: 0 },
  compactInput: { minHeight: 52 },
  errorText: { fontSize: 13, fontWeight: "600", marginTop: 7 },
  contactCard: { borderWidth: 1, borderRadius: 14, marginBottom: 8, overflow: "hidden" },
  contactHeader: { minHeight: 58 },
  contactSummary: { minHeight: 58, paddingHorizontal: 14, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 9 },
  contactIcon: { width: 36, height: 36, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  contactSummaryText: { flex: 1, minWidth: 0 },
  contactTitle: { fontSize: 15, lineHeight: 21, fontWeight: "600" },
  contactSubtitle: { fontSize: 12, fontWeight: "500", marginTop: 2 },
  contactDetails: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "rgba(128,128,128,0.24)", padding: 12, paddingTop: 10 },
  caretOpen: { transform: [{ rotate: "180deg" }] },
  removeButton: { marginTop: SPACE.md },
  typeRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  typeButton: { minHeight: CONTROL_HEIGHT.md, borderRadius: RADIUS.control, borderWidth: 1, paddingHorizontal: 10, flexDirection: "row", alignItems: "center", gap: 6 },
  typeButtonText: { fontSize: 13, fontWeight: "700" },
});
