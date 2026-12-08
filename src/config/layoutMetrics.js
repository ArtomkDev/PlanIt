export const APP_HEADER_SAFE_TOP_MIN = 8;
export const APP_HEADER_BODY_HEIGHT = 92;
export const SCHEDULE_HEADER_BODY_HEIGHT = 104;
// The schedule header without its week strip, used when the sidebar calendar picks the day instead.
export const SCHEDULE_TOOLBAR_BODY_HEIGHT = 56;
export const APP_HEADER_CONTENT_GAP = 10;
export const SETTINGS_HEADER_BODY_HEIGHT = 60;
// Used until the tab bar reports its measured height.
const ESTIMATED_TAB_BAR_HEIGHT = 110;

export const WINDOW_CLASS_BREAKPOINTS = Object.freeze({
  medium: 600,
  expanded: 840,
  large: 1200,
  xlarge: 1600,
});
export const SHORT_WINDOW_HEIGHT = 520;
export const READING_MAX_WIDTH = 720;
// From the xlarge class the day's classes get a wider column; the reading width would leave most of the screen empty.
const WIDE_DAY_MAX_WIDTH = 880;
export const SETTINGS_CONTENT_MAX_WIDTH = 1120;
// Ultra-wide monitors give lists and tables more room; forms keep the reading width at any size.
const ULTRA_WIDE_WINDOW = 2200;
const ULTRA_WIDE_SETTINGS_CONTENT_MAX_WIDTH = 1440;
// A settings page is one column centred in the space beside the menu, so very wide windows stay balanced:
// forms and text keep the reading width, lists and tables get the wide one.
export const getSettingsColumnStyle = (wide = false, windowWidth = 0) => ({
  width: '100%',
  maxWidth: !wide ? READING_MAX_WIDTH
    : windowWidth >= ULTRA_WIDE_WINDOW ? ULTRA_WIDE_SETTINGS_CONTENT_MAX_WIDTH : SETTINGS_CONTENT_MAX_WIDTH,
  alignSelf: 'center',
});
export const SIDEBAR_WIDTH = 256;
export const RAIL_WIDTH = 72;
export const INSPECTOR_WIDTH = Object.freeze({ large: 360, xlarge: 400 });
export const EDITOR_PANEL_WIDTH = Object.freeze({ large: 440, xlarge: 480 });
export const SPLIT_GAP = 24;
export const BAR_HEIGHT = 60;
// The details panel docks beside the week only while every day column keeps at least this width.
export const MIN_WEEK_DAY_COLUMN = 112;

export const getWindowClass = (width = 0) => {
  if (width >= WINDOW_CLASS_BREAKPOINTS.xlarge) return 'xlarge';
  if (width >= WINDOW_CLASS_BREAKPOINTS.large) return 'large';
  if (width >= WINDOW_CLASS_BREAKPOINTS.expanded) return 'expanded';
  if (width >= WINDOW_CLASS_BREAKPOINTS.medium) return 'medium';
  return 'compact';
};

const WINDOW_CLASSES = ['compact', ...Object.keys(WINDOW_CLASS_BREAKPOINTS)];

export const isWindowAtLeast = (windowClass, minimum) => {
  const minimumRank = WINDOW_CLASSES.indexOf(minimum);
  return minimumRank >= 0 && WINDOW_CLASSES.indexOf(windowClass) >= minimumRank;
};

// Wide layouts (sidebar, dialogs, panels) belong to the web, iPads and Android devices whose shorter side is
// tablet-sized (sw600dp). A phone turned sideways is wide but stays a phone.
export const isLargeScreenDevice = ({ platform, isPad = false, screenWidth = 0, screenHeight = 0 }) => (
  platform === 'web'
  || (platform === 'ios' && !!isPad)
  || (platform === 'android' && Math.min(screenWidth, screenHeight) >= WINDOW_CLASS_BREAKPOINTS.medium)
);

export const getDayColumnMaxWidth = (windowWidth = 0) => (
  windowWidth >= WINDOW_CLASS_BREAKPOINTS.xlarge ? WIDE_DAY_MAX_WIDTH : READING_MAX_WIDTH
);

export const getTabBarHeight = (measuredHeight, bottomInset = 0) => (
  measuredHeight ?? (ESTIMATED_TAB_BAR_HEIGHT + Math.max(0, bottomInset || 0))
);

export const getSettingsHeaderHeight = (topInset = 0) => (
  Math.max(0, topInset || 0) + SETTINGS_HEADER_BODY_HEIGHT
);

export const getAppHeaderTopInset = (topInset = 0) => (
  Math.max(topInset || 0, APP_HEADER_SAFE_TOP_MIN)
);

export const getAppHeaderHeight = (topInset = 0) => (
  getAppHeaderTopInset(topInset) + APP_HEADER_BODY_HEIGHT
);

export const getScheduleHeaderHeight = (topInset = 0, withWeekStrip = true) => (
  getAppHeaderTopInset(topInset) + (withWeekStrip ? SCHEDULE_HEADER_BODY_HEIGHT : SCHEDULE_TOOLBAR_BODY_HEIGHT)
);

export const SHEET_HANDLE_HEIGHT = 44;

// Keeps pinned action buttons and the end of edge-to-edge scroll lists clear of the iOS Home
// Indicator / Android gesture bar while allowing full-bleed surfaces to reach the bottom bezel.
export const getSafeBottomPadding = (bottomInset = 0, base = 16, insetExtra = 10) => {
  const inset = Math.max(0, bottomInset || 0);
  return inset > 0 ? inset + insetExtra : base;
};

export const getSheetBackdropTop = (topInset = 0, stageHeight = 0) => {
  const minTop = Math.max(topInset || 0, 8);
  if (!stageHeight || stageHeight <= 0) return minTop;
  return Math.min(minTop, Math.max(8, Math.round(stageHeight * 0.18)));
};

export const getSheetTopInset = (topInset = 0) => Math.max((topInset || 0) + 12, 20);

export const getSheetUsableHeight = (windowHeight = 0, topInset = 0) => (
  Math.max(280, Math.round(windowHeight - getSheetTopInset(topInset)))
);

export const getFittedSheetSnapPoints = ({
  contentHeight,
  windowHeight,
  topInset = 0,
  minHeight = 260,
  initialMaxRatio = 0.72,
  expandedRatio = 0.96,
  alwaysExpandable = false,
}) => {
  const usable = getSheetUsableHeight(windowHeight, topInset);
  const expanded = Math.max(minHeight, Math.round(usable * expandedRatio));
  const initialCeiling = Math.max(minHeight, Math.round(usable * initialMaxRatio));
  const requested = Math.max(minHeight, Math.round(contentHeight));
  const overflows = requested > expanded;
  const fitted = Math.min(requested, expanded);

  if (!overflows && !alwaysExpandable) {
    return { snapPoints: [fitted], initialSnapIndex: 0 };
  }

  const opening = overflows ? Math.min(initialCeiling, expanded) : Math.min(fitted, initialCeiling);
  if (expanded - opening < 64) {
    return { snapPoints: [expanded], initialSnapIndex: 0 };
  }
  return { snapPoints: [opening, expanded], initialSnapIndex: 0 };
};
