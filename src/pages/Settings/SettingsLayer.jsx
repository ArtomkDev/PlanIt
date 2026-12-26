import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { CommonActions, useIsFocused, useNavigationState } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CaretLeft } from 'phosphor-react-native';
import useReducedMotionPreference from '../../hooks/useReducedMotionPreference';
import usePresence from '../../hooks/usePresence';
import useWindowClass from '../../hooks/useWindowClass';
import { useIsAppDialogVisible } from '../../context/AppDialogContext';
import { useAttachmentImagePreview } from '../../context/AttachmentImagePreviewContext';
import { useBottomSheetPresentation } from '../../context/BottomSheetPresentationContext';
import { isSettingsDialog, SETTINGS_PARENT_SECTIONS, SettingsPresentationContext } from '../../layouts/SettingsPresentationContext';
import { CURVES, DURATION, EXIT_DURATION } from '../../config/motion';
import { ULTRA_WIDE_SETTINGS_CONTENT_MAX_WIDTH } from '../../config/layoutMetrics';
import { RADIUS, SPACE, TYPE } from '../../config/uiTokens';
import CloseButton from '../../components/ui/CloseButton';
import AppButton from "../../components/ui/AppButton";
import DialogCard, { DIALOG_WINDOW_MARGIN, DialogScrim, getDialogMotionStyle } from '../../components/ui/DialogCard';
import KeyboardAvoidingView from '../../components/ui/KeyboardAvoidingView';
import MenuItem from '../../components/ui/MenuItem';
import MorphingLoader from '../../components/ui/MorphingLoader';
import SectionLabel from '../../components/ui/SectionLabel';
import { t } from '../../utils/i18n';
import UnsavedChangesBar from './components/UnsavedChangesBar';
import SettingsLayerHost from './SettingsLayerHost';
import useSettingsSections from './useSettingsSections';
import { useAccountAccess } from './AccountAccessContext';

// Old links to the language and sidebar pages still open; the menu marks General, which now holds both.
const LAYER_SECTION_ALIASES = Object.freeze({ Language: 'General', Navigation: 'General' });
const MENU_MAX_WIDTH = 264;

export default function SettingsLayer({ children, navigation, route, screenProps, themeColors, embedded, seeThrough, lang }) {
  const { windowClass } = useWindowClass();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const reduceMotion = useReducedMotionPreference();
  const { mounted, progress } = usePresence(focused, {
    enterDuration: DURATION.slow,
    exitDuration: EXIT_DURATION.slow,
    reduceMotion,
  });
  const stack = useNavigationState(state => state.routes.find(item => item.key === route.key)?.state);
  const active = stack?.routes[stack.index ?? stack.routes.length - 1]?.name || 'SettingsOverview';
  const { retry } = useAccountAccess();
  const watchAccess = focused && (active === 'AccountSettings' || active === 'Premium' || active === 'Administration');
  useEffect(() => {
    if (!watchAccess) return;
    retry();
    const timer = setInterval(retry, 60000);
    return () => clearInterval(timer);
  }, [retry, watchAccess]);
  const accountFormOpen = SETTINGS_PARENT_SECTIONS[active] === 'AccountSettings';
  // Switching sections fades the new page in while the menu stays put. Account forms open in a dialog of their own, so they leave the page alone.
  const pageFade = useRef(new Animated.Value(1)).current;
  const shownPage = useRef(active);
  useEffect(() => {
    if (accountFormOpen || shownPage.current === active) return;
    shownPage.current = active;
    pageFade.stopAnimation();
    if (!embedded || reduceMotion) {
      pageFade.setValue(1);
      return;
    }
    pageFade.setValue(0);
    Animated.timing(pageFade, {
      toValue: 1,
      duration: DURATION.fast,
      easing: Easing.bezier(...CURVES.enter),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [accountFormOpen, active, embedded, pageFade, reduceMotion]);
  useEffect(() => () => pageFade.stopAnimation(), [pageFade]);
  const leaveGuard = useRef(null);
  const registerLeaveGuard = useCallback((guard) => {
    leaveGuard.current = guard;
    return () => {
      if (leaveGuard.current === guard) leaveGuard.current = null;
    };
  }, []);
  // The dialog keeps pending edits in a bar at the bottom; trying to leave with them only draws attention to it.
  const [unsavedChanges, setUnsavedChanges] = useState(null);
  const [changesAlerts, setChangesAlerts] = useState(0);
  const warnUnsavedChanges = useCallback(() => setChangesAlerts(count => count + 1), []);
  const registerUnsavedChanges = useCallback((actions) => {
    setUnsavedChanges(actions);
    const releaseGuard = registerLeaveGuard(() => {
      warnUnsavedChanges();
      return false;
    });
    return () => {
      releaseGuard();
      setUnsavedChanges(current => (current === actions ? null : current));
    };
  }, [registerLeaveGuard, warnUnsavedChanges]);
  const dialog = isSettingsDialog(embedded, windowClass);
  const contentMaxWidth = dialog && Platform.OS === 'web' && active === 'AppIcon'
    ? ULTRA_WIDE_SETTINGS_CONTENT_MAX_WIDTH : undefined;
  const presentation = useMemo(() => ({
    embedded,
    dialog,
    contentMaxWidth,
    split: embedded && (windowClass === 'large' || windowClass === 'xlarge'),
    extraWide: embedded && windowClass === 'xlarge',
    registerLeaveGuard,
    registerUnsavedChanges,
    warnUnsavedChanges,
  }), [dialog, embedded, contentMaxWidth, windowClass, registerLeaveGuard, registerUnsavedChanges, warnUnsavedChanges]);

  const close = useCallback(async () => {
    if (leaveGuard.current && !(await leaveGuard.current())) return;
    const state = navigation.getState();
    if (state.history?.some(entry => entry.type === 'route' && entry.key !== route.key)) {
      navigation.dispatch({ ...CommonActions.goBack(), target: state.key });
    } else {
      navigation.navigate('ScheduleTab');
    }
  }, [navigation, route.key]);

  const layer = (
    <DialogCard
      as={Animated.View} wide={dialog} surface={dialog} modal={dialog} dataSet={dialog ? { planitSettings: 'true' } : undefined}
      style={[styles.layer, !seeThrough && { backgroundColor: themeColors.backgroundColor },
        contentMaxWidth && { maxWidth: MENU_MAX_WIDTH + contentMaxWidth },
        dialog ? [{ borderColor: themeColors.borderColor }, getDialogMotionStyle(progress, reduceMotion)] : styles.fullPage]}
    >
      {embedded && <SettingsMenu navigation={navigation} active={active} screenProps={screenProps} leaveGuard={leaveGuard}
        onClose={close} dialog={dialog} />}
      <Animated.View key="settings-stack" style={[styles.content, embedded && { opacity: pageFade }]}>
        {children}
        {dialog && (
          <UnsavedChangesBar changes={unsavedChanges} alertCount={changesAlerts} themeColors={themeColors}
            reduceMotion={reduceMotion} bottomOffset={insets.bottom} />
        )}
      </Animated.View>
    </DialogCard>
  );

  // The scene underneath stays transparent, so the tab the settings came from shows behind the backdrop.
  const renderShell = (content) => dialog ? (
    <Modal transparent visible={mounted} animationType="none"
      aria-modal={Platform.OS === 'web' ? true : undefined} aria-label={t('common.settings', lang)}
      onRequestClose={Platform.OS === 'web' ? undefined : close}>
      <KeyboardAvoidingView style={styles.dialogBackdrop}>
        <DialogScrim progress={progress} color={themeColors.scrimColor} onPress={close} />
        {content}
      </KeyboardAvoidingView>
    </Modal>
  ) : content;

  return (
    <SettingsPresentationContext.Provider value={presentation}>
      <SettingsLayerHost renderShell={renderShell}>{(!dialog || mounted) && layer}</SettingsLayerHost>
    </SettingsPresentationContext.Provider>
  );
}

function SettingsMenu({ navigation, active, screenProps, leaveGuard, onClose: close, dialog }) {
  const { sections, isLoggingOut, themeColors, lang } = useSettingsSections({ ...screenProps, embedded: true });
  const focused = useIsFocused();
  const { hasPresentedSheets } = useBottomSheetPresentation();
  const { isImagePreviewOpen } = useAttachmentImagePreview();
  const appDialogVisible = useIsAppDialogVisible();
  const closeRef = useRef(null);
  const activeSection = LAYER_SECTION_ALIASES[active] || SETTINGS_PARENT_SECTIONS[active] || active;
  const accountFormOpen = activeSection === 'AccountSettings' && active !== activeSection;

  const selectItem = async (item) => {
    if (item.screen === active && item.screen !== 'ScheduleEditorScreen') return;
    if ((!item.action || item.leavesSettings) && leaveGuard.current && !(await leaveGuard.current())) return;
    if (item.action) return item.action();
    navigation.navigate('SettingsTab', { screen: item.screen, params: item.params, initial: false, pop: true });
  };

  useEffect(() => {
    // Keyboard users start inside the layer; a focus the user did not ask for should not draw a ring.
    if (focused && Platform.OS === 'web') closeRef.current?.focus({ preventScroll: true, focusVisible: false });
  }, [focused]);

  useEffect(() => {
    // iPad shows this layer too, but only the web has a document to listen on.
    if (Platform.OS !== 'web' || !focused || accountFormOpen || appDialogVisible || hasPresentedSheets
      || isImagePreviewOpen || isLoggingOut) return undefined;
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat) return;
      if (document.querySelector('dialog[open]')) return;
      // Escape belongs to a popover or menu opened above the settings; the settings dialog itself is fine.
      const owner = event.target?.closest?.('[role="dialog"], [role="alertdialog"], [role="menu"]');
      if (owner && !owner.querySelector?.('[data-planit-settings="true"]')) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [accountFormOpen, appDialogVisible, close, focused, hasPresentedSheets, isImagePreviewOpen, isLoggingOut]);

  return (
    <View
      accessibilityRole="navigation"
      accessibilityLabel={t('common.settings', lang)}
      style={[styles.menu, { backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor }]}
    >
      {dialog ? (
        <View style={styles.dialogMenuHeader}>
          <Text accessibilityRole="header" numberOfLines={1} style={[styles.dialogHeading, { color: themeColors.textColor }]}>
            {t('common.settings', lang)}
          </Text>
          <CloseButton ref={closeRef} showEscHint themeColors={themeColors} accessibilityLabel={t('settings.layer.close', lang)}
            disabled={isLoggingOut} onPress={close} />
        </View>
      ) : (
      <View style={styles.menuHeader}>
        <AppButton ref={closeRef} label={t('common.back', lang)} accessibilityLabel={t('settings.layer.close', lang)}
          variant="ghost" themeColors={themeColors} icon={CaretLeft} shortcut="Escape"
          disabled={isLoggingOut} onPress={close} style={styles.back} />
        <Text accessibilityRole="header" numberOfLines={1} style={[styles.heading, { color: themeColors.textColor }]}>
          {t('common.settings', lang)}
        </Text>
      </View>
      )}
      <ScrollView style={styles.menuScroll} contentContainerStyle={styles.menuItems}>
        {sections.map(section => (
          <View key={section.title} style={styles.group}>
            <SectionLabel themeColors={themeColors} style={styles.groupTitle}>{section.title}</SectionLabel>
            {section.data.map(item => {
              const selected = !!item.screen && activeSection === item.screen;
              return (
                <MenuItem key={item.screen || item.label} label={item.label} themeColors={themeColors}
                  accessibilityRole={item.accessibilityRole} accessibilityState={item.accessibilityState}
                  selected={selected} current={selected ? 'page' : undefined} danger={item.danger}
                  disabled={isLoggingOut} onPress={() => selectItem(item)}
                  renderIcon={({ color, size }) => <item.icon size={size} color={item.iconColor ?? color} />}>
                  {item.rightContent && <View pointerEvents={item.rightContentPointerEvents}>{item.rightContent}</View>}
                </MenuItem>
              );
            })}
          </View>
        ))}
        {isLoggingOut && (
          <View style={styles.group} accessibilityLiveRegion="polite">
            <MorphingLoader size={28} color={themeColors.textColor2} />
            <Text style={[styles.label, { color: themeColors.textColor2 }]}>{t('settings.alerts.cloud_saving_warning', lang)}</Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { flex: 1, flexDirection: 'row' },
  fullPage: { alignSelf: 'stretch' },
  content: { flex: 1, minWidth: 0 },
  menu: { width: '28%', minWidth: 176, maxWidth: MENU_MAX_WIDTH, borderRightWidth: StyleSheet.hairlineWidth },
  menuHeader: { paddingTop: 10, paddingHorizontal: 10, gap: 6 },
  back: { paddingLeft: 6, paddingRight: 10, borderRadius: RADIUS.control },
  heading: { paddingHorizontal: SPACE.md, ...TYPE.title },
  dialogBackdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: DIALOG_WINDOW_MARGIN },
  dialogMenuHeader: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 18, paddingRight: 8, minHeight: 60 },
  dialogHeading: { flex: 1, ...TYPE.title },
  menuScroll: { flex: 1 },
  menuItems: { padding: 10, paddingBottom: 24, gap: 16 },
  group: { gap: 2 },
  groupTitle: { paddingHorizontal: SPACE.md, marginBottom: SPACE.xs },
  label: { flex: 1, minWidth: 0, ...TYPE.label },
});
