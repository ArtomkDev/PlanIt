# Graph Report - PlanIt  (2026-12-06)

## Corpus Check
- 415 files · ~565,899 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 15 file(s) not represented in the graph (top: .xml 7, (none) 6, .rules 2)

## Summary
- 4459 nodes · 13573 edges · 195 communities (160 shown, 35 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 101 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `78f6c29b`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- t
- contactData.js
- useReducedMotionPreference
- widgetCore.js
- attachmentService.js
- dependencies
- triggerHaptic
- FileLibraryScreen.jsx
- CookieConsentBanner.web.jsx
- DeleteAccountScreen.jsx
- generateId
- LessonEditor.jsx
- gradientColors.test.cjs
- LessonEditor.jsx
- TabNavigator.jsx
- app.config.js
- taskLessonLinking.js
- NotificationInboxPanel.jsx
- themes.js
- Tasks.jsx
- generate-legal-documents.js
- deviceService.js
- TaskEditor.jsx
- MorphingLoader.jsx
- AttachmentImagePreview.jsx
- passwordResetService.js
- menuItem.test.cjs
- uploadAttachmentDraft
- nativeModuleGuards.test.cjs
- i18n.js
- notificationService.js
- package.json
- SharedScheduleScreen.jsx
- NotificationsScreen.jsx
- GradientScreen.jsx
- Schedule.jsx
- AttachmentImagePreview.jsx
- makeAttachmentError
- scheduleSync.test.cjs
- staticFeatureFlags
- withAndroidPlayCompliance.js
- AdBannerImpl.jsx
- generate-legal-loading-documents.js
- haptics.js
- BreakCard.jsx
- StagedAttachmentImage.jsx
- cookieConsentService.web.js
- gradientColors.js
- withWidgetUpdateScheduler.js
- LegalDocumentScreen.jsx
- shareService.js
- GradientBackground.jsx
- crashlytics.native.js
- adMobCompliance.test.cjs
- firestoreSync.test.cjs
- localStorageDurability.test.cjs
- widgetCore.test.cjs
- app.config.js
- @babel/core
- accountDeletionAuth.test.cjs
- accountDeletionService.test.cjs
- cookieConsent.test.cjs
- scheduleContactValidation.test.cjs
- analytics.web.js
- adInit.native.js
- scheduleRecordMerge.js
- contactData.test.cjs
- passwordPolicy.test.cjs
- passwordResetService.test.cjs
- Graphify Setup
- metro.config.js
- NotificationInboxPanel.jsx
- passwordActionEmailSecurity.test.js
- cookieConsentService.native.js
- crashlytics.web.js
- Account deletion deployment
- AdsContext.native.jsx
- AdsContext.web.jsx
- scheduleValidation.js
- adInit.web.js
- Project Instructions
- devDependencies
- Group.jsx
- SettingRow.jsx
- authServices.js
- DaySchedule.jsx
- overrides
- react-native-pager-view
- build-aab.ps1
- AdBanner.web.jsx
- CookieConsentBanner.native.jsx
- babel.config.js
- index.js
- build-android.ps1
- build-dev.ps1
- graphify.ps1
- publish-legal-docs.ps1
- bottomSheetPresentation.test.cjs
- scheduleSelection.test.cjs
- expo-image
- generate-subject-patterns.cjs
- tabNavigation.test.cjs
- lessonCardLayout.test.cjs
- scheduleSlots.test.cjs
- build-menu.cjs
- normalizeLanguage
- firebase.js
- daySummaryPanel.test.cjs
- lessonViewer.test.cjs
- nativeTheme.test.cjs
- scheduleShortcuts.test.cjs
- scheduleWeekGrid.test.cjs
- settingsRouteTitles.test.cjs
- accountDeletionService.js
- gradientColors.js
- lessonDragLayer.test.cjs
- generate-legal-loading-documents.js
- colorSpectrumPicker.test.cjs
- cookieConsent.test.cjs
- lessonRecurrence.test.cjs
- sidePanel.test.cjs
- workletGlobalShadow.test.cjs
- com.facebook.react.bridge.ReactApplicationContext
- crashlytics.native.js
- GradientBackground.jsx
- makeAttachmentError
- cookieConsentService.web.js
- bundleImports.test.cjs
- scheduleDeletion.test.cjs
- scheduleExport.js
- devicePresentation.test.cjs
- contextMenu.test.cjs
- TaskCard
- keyShortcuts.test.cjs
- localStorageDurability.test.cjs
- sidebarMotion.test.cjs
- load
- scheduleContactValidation.test.cjs
- webFieldFocusRing.test.cjs
- ScheduleWidgetSyncWorker.java
- devDependencies
- withWidgetUpdateScheduler.js
- DaySummaryPanel.jsx
- inferAttachmentMimeType
- firestoreSync.test.cjs
- metro.config.js
- scheduleSpreadsheet.js
- WebThemeStyles.web.jsx
- TimeRangePopover.jsx
- DevScreenshotToggles.jsx
- OnboardingWizard.jsx
- accountDeletionAuth.test.cjs
- accountEmailService.test.cjs
- ScheduleCodeReveal.jsx
- HoverTip.web.jsx
- scheduleDeletion.js
- overrides
- accountDeletion.js
- ScheduleSwitcher.jsx
- Graphify Setup
- analytics.native.js
- useNowTick.js
- AnimatedValue
- AdsContext.native.jsx
- CreateTestScheduleButton.jsx
- Account deletion deployment
- SettingsLayerHost.web.jsx
- overrides
- AdsContext.web.jsx
- load
- SubjectPattern.android.jsx
- adInit.web.js
- button
- Project Instructions
- react-native-pager-view
- options
- AnimatedValue
- docx
- combinedSchedule
- fixture

## God Nodes (most connected - your core abstractions)
1. `t()` - 285 edges
2. `react` - 224 edges
3. `useScheduleData()` - 177 edges
4. `react-native` - 168 edges
5. `triggerHaptic()` - 118 edges
6. `AppButton()` - 104 edges
7. `useReducedMotionPreference()` - 87 edges
8. `phosphor-react-native` - 78 edges
9. `@babel/core` - 78 edges
10. `scripts` - 77 edges

## Surprising Connections (you probably didn't know these)
- `mountLegalDocument()` --indirect_call--> `t()`  [INFERRED]
  tests/i18n.test.cjs → src/utils/i18n.js
- `tr()` --calls--> `t()`  [EXTRACTED]
  tests/lessonEditorButtons.test.cjs → src/utils/i18n.js
- `tr()` --calls--> `t()`  [EXTRACTED]
  tests/lessonEditorDialog.test.cjs → src/utils/i18n.js
- `mountLegalDocument()` --indirect_call--> `normalizeLanguage()`  [INFERRED]
  tests/i18n.test.cjs → src/utils/i18n.js
- `mount()` --indirect_call--> `PlanItSidebar()`  [INFERRED]
  tests/planItSidebar.test.cjs → src/navigation/PlanItSidebar.jsx

## Import Cycles
- None detected.

## Communities (195 total, 35 thin omitted)

### Community 0 - "t"
Cohesion: 0.06
Nodes (104): @react-navigation/native, CreateTestScheduleButton(), ScheduleCycleEditor(), styles, SchedulePreferencesEditor(), styles, AppSwitch(), getSize() (+96 more)

### Community 1 - "contactData.js"
Cohesion: 0.11
Nodes (39): FacebookIcon(), InstagramIcon(), TelegramIcon(), WhatsAppIcon(), CONTACT_COLOR_OPTIONS, CONTACT_ICON_OPTIONS, ICONS, LINK_TYPES (+31 more)

### Community 2 - "useReducedMotionPreference"
Cohesion: 0.06
Nodes (61): CalendarGrid(), DayCell, dayLabelFormatters, formatDayLabel(), sameDay(), styles, AppBlur(), formatBadge() (+53 more)

### Community 3 - "widgetCore.js"
Cohesion: 0.07
Nodes (73): SettingsActionRow(), styles, getIconComponent(), normalizeSelection(), TaskScheduleFilterContext, TaskScheduleFilterProvider(), buildTaskEditorSessionKey(), colorWithAlpha() (+65 more)

### Community 4 - "attachmentService.js"
Cohesion: 0.03
Nodes (77): scripts, android, build, build:aab, build:apk, build:dev, build:test-apk, build:ultimate (+69 more)

### Community 5 - "dependencies"
Cohesion: 0.05
Nodes (38): configureAuthEmailTemplates(), createAuthEmailTemplateConfig(), COPY, createAccountActionEmailContent(), escapeHtml(), normalizeAccountEmailLocale(), WORDMARKS, ACCOUNT_ACTION_HANDLER_BASE_URL (+30 more)

### Community 6 - "triggerHaptic"
Cohesion: 0.08
Nodes (63): @gorhom/bottom-sheet, react-native-reanimated, react-native-safe-area-context, CalendarSheet(), CalendarSheetContent(), styles, ImportScheduleModal(), styles (+55 more)

### Community 7 - "FileLibraryScreen.jsx"
Cohesion: 0.07
Nodes (49): AppToolbar(), styles, getSidePanelWidth(), PANEL_WIDTHS, SidePanel(), styles, APP_HEADER_BODY_HEIGHT, APP_HEADER_SAFE_TOP_MIN (+41 more)

### Community 8 - "CookieConsentBanner.web.jsx"
Cohesion: 0.14
Nodes (26): ConsentCategory(), CookieConsentBanner(), getButtonTheme(), PALETTE, styles, AppDialog(), styles, DIALOG_WINDOW_MARGIN (+18 more)

### Community 9 - "DeleteAccountScreen.jsx"
Cohesion: 0.07
Nodes (56): phosphor-react-native, react, react-native, styles, BREAK_PRESETS, DURATION_PRESETS, styles, BUTTON_SIZES (+48 more)

### Community 10 - "generateId"
Cohesion: 0.17
Nodes (22): expo-file-system, expo-sharing, DOCUMENT_BRAND_NAME, getDocumentBranding(), downloadWebFile(), SHARED_FILE_CACHE_DIR, shareLocalFile(), createScheduleWordDocument() (+14 more)

### Community 11 - "LessonEditor.jsx"
Cohesion: 0.05
Nodes (42): @babel/core@^7.26.0, @babel/core, assert, babel, compileModule(), contacts, fs, Module (+34 more)

### Community 12 - "gradientColors.test.cjs"
Cohesion: 0.06
Nodes (60): attachmentManifestQueue, CACHE_FRESH_STATUSES, canUseCachedAttachment(), cleanupRejectedNativePickerAssets(), componentToHex(), COMPRESSIBLE_IMAGE_MIME_TYPES, compressNativeImageAttachment(), compressWebImageAttachment() (+52 more)

### Community 13 - "LessonEditor.jsx"
Cohesion: 0.08
Nodes (54): isInRange(), ScheduleTimeEditor(), AppButton(), AppIconPickerGrid(), formatIconKey(), styles, SheetFlatList, getIconButtonColors() (+46 more)

### Community 14 - "TabNavigator.jsx"
Cohesion: 0.15
Nodes (33): buildDayTimeline(), buildLessonTimes(), buildScheduleSlots(), countOverflow(), describeScheduleSlots(), extendScheduleSlots(), getBreakDuration(), getGrowthBreak() (+25 more)

### Community 15 - "app.config.js"
Cohesion: 0.09
Nodes (18): androidAdMobAppId, firebaseAuthLinkHost, firebaseProjectId, googleDemoAppIds, iosAdMobAppId, nativeFirebaseProjectIds, shareLinkIntentFilters, versionCode (+10 more)

### Community 16 - "taskLessonLinking.js"
Cohesion: 0.11
Nodes (44): expo, expo-notifications, react-native-android-widget, applyWidgetCloudSchedule(), buildScheduleWidgetModel(), buildScheduleWidgetSnapshot(), cancelWidgetRefresh(), clearWidgetData() (+36 more)

### Community 17 - "NotificationInboxPanel.jsx"
Cohesion: 0.13
Nodes (19): ScheduleDateContext, useScheduleDate(), CARD_EXPAND_ANIMATION, configureCardLayoutAnimation(), dateFormatters, FILTERS, formatLongDate(), formatShortTime() (+11 more)

### Community 18 - "themes.js"
Cohesion: 0.09
Nodes (45): createDefaultData(), applyCommittedSync(), createSessionDefaultData(), getActiveScheduleFromData(), hasDirtyScheduleData(), isNonRetryableCloudPayloadError(), isSameGlobalDraft(), logSyncDiagnostic() (+37 more)

### Community 19 - "Tasks.jsx"
Cohesion: 0.05
Nodes (34): babel, catalogs, checkCharacters(), errors, fs, logical, logicalKey(), parse() (+26 more)

### Community 20 - "generate-legal-documents.js"
Cohesion: 0.04
Nodes (18): { act, create }, assert, babel, compiled, documentBranding, exportsUtil, fs, i18n (+10 more)

### Community 21 - "deviceService.js"
Cohesion: 0.05
Nodes (3): CredentialManagerCallback<Void, ClearCredentialException>, CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException>, CredentialManagerCallback<GetCredentialResponse, GetCredentialException>

### Community 22 - "TaskEditor.jsx"
Cohesion: 0.10
Nodes (41): APPLE_CLIENT_ID, APPLE_JWKS, APPLE_KEY_ID, APPLE_KEYS_URL, APPLE_PRIVATE_KEY, APPLE_TEAM_ID, assertAppleIdentityMatchesFirebaseUser(), assertSessionAtOrAfterCutoff() (+33 more)

### Community 23 - "MorphingLoader.jsx"
Cohesion: 0.04
Nodes (43): cli, fs, os, path, root, { spawnSync }, temporary, temporaryRoot (+35 more)

### Community 24 - "AttachmentImagePreview.jsx"
Cohesion: 0.11
Nodes (25): clampIndex(), DISMISS_GRADIENT_COLORS, DISMISS_GRADIENT_LOCATIONS, GALLERY_SPRING, getAttachmentLoadKey(), getAttachmentPreviewUri(), getAttachmentRenderRevision(), getContainedImageSize() (+17 more)

### Community 25 - "passwordResetService.js"
Cohesion: 0.10
Nodes (25): App(), PlanItApp(), expo-status-bar, NativeThemeStyles(), WebThemeStyles(), AttachmentImagePreviewProvider(), EditorContext, EditorProvider() (+17 more)

### Community 26 - "menuItem.test.cjs"
Cohesion: 0.10
Nodes (16): { act, create }, assert, babel, compiled, { default: MenuItem, formatBadge, getMenuItemColors }, { default: SectionLabel }, fs, load() (+8 more)

### Community 27 - "uploadAttachmentDraft"
Cohesion: 0.11
Nodes (50): AttachmentImagePreview(), dedupeImageAttachments(), getAttachmentIdentity(), AttachmentManager(), getAttachmentKindIcon(), hasFinePointer(), styles, AttachmentImagePreviewContext (+42 more)

### Community 28 - "nativeModuleGuards.test.cjs"
Cohesion: 0.07
Nodes (36): advancedColorPickerPath, angles, assert, authScreenPath, babel, breakCardPath, colors, colorSpectrumPickerPath (+28 more)

### Community 29 - "i18n.js"
Cohesion: 0.07
Nodes (35): concurrency, cancel-in-progress, group, runs-on, steps, timeout-minutes, NODE_OPTIONS, jobs (+27 more)

### Community 30 - "notificationService.js"
Cohesion: 0.05
Nodes (89): DAILY_SUMMARY_DAYS, DEFAULT_DAILY_SUMMARY, LOCAL_NOTIFICATION_TYPES, NOTIFICATION_TYPE_CONFIG, accountStores, acquireAccountNotifications(), acquireLocalFeed(), getNextUpcomingAt() (+81 more)

### Community 31 - "package.json"
Cohesion: 0.03
Nodes (91): dependencies, expo@~57.0.33, expo-apple-authentication@~57.0.2, expo-blur@~57.0.3, expo-build-properties@~57.0.24, expo-clipboard@~57.0.2, expo-constants@~57.0.17, expo-crypto@~57.0.4 (+83 more)

### Community 32 - "SharedScheduleScreen.jsx"
Cohesion: 0.13
Nodes (41): getSharedSchedulePreviewPageWidth(), MorphingLoader(), useSharedScheduleActions(), useSharedScheduleClock(), SharedScheduleScreen(), styles, SharedScheduleDetails(), styles (+33 more)

### Community 33 - "NotificationsScreen.jsx"
Cohesion: 0.07
Nodes (22): { act, create }, assert, assertButton(), assertIconButton(), babel, buttons(), byLabel(), colors (+14 more)

### Community 34 - "GradientScreen.jsx"
Cohesion: 0.08
Nodes (25): { act, create }, assert, babel, calendar(), colors, compiled, fs, iconPicker() (+17 more)

### Community 35 - "Schedule.jsx"
Cohesion: 0.14
Nodes (30): cancelDeviceSyncCleanup(), cleanupStateByUser, commitCloudEntities(), createMissingGlobalData(), deleteUserSchedule(), ensureVersioning(), fromCloudDocument(), getAddedAttachmentReferences() (+22 more)

### Community 36 - "AttachmentImagePreview.jsx"
Cohesion: 0.18
Nodes (33): cacheAttachmentFromLocalUri(), canUseNativeAttachmentCache(), canUseWebAttachmentCache(), clearAllLocalAttachmentCaches(), deleteLocalAttachmentCache(), deleteWebAttachmentCacheRecord(), ensureDirectory(), getAttachmentCacheDirectory() (+25 more)

### Community 37 - "makeAttachmentError"
Cohesion: 0.20
Nodes (33): addOverride(), applyLessonEdit(), applyLessonRecurrence(), applyLessonSlotSelection(), buildLessonRanges(), createId(), deleteLessonRecurrence(), ensureLegacyConflictSeries() (+25 more)

### Community 38 - "scheduleSync.test.cjs"
Cohesion: 0.07
Nodes (16): { act, create }, assert, babel, colors, compiled, dialogStub, fs, i18n (+8 more)

### Community 39 - "staticFeatureFlags"
Cohesion: 0.50
Nodes (4): reanimated, staticFeatureFlags, ANDROID_SYNCHRONOUSLY_UPDATE_UI_PROPS, FORCE_REACT_RENDER_FOR_SETTLED_ANIMATIONS

### Community 40 - "withAndroidPlayCompliance.js"
Cohesion: 0.12
Nodes (30): assertWebsiteDocumentsCurrent(), buildGeneratedSource(), { createHash }, decodeEntities(), DEFAULT_SOURCE_DIR, DOCUMENTS, ensureDirectoryFor(), extractMetadata() (+22 more)

### Community 41 - "AdBannerImpl.jsx"
Cohesion: 0.07
Nodes (23): { act, create }, animations, assert, babel, dragLayer, grid, lesson, load() (+15 more)

### Community 42 - "generate-legal-loading-documents.js"
Cohesion: 0.16
Nodes (27): DayPager, PagerPage, styles, DAY_LABEL_OPTIONS, DayButton, dayLabelFormatters, formatDayAccessibilityLabel(), parseStartDayNumber() (+19 more)

### Community 43 - "haptics.js"
Cohesion: 0.22
Nodes (30): assertScheduleWritesAllowed(), clearLocalSchedule(), decodeRecoverySnapshots(), decodeScheduleCandidate(), deletedAccountScopes, fingerprintRaw(), getChunkDescriptor(), getChunkKeys() (+22 more)

### Community 45 - "StagedAttachmentImage.jsx"
Cohesion: 0.08
Nodes (29): dependencies, firebase-admin@^14.2.0, firebase-functions@^7.3.2, @google-cloud/firestore@^9.0.0, @google-cloud/storage@^8.1.0, jose@^6.2.3, nodemailer@^10.1.4, @simplewebauthn/server@14.0.3 (+21 more)

### Community 46 - "cookieConsentService.web.js"
Cohesion: 0.13
Nodes (26): ContextMenu(), moveFocus(), getDayColumnMaxWidth(), getScheduleHeaderHeight(), DayScheduleContext, DayScheduleProvider(), NotificationDrawerContext, useNotificationDrawer() (+18 more)

### Community 47 - "gradientColors.js"
Cohesion: 0.23
Nodes (30): getLessonRange(), rangesOverlap(), deleteScheduleLesson(), buildDayData(), buildSlotMap(), createDayDataLookup(), createLessonMoveCheck(), createLessonSwapCheck() (+22 more)

### Community 48 - "withWidgetUpdateScheduler.js"
Cohesion: 0.10
Nodes (24): areValuesEquivalent(), getScheduleDataFingerprint(), isCompositeValue(), normalizeForFingerprint(), normalizeScalar(), normalizeScheduleData(), sortSchedulesById(), assert (+16 more)

### Community 49 - "LegalDocumentScreen.jsx"
Cohesion: 0.08
Nodes (23): focus(), { act, create }, assert, babel, compiled, flattenStyle(), fs, getOverlayOpacity() (+15 more)

### Community 50 - "shareService.js"
Cohesion: 0.17
Nodes (13): { act, create }, assert, babel, fs, load(), Module, mount(), mountDay() (+5 more)

### Community 51 - "GradientBackground.jsx"
Cohesion: 0.13
Nodes (24): useCalendarLogic(), useKeyBindings(), getNavigationPlacement(), PlanItSidebar(), RailTooltip(), runTiming(), SidebarItem, styles (+16 more)

### Community 52 - "crashlytics.native.js"
Cohesion: 0.15
Nodes (25): clamp(), ColorSpectrumPicker(), getAccessibleLabel(), getSliderKeyValue(), getValidColor(), HUE_COLORS, INDICATOR_SHADOW, styles (+17 more)

### Community 53 - "adMobCompliance.test.cjs"
Cohesion: 0.11
Nodes (23): { act, create }, assert, babel, baseMocks(), colors, compiled, conflict, editorMocks() (+15 more)

### Community 54 - "firestoreSync.test.cjs"
Cohesion: 0.07
Nodes (10): { act, create }, assert, babel, compiled, fs, i18n, path, React (+2 more)

### Community 56 - "widgetCore.test.cjs"
Cohesion: 0.09
Nodes (18): { act, create }, assert, babel, colors, compiled, conflict(), fs, load() (+10 more)

### Community 57 - "app.config.js"
Cohesion: 0.12
Nodes (25): KEY_BINDING_ACTIONS, KEY_BINDING_SCOPES, DEFAULT_VALUE, KeyBindingsContext, KeyBindingsProvider(), useShortcutHandlers(), SCHEDULE_SHORTCUTS, useScheduleShortcuts() (+17 more)

### Community 58 - "@babel/core"
Cohesion: 0.10
Nodes (19): { act, create }, animatedNative(), assert, babel, colors, compiled, dialogSurface, fs (+11 more)

### Community 59 - "accountDeletionAuth.test.cjs"
Cohesion: 0.21
Nodes (23): formatDuration(), Lesson(), LiveStatus(), SharedSchedulePreview(), styles, WeekNumber(), dayLessonTimes(), daysFromToday() (+15 more)

### Community 60 - "accountDeletionService.test.cjs"
Cohesion: 0.10
Nodes (18): { act, create }, AnimatedValue, animation(), assert, babel, colors, compiled, elements() (+10 more)

### Community 61 - "cookieConsent.test.cjs"
Cohesion: 0.09
Nodes (23): appBlurPath, assert, attachmentPreviewCallSitePaths, attachmentPreviewContextPath, attachmentPreviewPath, babel, bottomSheetPath, fs (+15 more)

### Community 62 - "scheduleContactValidation.test.cjs"
Cohesion: 0.09
Nodes (22): { act, create }, assert, babel, clocks, compiled, environment, flatten(), fs (+14 more)

### Community 64 - "adInit.native.js"
Cohesion: 0.10
Nodes (21): react-test-renderer, assert, babel, compile(), en, fs, LEGAL_LANGUAGE_NAMES, Module (+13 more)

### Community 65 - "scheduleRecordMerge.js"
Cohesion: 0.18
Nodes (18): @react-native-async-storage/async-storage@2.2.0, @react-native-async-storage/async-storage, hasServerAccountDeletionReceipt(), isAccountDeletionReceiptId(), clearSharedFileCache(), clearLegalAcceptance(), clearAccountSchedulesAndFiles(), clearLocalAccountData() (+10 more)

### Community 66 - "contactData.test.cjs"
Cohesion: 0.09
Nodes (20): { act, create }, assert, babel, { buildScheduleSlots }, { createCollegeTestSchedule }, { createPerceptualGradientStops, getReadableForeground }, { createUniversityContentSchedule }, fs (+12 more)

### Community 67 - "passwordPolicy.test.cjs"
Cohesion: 0.09
Nodes (15): { act, create }, assert, babel, compiled, fs, i18n, load(), mocks (+7 more)

### Community 68 - "passwordResetService.test.cjs"
Cohesion: 0.09
Nodes (13): { act, create }, AnimatedValue, assert, babel, date(), fixture(), lesson, load() (+5 more)

### Community 69 - "Graphify Setup"
Cohesion: 0.11
Nodes (19): assert, babel, cleanSchedule(), compileCommonJsModule(), createCloudHarness(), createSchedule(), createWidgetHarness(), fs (+11 more)

### Community 70 - "metro.config.js"
Cohesion: 0.13
Nodes (17): AdBanner(), isExpoGo, AdBannerImpl(), styles, AD_UNITS, GOOGLE_DEMO_BANNER_IDS, productionBannerId, testBannerId (+9 more)

### Community 71 - "NotificationInboxPanel.jsx"
Cohesion: 0.11
Nodes (31): completePasswordReset(), verifyPasswordResetRequest(), AnimatedGradientBackground(), AnimatedIconSlot(), AUTH_LAYOUT_ANIMATION, AuthMorphingLoader(), AuthScreen(), configureAuthLayoutAnimation() (+23 more)

### Community 72 - "passwordActionEmailSecurity.test.js"
Cohesion: 0.16
Nodes (19): advanceFrameWindow(), ANGLE_OPTIONS, buildPath(), clamp01(), clockwiseLerpAngle(), createFrameWindow(), createRandomFrame(), createRenderState() (+11 more)

### Community 73 - "cookieConsentService.native.js"
Cohesion: 0.11
Nodes (16): absoluteFill, { act, create }, assert, assertFillsParent(), babel, createAnimationClock(), filename, flatten() (+8 more)

### Community 74 - "crashlytics.web.js"
Cohesion: 0.11
Nodes (16): ACCENTS, { act, create }, assert, babel, compiled, fs, load(), MODES (+8 more)

### Community 75 - "Account deletion deployment"
Cohesion: 0.10
Nodes (9): assert, authHandler, babel, context, fs, path, socialHandler, test (+1 more)

### Community 76 - "AdsContext.native.jsx"
Cohesion: 0.29
Nodes (18): consumeChallenge(), createAuthenticationOptions(), createRegistrationOptions(), getBearerIdentity(), getClientIp(), getRestorableUser(), hashChallenge(), limitRequests() (+10 more)

### Community 77 - "AdsContext.web.jsx"
Cohesion: 0.24
Nodes (15): SubjectPattern(), useDaySchedule(), useNowTick(), ActiveHighlight, AnimatedWaveGradient, BackgroundPattern, getPatternPositions(), getTimerState() (+7 more)

### Community 78 - "scheduleValidation.js"
Cohesion: 0.22
Nodes (34): assertImportShape(), clampNumber(), cleanColor(), cleanId(), cleanIdArray(), cleanIsoDate(), cleanOptionalString(), cleanString() (+26 more)

### Community 79 - "adInit.web.js"
Cohesion: 0.11
Nodes (31): APPEAR_COLUMN, APPEAR_ROW, ARROW_STEPS, capitalize(), DayHeader, EmptySlot(), getElementAnchor(), getMenuAnchor() (+23 more)

### Community 80 - "Project Instructions"
Cohesion: 0.20
Nodes (12): db, boundedText(), createDeviceRevocationPatch(), createInstallationId(), DEVICE_STATUS, ENDED_AUTH_SESSION_CODES, expireInactiveDevices(), getDeviceInfo() (+4 more)

### Community 81 - "devDependencies"
Cohesion: 0.12
Nodes (16): { act, create }, assert, babel, { buildScheduleExport }, compiled, date(), fixture(), fs (+8 more)

### Community 82 - "Group.jsx"
Cohesion: 0.06
Nodes (29): { act, create }, assert, babel, user, compiled, load(), Module, mountRoot() (+21 more)

### Community 84 - "authServices.js"
Cohesion: 0.11
Nodes (50): expo-apple-authentication, expo-constants, @react-native-google-signin/google-signin, formatAppleFullName(), getAppleOAuthLocale(), getSocialAuthErrorKey(), isCancelledSocialAuthError(), parsePendingWebRedirect() (+42 more)

### Community 85 - "DaySchedule.jsx"
Cohesion: 0.29
Nodes (6): APP_HEADER_CONTENT_GAP, gapEnter, gapExit, styles, timelineTransition, isLowEndDevice

### Community 86 - "overrides"
Cohesion: 0.18
Nodes (15): getMediaQuery(), useCoarsePointer(), createLiftedLessonStore(), DragContext, GLIDE_SPRING, LessonDragArea(), refusesCard(), SHOW_SPRING (+7 more)

### Community 87 - "react-native-pager-view"
Cohesion: 0.11
Nodes (9): assert, babel, fs, loadService(), Module, path, servicePath, test (+1 more)

### Community 88 - "build-aab.ps1"
Cohesion: 0.13
Nodes (16): { act, create }, adConfigPath, AnimatedValue, assert, babel, compiledComponents, fs, loadAdComponent() (+8 more)

### Community 89 - "AdBanner.web.jsx"
Cohesion: 0.13
Nodes (13): assert, babel, compileWithMocks(), dayAt(), FakeTimestamp, fs, loadNotificationService(), Module (+5 more)

### Community 90 - "CookieConsentBanner.native.jsx"
Cohesion: 0.11
Nodes (13): AnimatedValue, animations, assert, babel, { default: Popover, getPopoverFrame, getPopoverMotion }, loadModule(), Module, native (+5 more)

### Community 91 - "babel.config.js"
Cohesion: 0.15
Nodes (15): { act, create }, assert, babel, compiled, fs, { getStateFromPath, getPathFromState }, load(), Module (+7 more)

### Community 92 - "index.js"
Cohesion: 0.12
Nodes (16): { act, create }, assert, babel, compiled, fs, host(), i18n, load() (+8 more)

### Community 93 - "build-android.ps1"
Cohesion: 0.14
Nodes (13): {
  AndroidConfig,
  withAndroidManifest,
  withAppBuildGradle,
  withFinalizedMod,
  withGradleProperties,
  withProjectBuildGradle,
}, fs, patchAppBuildGradle(), patchProjectBuildGradle(), path, removeGeneratedBlock(), upsertGradleProperty(), withAndroidPlayCompliance() (+5 more)

### Community 94 - "build-dev.ps1"
Cohesion: 0.19
Nodes (21): createAccountEmailError(), createPasswordResetNavigationUrl(), findPasswordResetRequest(), getAccountEmailEndpoint(), hasPasswordProvider(), NESTED_LINK_PARAMS, normalizeAccountEmailLanguage(), normalizePasswordAction() (+13 more)

### Community 95 - "graphify.ps1"
Cohesion: 0.16
Nodes (23): useTaskActions(), copyScheduleAttachments(), createAttachmentReference(), deleteLocalAttachmentCaches(), getAttachmentContentDisposition(), getAttachmentFileId(), getAttachmentLibraryMap(), getAttachmentUploadUserId() (+15 more)

### Community 96 - "publish-legal-docs.ps1"
Cohesion: 0.14
Nodes (15): { act, create }, animatedMock(), assert, babel, compiled, flatten(), fs, i18n (+7 more)

### Community 97 - "bottomSheetPresentation.test.cjs"
Cohesion: 0.12
Nodes (13): { act, create }, assert, babel, compiled, fs, load(), Module, path (+5 more)

### Community 98 - "scheduleSelection.test.cjs"
Cohesion: 0.14
Nodes (17): { act, create }, assert, babel, colors, compiled, copyUtils, i18n, ids (+9 more)

### Community 99 - "expo-image"
Cohesion: 0.40
Nodes (3): expo-image@~57.0.5, expo-image, SOURCES

### Community 100 - "generate-subject-patterns.cjs"
Cohesion: 0.12
Nodes (14): babel, check, definitions, escape(), fs, imports, manifestPath, output (+6 more)

### Community 101 - "tabNavigation.test.cjs"
Cohesion: 0.12
Nodes (16): { act, create }, assert, babel, compileStrict(), filename, formatBadge(), Module, mountBar() (+8 more)

### Community 102 - "lessonCardLayout.test.cjs"
Cohesion: 0.12
Nodes (14): { act, create }, assert, babel, fs, lesson, LessonCardPure, loadLessonCard(), Module (+6 more)

### Community 103 - "scheduleSlots.test.cjs"
Cohesion: 0.13
Nodes (13): { applyLessonRecurrence }, assert, babel, { deleteScheduleLesson, deleteLessonsAfterSlot }, flexibleSchedule(), fs, load(), Module (+5 more)

### Community 104 - "build-menu.cjs"
Cohesion: 0.16
Nodes (9): version, chooseAction(), { emitKeypressEvents }, legalOptions, main(), mainOptions, { spawnSync }, { styleText } (+1 more)

### Community 105 - "normalizeLanguage"
Cohesion: 0.27
Nodes (12): getLegalDocument(), LEGAL_DOCUMENT_TYPES, LEGAL_DOCUMENTS, LEGAL_DOCUMENTS_UK, claimEntryLegalAcceptance(), hasLegalAcceptance(), readAcceptance(), recordLegalAcceptance() (+4 more)

### Community 106 - "firebase.js"
Cohesion: 0.07
Nodes (31): firebase, buildId, { createHash }, files, fs, index, metadata, output (+23 more)

### Community 107 - "daySummaryPanel.test.cjs"
Cohesion: 0.13
Nodes (12): { act, create }, assert, babel, lessons, load(), Module, panelModule, path (+4 more)

### Community 108 - "lessonViewer.test.cjs"
Cohesion: 0.14
Nodes (10): { act, create }, assert, babel, compiled, load(), Module, path, React (+2 more)

### Community 109 - "nativeTheme.test.cjs"
Cohesion: 0.14
Nodes (12): { act, create }, assert, babel, compiled, fs, load(), Module, mount() (+4 more)

### Community 110 - "scheduleShortcuts.test.cjs"
Cohesion: 0.14
Nodes (14): { act, create }, assert, babel, context, { default: useScheduleShortcuts, SCHEDULE_SHORTCUTS }, keyBindings, keyShortcuts, load() (+6 more)

### Community 111 - "scheduleWeekGrid.test.cjs"
Cohesion: 0.17
Nodes (13): assert, babel, { buildWeekGrid, getWeekGridDayIndexes, getWeekGridRowTime, showAllWeekGridDays, suggestWeekGridOwnTime }, { canUndoLessonMove, undoLessonMove, createLessonMoveCheck, createLessonSwapCheck, moveScheduleLesson, planLessonMove, swapScheduleLessons }, fs, load(), makeSchedule(), Module (+5 more)

### Community 112 - "settingsRouteTitles.test.cjs"
Cohesion: 0.12
Nodes (8): { act, create }, assert, babel, fs, Module, path, React, test

### Community 113 - "accountDeletionService.js"
Cohesion: 0.21
Nodes (14): beginAccountDeletion(), deleteAllUserData(), AccountDataDeletionError, collectStorageItems(), createStepError(), deleteAllUserCloudData(), deleteAttachmentStorage(), deleteOwnedShares() (+6 more)

### Community 114 - "gradientColors.js"
Cohesion: 0.24
Nodes (15): clampLocation(), computeReadableForeground(), createPerceptualGradientStops(), getContrastSamples(), getRawStops(), getReadableForeground(), interpolateGradientColor(), interpolatePerceptualColor() (+7 more)

### Community 115 - "lessonDragLayer.test.cjs"
Cohesion: 0.16
Nodes (11): { act, create }, assert, babel, createRuntime(), loadPure(), Module, monday, path (+3 more)

### Community 116 - "generate-legal-loading-documents.js"
Cohesion: 0.22
Nodes (13): cleanLoadingTag(), DOCUMENTS, extractDocumentBody(), fs, generateLoadingMdxBody(), getLineCount(), getRoleClass(), getWidthClass() (+5 more)

### Community 117 - "colorSpectrumPicker.test.cjs"
Cohesion: 0.18
Nodes (12): { act, create }, assert, babel, compiled, getSlider(), load(), Module, mountPicker() (+4 more)

### Community 118 - "cookieConsent.test.cjs"
Cohesion: 0.18
Nodes (11): assert, babel, compileCommonJsModule(), createBrowserMock(), fs, Module, motion, mountBanner() (+3 more)

### Community 119 - "lessonRecurrence.test.cjs"
Cohesion: 0.16
Nodes (11): assert, babel, compileCommonJsModule(), createSchedule(), fs, Module, path, recurrence (+3 more)

### Community 120 - "sidePanel.test.cjs"
Cohesion: 0.18
Nodes (12): { act, create }, animatedAt(), assert, babel, flatten(), loadPanel(), Module, mount() (+4 more)

### Community 121 - "workletGlobalShadow.test.cjs"
Cohesion: 0.18
Nodes (12): assert, babel, calleeName(), collectWorklets(), fs, GESTURE_CALLBACKS, isFunction(), isGestureChain() (+4 more)

### Community 123 - "crashlytics.native.js"
Cohesion: 0.27
Nodes (10): @react-native-firebase/crashlytics@^24.0.0, @react-native-firebase/crashlytics, consoleErrorReports, createSanitizedError(), initGlobalErrorHandling(), logCrashlyticsError(), logCrashlyticsMessage(), sanitizeText() (+2 more)

### Community 124 - "GradientBackground.jsx"
Cohesion: 0.31
Nodes (12): computeGradientSurfaceStyle(), createGradientDefinition(), formatStopPosition(), getGradientAngleFromPoints(), getGradientBackgroundStyle(), getGradientSurfaceStyle(), getPointValue(), normalizeAngle() (+4 more)

### Community 125 - "makeAttachmentError"
Cohesion: 0.23
Nodes (13): getAndroidDownloadDirectoryUri(), getAuthorizedAttachmentBytes(), getBlobFromUri(), getCachedAndroidDownloadDirectoryUri(), isRemoteUri(), isSafUri(), makeAttachmentError(), prepareAndroidDownloadAttachment() (+5 more)

### Community 126 - "cookieConsentService.web.js"
Cohesion: 0.45
Nodes (12): clearConsentExpiryTimer(), createBrowserEvent(), dispatchConsentChange(), getBrowserWindow(), isConsentStatus(), readCookieConsent(), removeStoredConsent(), requestCookiePreferences() (+4 more)

### Community 127 - "bundleImports.test.cjs"
Cohesion: 0.17
Nodes (6): assert, babel, fs, Module, path, test

### Community 128 - "scheduleDeletion.test.cjs"
Cohesion: 0.14
Nodes (13): assert, babel, compileCommonJsModule(), { deleteScheduleLesson, removeScheduleEntity }, deletionPath, fs, lessonRecurrence, Module (+5 more)

### Community 129 - "scheduleExport.js"
Cohesion: 0.26
Nodes (13): asList(), buildScheduleExport(), buildScheduleWeekCalendar(), calendarDateKey(), capitalize(), getScheduleExportCalendarRange(), getScheduleExportSettings(), PAGE_MARGINS (+5 more)

### Community 130 - "devicePresentation.test.cjs"
Cohesion: 0.14
Nodes (20): DeviceManager(), confirmSignOut(), renderDevice(), renderSection(), signOutDevice(), formatDeviceActivity(), getDeviceActivity(), getDevicePresentation() (+12 more)

### Community 131 - "contextMenu.test.cjs"
Cohesion: 0.20
Nodes (9): { act, create }, assert, babel, loadMenu(), Module, path, React, renderMenu() (+1 more)

### Community 132 - "TaskCard"
Cohesion: 0.24
Nodes (11): getDimmedCardColor(), getDimmedGradientForText(), getTaskIconPatternPositions(), getTaskTextColor(), TaskCard, TaskCheckboxIcon(), TaskIconPattern, withAlpha() (+3 more)

### Community 133 - "keyShortcuts.test.cjs"
Cohesion: 0.18
Nodes (9): assert, babel, {
  findKeyBindingConflict, getEventChord, isReservedShortcut, keepsOwnKeys, matchShortcut, resolveKeyBindings, splitShortcut,
  toAriaKeyShortcuts,
}, { getTipPosition }, keyBindings, load(), Module, path (+1 more)

### Community 134 - "localStorageDurability.test.cjs"
Cohesion: 0.20
Nodes (8): assert, babel, compileModule(), fs, loadStorageModule(), Module, path, test

### Community 135 - "sidebarMotion.test.cjs"
Cohesion: 0.20
Nodes (11): assert, babel, compiled, createClock(), {
  createTooltipController, getSidebarTransition, getTooltipTransition, shouldAnimateToggle,
}, createTooltips(), fs, load() (+3 more)

### Community 136 - "load"
Cohesion: 0.17
Nodes (10): load(), loadScheduleEditor(), Module, mountAutoSave(), mountImport(), mountOnboarding(), mountProvider(), mountScheduleControl() (+2 more)

### Community 137 - "scheduleContactValidation.test.cjs"
Cohesion: 0.22
Nodes (8): assert, babel, baseSchedule, fs, Module, path, srcRoot, test

### Community 138 - "webFieldFocusRing.test.cjs"
Cohesion: 0.20
Nodes (11): { act, create }, assert, babel, css(), fs, loadWebThemeStyles(), Module, path (+3 more)

### Community 140 - "devDependencies"
Cohesion: 0.17
Nodes (12): devDependencies, @babel/plugin-transform-dynamic-import@^7.29.7, cross-env@^7.0.3, fake-indexeddb@^6.2.5, @firebase/rules-unit-testing@^4.0.1, react-test-renderer@^19.2.3, @resvg/resvg-js@2.6.2, @babel/plugin-transform-dynamic-import (+4 more)

### Community 141 - "withWidgetUpdateScheduler.js"
Cohesion: 0.25
Nodes (10): {
  AndroidConfig,
  withAndroidManifest,
  withAppBuildGradle,
  withFinalizedMod,
  withMainApplication,
}, coreProviderSource(), fs, moduleSource(), packageSource(), path, PERMISSIONS, schedulerSource() (+2 more)

### Community 142 - "DaySummaryPanel.jsx"
Cohesion: 0.21
Nodes (14): getAccentTextColor(), getReadableTextColor(), BreakCard(), styles, CardIcon(), ICONS, DaySummaryPanel(), getDayFocus() (+6 more)

### Community 143 - "inferAttachmentMimeType"
Cohesion: 0.40
Nodes (11): buildPickResult(), createDraftAttachment(), getAssetFile(), getAssetName(), getAssetSize(), inferAttachmentMimeType(), isAttachmentMimeTypeAllowed(), isOversizedImageCompressionCandidate() (+3 more)

### Community 144 - "firestoreSync.test.cjs"
Cohesion: 0.20
Nodes (8): assert, babel, firestorePath, fs, loadFirestore(), Module, path, test

### Community 145 - "metro.config.js"
Cohesion: 0.22
Nodes (8): config, escapeForRegex(), { getDefaultConfig }, localOnlyBlockList, localOnlyFolders, nativeDependencyBuilds, path, projectPathPattern

### Community 146 - "scheduleSpreadsheet.js"
Cohesion: 0.46
Nodes (6): getScheduleExportRecords(), columnName(), createScheduleSpreadsheet(), numberCell(), stringCell(), xml()

### Community 147 - "WebThemeStyles.web.jsx"
Cohesion: 0.53
Nodes (4): WebThemeStyles(), cssEasing(), cssTransition(), WEEK_RESHAPE_MS

### Community 148 - "TimeRangePopover.jsx"
Cohesion: 0.20
Nodes (23): digitsOnly(), formatTimeInput(), HOURS, MINUTES, TimeChoices(), timeChoiceStyles(), TimeDialog(), twoDigits() (+15 more)

### Community 149 - "DevScreenshotToggles.jsx"
Cohesion: 0.22
Nodes (13): copy, DevScreenshotToggles(), rows, styles, flags, getSnapshot(), listeners, notify() (+5 more)

### Community 150 - "OnboardingWizard.jsx"
Cohesion: 0.12
Nodes (25): GradientBackground, defaultSchedule, expandFirstOutputRange(), getLanguageBadgeCode(), ICONS, INITIAL_STEP_HEIGHTS, OnboardingWizard(), STEP_INDICES (+17 more)

### Community 151 - "accountDeletionAuth.test.cjs"
Cohesion: 0.20
Nodes (8): assert, babel, fs, loadAuthService(), Module, path, servicePath, test

### Community 152 - "accountEmailService.test.cjs"
Cohesion: 0.22
Nodes (8): assert, babel, fs, loadAccountEmailService(), Module, path, servicePath, test

### Community 153 - "ScheduleCodeReveal.jsx"
Cohesion: 0.44
Nodes (8): between(), buildEvents(), Glyph(), hiddenGlyphs(), nextCharacter(), randomCode(), ScheduleCodeReveal(), styles

### Community 154 - "HoverTip.web.jsx"
Cohesion: 0.39
Nodes (8): getTipPosition(), KeyCaps(), NO_TIP, prefersReducedMotion(), styles, useHoverTip(), colorWithAlpha(), splitShortcut()

### Community 155 - "scheduleDeletion.js"
Cohesion: 0.24
Nodes (14): createDefaultGradient(), createDefaultLink(), createDefaultSubject(), createDefaultTeacher(), useEntityManager(), useUniqueId(), deleteLessonsAfterSlot(), findLessonAfterSlot() (+6 more)

### Community 156 - "overrides"
Cohesion: 0.67
Nodes (3): overrides, rimraf, glob

### Community 158 - "ScheduleSwitcher.jsx"
Cohesion: 0.19
Nodes (21): MigrationModal(), styles, ScheduleSwitcher(), storageOperationQueue, styles, createScheduleCopy(), DEFAULT_SCHEDULE_NAME_KEY, DEFAULT_SCHEDULE_NAMES (+13 more)

### Community 159 - "Graphify Setup"
Cohesion: 0.29
Nodes (6): Build the Project Graph, Codex Integration, Graphify Setup, Install the CLI, Query the Graph, Team Notes

### Community 161 - "useNowTick.js"
Cohesion: 0.60
Nodes (5): createNowTickStore(), isTimerRelevantDate(), NowTickContext, NowTickProvider(), startOfDay()

### Community 164 - "CreateTestScheduleButton.jsx"
Cohesion: 0.15
Nodes (13): copy, presets, styles, createCollegeTestSchedule(), lessons, meetings, subjects, courses (+5 more)

### Community 167 - "Account deletion deployment"
Cohesion: 0.40
Nodes (4): Account deletion deployment, Apple secret values, Required deployment order, Verification checklist

### Community 169 - "SettingsLayerHost.web.jsx"
Cohesion: 0.40
Nodes (3): react-dom@19.2.3, react-dom, styles

### Community 170 - "overrides"
Cohesion: 0.40
Nodes (5): minimatch, overrides, @expo/fingerprint, @grpc/grpc-js, websocket-driver

### Community 173 - "load"
Cohesion: 0.40
Nodes (5): environment(), load(), Module, shareUIEnvironment(), webExportEnvironment()

### Community 177 - "button"
Cohesion: 0.50
Nodes (4): advanceOnboarding(), button(), rowControl(), tr()

## Knowledge Gaps
- **35 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Work-memory lessons

**Preferred sources** — corroborated by past sessions; start here.
- `TabNavigator.jsx` (2× useful, score=1.299028479) _(code changed — re-verify)_
- `TaskCard` (2× useful, score=0.628131502) _(code changed — re-verify)_

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `react` connect `DeleteAccountScreen.jsx` to `t`, `contactData.js`, `useReducedMotionPreference`, `widgetCore.js`, `triggerHaptic`, `FileLibraryScreen.jsx`, `CookieConsentBanner.web.jsx`, `LessonEditor.jsx`, `LessonEditor.jsx`, `taskLessonLinking.js`, `NotificationInboxPanel.jsx`, `themes.js`, `Tasks.jsx`, `generate-legal-documents.js`, `AttachmentImagePreview.jsx`, `passwordResetService.js`, `menuItem.test.cjs`, `uploadAttachmentDraft`, `notificationService.js`, `package.json`, `SharedScheduleScreen.jsx`, `NotificationsScreen.jsx`, `GradientScreen.jsx`, `scheduleSync.test.cjs`, `AdBannerImpl.jsx`, `generate-legal-loading-documents.js`, `cookieConsentService.web.js`, `LegalDocumentScreen.jsx`, `shareService.js`, `GradientBackground.jsx`, `crashlytics.native.js`, `adMobCompliance.test.cjs`, `firestoreSync.test.cjs`, `widgetCore.test.cjs`, `app.config.js`, `@babel/core`, `accountDeletionAuth.test.cjs`, `accountDeletionService.test.cjs`, `cookieConsent.test.cjs`, `scheduleContactValidation.test.cjs`, `adInit.native.js`, `contactData.test.cjs`, `passwordPolicy.test.cjs`, `passwordResetService.test.cjs`, `metro.config.js`, `NotificationInboxPanel.jsx`, `passwordActionEmailSecurity.test.js`, `cookieConsentService.native.js`, `crashlytics.web.js`, `AdsContext.web.jsx`, `adInit.web.js`, `devDependencies`, `Group.jsx`, `authServices.js`, `DaySchedule.jsx`, `overrides`, `build-aab.ps1`, `CookieConsentBanner.native.jsx`, `babel.config.js`, `index.js`, `graphify.ps1`, `publish-legal-docs.ps1`, `bottomSheetPresentation.test.cjs`, `scheduleSelection.test.cjs`, `expo-image`, `tabNavigation.test.cjs`, `lessonCardLayout.test.cjs`, `daySummaryPanel.test.cjs`, `lessonViewer.test.cjs`, `nativeTheme.test.cjs`, `scheduleShortcuts.test.cjs`, `settingsRouteTitles.test.cjs`, `lessonDragLayer.test.cjs`, `colorSpectrumPicker.test.cjs`, `cookieConsent.test.cjs`, `sidePanel.test.cjs`, `GradientBackground.jsx`, `devicePresentation.test.cjs`, `contextMenu.test.cjs`, `webFieldFocusRing.test.cjs`, `DaySummaryPanel.jsx`, `WebThemeStyles.web.jsx`, `TimeRangePopover.jsx`, `DevScreenshotToggles.jsx`, `OnboardingWizard.jsx`, `ScheduleCodeReveal.jsx`, `HoverTip.web.jsx`, `scheduleDeletion.js`, `ScheduleSwitcher.jsx`, `useNowTick.js`, `AdsContext.native.jsx`, `CreateTestScheduleButton.jsx`, `SettingsLayerHost.web.jsx`, `AdsContext.web.jsx`, `SubjectPattern.android.jsx`?**
  _High betweenness centrality (0.320) - this node is a cross-community bridge._
- **Should `t` be split into smaller, more focused modules?**
  _Cohesion score 0.061614426792614856 - nodes in this community are weakly interconnected._
- **Why does `@babel/core` connect `LessonEditor.jsx` to `scheduleDeletion.test.cjs`, `devicePresentation.test.cjs`, `contextMenu.test.cjs`, `dependencies`, `keyShortcuts.test.cjs`, `localStorageDurability.test.cjs`, `sidebarMotion.test.cjs`, `scheduleContactValidation.test.cjs`, `webFieldFocusRing.test.cjs`, `firestoreSync.test.cjs`, `Tasks.jsx`, `generate-legal-documents.js`, `accountDeletionAuth.test.cjs`, `accountEmailService.test.cjs`, `MorphingLoader.jsx`, `menuItem.test.cjs`, `nativeModuleGuards.test.cjs`, `package.json`, `NotificationsScreen.jsx`, `GradientScreen.jsx`, `scheduleSync.test.cjs`, `AdBannerImpl.jsx`, `withWidgetUpdateScheduler.js`, `LegalDocumentScreen.jsx`, `shareService.js`, `adMobCompliance.test.cjs`, `firestoreSync.test.cjs`, `widgetCore.test.cjs`, `@babel/core`, `accountDeletionService.test.cjs`, `cookieConsent.test.cjs`, `scheduleContactValidation.test.cjs`, `adInit.native.js`, `contactData.test.cjs`, `passwordPolicy.test.cjs`, `passwordResetService.test.cjs`, `Graphify Setup`, `cookieConsentService.native.js`, `crashlytics.web.js`, `Account deletion deployment`, `devDependencies`, `Group.jsx`, `react-native-pager-view`, `build-aab.ps1`, `AdBanner.web.jsx`, `CookieConsentBanner.native.jsx`, `babel.config.js`, `index.js`, `publish-legal-docs.ps1`, `bottomSheetPresentation.test.cjs`, `scheduleSelection.test.cjs`, `generate-subject-patterns.cjs`, `tabNavigation.test.cjs`, `lessonCardLayout.test.cjs`, `scheduleSlots.test.cjs`, `daySummaryPanel.test.cjs`, `lessonViewer.test.cjs`, `nativeTheme.test.cjs`, `scheduleShortcuts.test.cjs`, `scheduleWeekGrid.test.cjs`, `settingsRouteTitles.test.cjs`, `lessonDragLayer.test.cjs`, `colorSpectrumPicker.test.cjs`, `cookieConsent.test.cjs`, `lessonRecurrence.test.cjs`, `sidePanel.test.cjs`, `workletGlobalShadow.test.cjs`, `bundleImports.test.cjs`?**
  _High betweenness centrality (0.051) - this node is a cross-community bridge._
- **Should `contactData.js` be split into smaller, more focused modules?**
  _Cohesion score 0.11149825783972125 - nodes in this community are weakly interconnected._
- **Why does `t()` connect `t` to `scheduleExport.js`, `useReducedMotionPreference`, `devicePresentation.test.cjs`, `widgetCore.js`, `TaskCard`, `triggerHaptic`, `FileLibraryScreen.jsx`, `CookieConsentBanner.web.jsx`, `DeleteAccountScreen.jsx`, `generateId`, `gradientColors.test.cjs`, `LessonEditor.jsx`, `DaySummaryPanel.jsx`, `TabNavigator.jsx`, `taskLessonLinking.js`, `NotificationInboxPanel.jsx`, `themes.js`, `scheduleSpreadsheet.js`, `TimeRangePopover.jsx`, `OnboardingWizard.jsx`, `AttachmentImagePreview.jsx`, `passwordResetService.js`, `scheduleDeletion.js`, `uploadAttachmentDraft`, `ScheduleSwitcher.jsx`, `notificationService.js`, `SharedScheduleScreen.jsx`, `NotificationsScreen.jsx`, `generate-legal-loading-documents.js`, `cookieConsentService.web.js`, `GradientBackground.jsx`, `crashlytics.native.js`, `adMobCompliance.test.cjs`, `accountDeletionAuth.test.cjs`, `adInit.native.js`, `NotificationInboxPanel.jsx`, `AdsContext.web.jsx`, `adInit.web.js`, `authServices.js`, `DaySchedule.jsx`, `build-dev.ps1`, `normalizeLanguage`?**
  _High betweenness centrality (0.047) - this node is a cross-community bridge._
- **Should `useReducedMotionPreference` be split into smaller, more focused modules?**
  _Cohesion score 0.05527805527805528 - nodes in this community are weakly interconnected._
- **Should `widgetCore.js` be split into smaller, more focused modules?**
  _Cohesion score 0.07025316455696203 - nodes in this community are weakly interconnected._