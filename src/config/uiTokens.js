export const RADIUS = Object.freeze({ small: 8, control: 10, button: 12, card: 14, surface: 18, pill: 999 });

export const CONTROL_HEIGHT = Object.freeze({ compact: 36, md: 44, lg: 52 });

export const SPACE = Object.freeze({ xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 });

// Back comes before the heading. Close is the last action on every platform.
export const SHEET_HEADER = Object.freeze({
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  title: { fontSize: 22, fontWeight: '800' },
  iosTitle: { fontSize: 20, fontWeight: '600' },
});

export const TYPE = Object.freeze({
  display: { fontSize: 28, fontWeight: '800', lineHeight: 34 },
  title: { fontSize: 18, fontWeight: '700', lineHeight: 24 },
  subtitle: { fontSize: 16, fontWeight: '700', lineHeight: 22 },
  body: { fontSize: 15, fontWeight: '400', lineHeight: 21 },
  label: { fontSize: 14, fontWeight: '600', lineHeight: 20 },
  caption: { fontSize: 13, fontWeight: '500', lineHeight: 18 },
  section: { fontSize: 12, fontWeight: '700', lineHeight: 16, textTransform: 'uppercase', letterSpacing: 0.4 },
});

// Plain data rather than Platform.select, so the tokens load outside React Native; each consumer picks its platform.
export const SHADOW = Object.freeze({
  raised: {
    web: '0 2px 8px rgba(0,0,0,.16)',
    native: { shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.16, shadowRadius: 4, elevation: 3 },
  },
  popover: {
    web: '0 12px 32px rgba(0,0,0,.24)',
    native: { shadowColor: '#000', shadowOffset: { width: 0, height: 12 }, shadowOpacity: 0.24, shadowRadius: 16, elevation: 16 },
  },
  dialog: {
    web: '0 24px 64px rgba(0,0,0,.36)',
    native: { shadowColor: '#000', shadowOffset: { width: 0, height: 24 }, shadowOpacity: 0.36, shadowRadius: 32, elevation: 24 },
  },
});

export const SURFACE = Object.freeze({
  dialogWidth: { sm: 400, md: 560, lg: 720, xl: 1240 },
  dialogMaxHeight: 920,
  popoverWidth: { sm: 240, md: 360, lg: 420 },
  scrimOpacity: 0.5,
});

export const PRESSED_OPACITY = 0.72;
