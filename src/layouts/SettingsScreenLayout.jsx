import { StatusBar } from 'expo-status-bar';
import React, { useRef } from 'react';
import { Animated, Modal, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useIsFocused, useNavigation, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useScheduleData, useScheduleLayout } from '../context/ScheduleProvider';
import { StudyBackgroundContext } from '../context/StudyBackgroundContext';
import useAppTheme from '../hooks/useAppTheme';
import useScrollEdgeBlur from '../hooks/useScrollEdgeBlur';
import SettingsHeader from '../components/ui/SettingsHeader';
import EdgeGradientScrim from '../components/ui/EdgeGradientScrim';
import DialogCard, { getDialogMotionStyle } from '../components/ui/DialogCard';
import KeyboardAvoidingView from '../components/ui/KeyboardAvoidingView';
import { usesFloatingBottomNavigation } from '../navigation/navigationMetrics';
import { t } from '../utils/i18n';
import { DURATION, EXIT_DURATION } from '../config/motion';
import { SURFACE } from '../config/uiTokens';
import { getSettingsColumnStyle, getSettingsHeaderHeight, getTabBarHeight } from '../config/layoutMetrics';
import { getSettingsRouteTitleKey, SETTINGS_PARENT_SECTIONS, useSettingsPresentation } from './SettingsPresentationContext';
import { resolveStudyBackground } from '../utils/studyBackground';
import useReducedMotionPreference from '../hooks/useReducedMotionPreference';
import usePresence from '../hooks/usePresence';
import useSettingsScreenEnter from '../hooks/useSettingsScreenEnter';

const DIALOG_PADDING = 16;

export default function SettingsScreenLayout({ children, contentContainerStyle, title: titleOverride, coverHeader, headerInset, wideContent = false, panes = false, rightButton, showBackButton, parentTitle, scrollRef, listProps }) {
  const { lang, global: globalSettings } = useScheduleData();
  const { tabBarHeight } = useScheduleLayout();
  const route = useRoute();
  const navigation = useNavigation();
  const focused = useIsFocused();
  const reduceMotion = useReducedMotionPreference();
  const { mounted, progress } = usePresence(focused, {
    enterDuration: DURATION.slow,
    exitDuration: EXIT_DURATION.slow,
    reduceMotion,
  });
  const enterStyle = useSettingsScreenEnter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { embedded, dialog } = useSettingsPresentation();
  
  const { colors: themeColors, colorScheme } = useAppTheme();

  const routeTitleKey = getSettingsRouteTitleKey(route.name, embedded);
  const title = titleOverride || (routeTitleKey && t(routeTitleKey, lang)) || route.name;
  const parentSection = SETTINGS_PARENT_SECTIONS[route.name];
  const accountForm = embedded && parentSection === 'AccountSettings';
  // A dialog rises above the keyboard as a whole. On iOS the scroll view makes the room and follows the field itself.
  const inDialog = accountForm || dialog;
  const parentTitleKey = parentSection === 'SharedSchedulesManager'
    ? 'settings.menu.shared_schedules.title'
    : getSettingsRouteTitleKey(parentSection, embedded);
  const parentName = parentSection === 'Premium' && route.params?.fromTasks === true
    ? t('common.tasks', lang)
    : route.params?.fromSchedule ? t('common.schedule', lang)
    : parentTitle || (parentTitleKey && t(parentTitleKey, lang));
  // A screen that carries its parent's title, such as a share open beside the list, needs no way back to it.
  const parent = parentName === title ? undefined : parentName;
  const closeForm = () => navigation.popTo('AccountSettings');

  const scrollY = useRef(new Animated.Value(0)).current;
  const bottomGap = 16;
  const edges = useScrollEdgeBlur({ scrollY, bottomGap, enabled: !embedded && !panes && globalSettings?.blur !== false });
  const headerHeight = getSettingsHeaderHeight(insets.top);
  
  const safeTabBarHeight = getTabBarHeight(tabBarHeight, insets.bottom);
  const bottomPadding = safeTabBarHeight + bottomGap;

  const column = getSettingsColumnStyle(embedded && wideContent, width);
  const Scroll = listProps ? Animated.FlatList : Animated.ScrollView;
  const screen = route.name === 'TaskAssistant' ? 'assistant' : 'settings';
  const background = resolveStudyBackground(globalSettings?.appearance, screen, themeColors.landscape);
  const Background = background ? require('../components/StudyBackground').default : null;
  const content = (
    <Animated.View style={[styles.container, accountForm && styles.dialogContent, { backgroundColor: themeColors.backgroundColor, paddingLeft: insets.left, paddingRight: insets.right }, !accountForm && enterStyle]}>
      <StatusBar style={(!embedded && coverHeader) || colorScheme === 'dark' ? 'light' : 'dark'} />
      {Background && <Background {...background} />}
      <KeyboardAvoidingView style={[styles.container, accountForm && styles.dialogContent]} enabled={!inDialog && (panes || Platform.OS !== 'ios')}>
        {(embedded || Platform.OS !== 'ios') && (
          <SettingsHeader title={title} cover={coverHeader} scrollY={scrollY} embedded={embedded} parentTitle={parent}
            contentMaxWidth={accountForm ? undefined : column.maxWidth} headerInset={headerInset}
            rightButton={rightButton} showBackButton={showBackButton} onBack={accountForm ? closeForm : undefined} />
        )}
        {panes ? <View style={[styles.container, column]}>{children}</View> : <Scroll
          {...(listProps ? { ...listProps, ListHeaderComponent: children } : { children })}
          {...edges?.scrollProps}
          ref={scrollRef}
          style={Platform.OS === 'web' && !embedded && {
            '--planit-scrollbar-top': `${headerHeight}px`,
            '--planit-scrollbar-bottom': `${safeTabBarHeight}px`,
          }}
          contentContainerStyle={[
            column,
            contentContainerStyle,
            {
              paddingTop: coverHeader ? 0 : embedded ? 20 : headerHeight + 20,
              paddingBottom: embedded ? 24 : bottomPadding
            }
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets={!inDialog}
          onScroll={Animated.event(
            [{ nativeEvent: { contentOffset: { y: scrollY } } }],
            { useNativeDriver: Platform.OS !== 'web' }
          )}
          scrollEventThrottle={16}
        />}
        {!embedded && Platform.OS === 'ios' && (
          <SettingsHeader title={title} cover={coverHeader} scrollY={scrollY} embedded={embedded} parentTitle={parent}
            contentMaxWidth={accountForm ? undefined : column.maxWidth}
            rightButton={rightButton} showBackButton={showBackButton} onBack={accountForm ? closeForm : undefined} />
        )}
        {!embedded && Platform.OS === 'ios' && usesFloatingBottomNavigation(globalSettings?.navigationStyle) && (
          <EdgeGradientScrim
            edge="bottom"
            color={themeColors.backgroundColor}
            height={safeTabBarHeight + 18}
            intensity="subtle"
            blurOpacity={edges?.bottom}
            navigation={{ settings: globalSettings, bottomInset: insets.bottom }}
          />
        )}
      </KeyboardAvoidingView>
    </Animated.View>
  );
  const page = <StudyBackgroundContext.Provider value={!!background}>{content}</StudyBackgroundContext.Provider>;
  if (!accountForm) return page;
  // The settings dialog underneath already dims the app, so the form adds no scrim of its own.
  return (
    <Modal transparent visible={mounted} animationType="none" aria-label={title} onRequestClose={closeForm}>
      <KeyboardAvoidingView style={styles.dialogBackdrop}>
        <DialogCard
          as={Animated.View}
          surface
          wide={false}
          style={[
            styles.dialog,
            { maxHeight: Math.min(760, Math.max(0, height - 2 * DIALOG_PADDING) * 0.92), backgroundColor: themeColors.backgroundColor, borderColor: themeColors.borderColor },
            getDialogMotionStyle(progress, reduceMotion),
          ]}
        >
          {page}
        </DialogCard>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  dialogBackdrop: { flex: 1, padding: DIALOG_PADDING, justifyContent: 'center', alignItems: 'center' },
  dialog: { flexShrink: 1, width: '100%', maxWidth: SURFACE.dialogWidth.md },
  dialogContent: { flexBasis: 'auto', flexShrink: 1, minHeight: 0 },
});
