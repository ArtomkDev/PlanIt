// Launcher icons a user can pick. The first one is the app's own icon; the rest are alternate icons
// built into the native projects under `nativeName` from assets/app-icons/<id>.png.
// Icons with `hasDistinctDark` ship a separate `<id>-dark.png` for iOS Dark Mode; all icons ship
// `<id>-tinted.png` for iOS Tinted Mode and `<id>-monochrome.png` for Android themed icons.
const { orbitEnabled } = require('./storeEdition.cjs');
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
    id: 'gems',
    premium: true,
    icons: [
      { id: 'opal', nativeName: 'Opal', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#9382E8' },
      { id: 'jade', nativeName: 'Jade', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#20B79C' },
      { id: 'garnet', nativeName: 'Garnet', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#E65375' },
      { id: 'sapphire', nativeName: 'Sapphire', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#487CF2' },
      { id: 'amethyst', nativeName: 'Amethyst', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#AA62EC' },
      { id: 'citrine', nativeName: 'Citrine', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#EB9E36' },
      { id: 'aquamarine', nativeName: 'Aquamarine', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#2BBED4' },
      { id: 'tourmaline', nativeName: 'Tourmaline', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#EF77AC' },
    ],
  },
  {
    id: 'glass',
    premium: true,
    icons: [
      { id: 'prism', nativeName: 'Prism', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#917CF6' },
      { id: 'crystal', nativeName: 'Crystal', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#8097B1' },
      { id: 'breeze', nativeName: 'Breeze', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#2184FA' },
      { id: 'petal', nativeName: 'Petal', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#F85C93' },
      { id: 'dew', nativeName: 'Dew', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#11BEAC' },
      { id: 'honey', nativeName: 'Honey', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#FF9C39' },
      { id: 'indigo', nativeName: 'Indigo', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#6549EC' },
      { id: 'duet', nativeName: 'Duet', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#E23D7A' },
    ],
  },
  {
    id: 'microworlds',
    premium: true,
    icons: [
      { id: 'carpathians', nativeName: 'Carpathians', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#18B697' },
      { id: 'dunes', nativeName: 'Dunes', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#F78438' },
      { id: 'tide', nativeName: 'Tide', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#1E9BEE' },
      { id: 'fuji', nativeName: 'Fuji', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#EE578D' },
      { id: 'lights', nativeName: 'Lights', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#4ACAD5' },
      { id: 'metropolis', nativeName: 'Metropolis', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#B65AEA' },
      { id: 'flight', nativeName: 'Flight', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#FFAC46' },
      { id: 'jungle', nativeName: 'Jungle', hasBackgroundImage: true, hasDistinctDark: true, previewColor: '#79BF38' },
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
].filter(pack => orbitEnabled || !pack.premium);

const APP_ICONS = APP_ICON_PACKS.flatMap(pack => pack.icons.map(icon => ({ ...icon, premium: !!pack.premium })));

module.exports = { APP_ICON_PACKS, APP_ICONS };
