// Launcher icons a user can pick. The first one is the app's own icon; the rest are alternate icons
// built into the native projects under `nativeName` from assets/app-icons/<id>.png.
// Icons with `hasDistinctDark` ship a separate `<id>-dark.png` for iOS Dark Mode; all icons ship
// `<id>-tinted.png` for iOS Tinted Mode and `<id>-monochrome.png` for Android themed icons.
const APP_ICON_PACKS = [
  {
    id: 'standard',
    icons: [
      { id: 'classic', nativeName: null },
      { id: 'sunset', nativeName: 'Sunset' },
      { id: 'aurora', nativeName: 'Aurora' },
      { id: 'neon', nativeName: 'Neon' },
      { id: 'graphite', nativeName: 'Graphite' },
      { id: 'ivory', nativeName: 'Ivory', hasBackgroundImage: true, hasDistinctDark: true },
      { id: 'cobalt', nativeName: 'Cobalt', hasBackgroundImage: true },
      { id: 'velvet', nativeName: 'Velvet', hasBackgroundImage: true },
    ],
  },
  {
    id: 'craft',
    icons: [
      { id: 'blueprint', nativeName: 'Blueprint', hasBackgroundImage: true, hasDistinctDark: true },
      { id: 'notebook', nativeName: 'Notebook', hasBackgroundImage: true, hasDistinctDark: true },
      { id: 'chalkboard', nativeName: 'Chalkboard', hasBackgroundImage: true },
      { id: 'braun', nativeName: 'Braun', hasBackgroundImage: true, hasDistinctDark: true },
    ],
  },
  {
    id: 'worlds',
    icons: [
      { id: 'eclipse', nativeName: 'Eclipse', hasBackgroundImage: true },
      { id: 'orrery', nativeName: 'Orrery', hasBackgroundImage: true },
      { id: 'biolum', nativeName: 'Biolum', hasBackgroundImage: true },
      { id: 'matcha', nativeName: 'Matcha', hasBackgroundImage: true, hasDistinctDark: true },
      { id: 'sakura', nativeName: 'Sakura', hasBackgroundImage: true, hasDistinctDark: true },
      { id: 'lavender', nativeName: 'Lavender', hasBackgroundImage: true, hasDistinctDark: true },
      { id: 'amber', nativeName: 'Amber', hasBackgroundImage: true },
      { id: 'glacier', nativeName: 'Glacier', hasBackgroundImage: true, hasDistinctDark: true },
    ],
  },
  {
    id: 'art',
    icons: [
      { id: 'terracotta', nativeName: 'Terracotta', hasBackgroundImage: true, hasDistinctDark: true },
      { id: 'stained', nativeName: 'Stained', hasBackgroundImage: true },
      { id: 'risograph', nativeName: 'Risograph', hasBackgroundImage: true, hasDistinctDark: true },
      { id: 'origami', nativeName: 'Origami', hasBackgroundImage: true, hasDistinctDark: true },
    ],
  },
  {
    id: 'winter',
    theme: 'winter',
    icons: [
      { id: 'evergreen', nativeName: 'Evergreen', hasBackgroundImage: true },
      { id: 'snowcap', nativeName: 'Snowcap', hasBackgroundImage: true },
      { id: 'santa', nativeName: 'Santa', hasBackgroundImage: true },
      { id: 'bauble', nativeName: 'Bauble', hasBackgroundImage: true, hasDistinctDark: true },
      { id: 'polaris', nativeName: 'Polaris', hasBackgroundImage: true },
      { id: 'gingerbread', nativeName: 'Gingerbread', hasBackgroundImage: true },
      { id: 'cocoa', nativeName: 'Cocoa', hasBackgroundImage: true, hasDistinctDark: true },
      { id: 'frost', nativeName: 'Frost', hasBackgroundImage: true, hasDistinctDark: true },
    ],
  },
];

const APP_ICONS = APP_ICON_PACKS.flatMap(pack => pack.icons);

module.exports = { APP_ICON_PACKS, APP_ICONS };
