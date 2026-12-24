import { ORBIT_DARK_PREVIEWS, ORBIT_PREVIEWS } from './orbitIconPreviews';
import { ORBIT_DARK_VECTORS, ORBIT_VECTORS } from './orbitIconVectors';

const PREVIEWS = {
  ...ORBIT_PREVIEWS,
  classic: require('../../assets/app-icons/preview/classic.png'),
  sunset: require('../../assets/app-icons/preview/sunset.png'),
  aurora: require('../../assets/app-icons/preview/aurora.png'),
  neon: require('../../assets/app-icons/preview/neon.png'),
  graphite: require('../../assets/app-icons/preview/graphite.png'),
  ivory: require('../../assets/app-icons/preview/ivory.png'),
  cobalt: require('../../assets/app-icons/preview/cobalt.png'),
  velvet: require('../../assets/app-icons/preview/velvet.png'),
  blueprint: require('../../assets/app-icons/preview/blueprint.png'),
  notebook: require('../../assets/app-icons/preview/notebook.png'),
  chalkboard: require('../../assets/app-icons/preview/chalkboard.png'),
  braun: require('../../assets/app-icons/preview/braun.png'),
  eclipse: require('../../assets/app-icons/preview/eclipse.png'),
  orrery: require('../../assets/app-icons/preview/orrery.png'),
  biolum: require('../../assets/app-icons/preview/biolum.png'),
  matcha: require('../../assets/app-icons/preview/matcha.png'),
  sakura: require('../../assets/app-icons/preview/sakura.png'),
  lavender: require('../../assets/app-icons/preview/lavender.png'),
  amber: require('../../assets/app-icons/preview/amber.png'),
  glacier: require('../../assets/app-icons/preview/glacier.png'),
  terracotta: require('../../assets/app-icons/preview/terracotta.png'),
  stained: require('../../assets/app-icons/preview/stained.png'),
  risograph: require('../../assets/app-icons/preview/risograph.png'),
  origami: require('../../assets/app-icons/preview/origami.png'),
  evergreen: require('../../assets/app-icons/preview/evergreen.png'),
  snowcap: require('../../assets/app-icons/preview/snowcap.png'),
  santa: require('../../assets/app-icons/preview/santa.png'),
  bauble: require('../../assets/app-icons/preview/bauble.png'),
  polaris: require('../../assets/app-icons/preview/polaris.png'),
  gingerbread: require('../../assets/app-icons/preview/gingerbread.png'),
  cocoa: require('../../assets/app-icons/preview/cocoa.png'),
  frost: require('../../assets/app-icons/preview/frost.png'),
};

const DARK_PREVIEWS = {
  ...ORBIT_DARK_PREVIEWS,
  ivory: require('../../assets/app-icons/preview/ivory-dark.png'),
  blueprint: require('../../assets/app-icons/preview/blueprint-dark.png'),
  notebook: require('../../assets/app-icons/preview/notebook-dark.png'),
  braun: require('../../assets/app-icons/preview/braun-dark.png'),
  matcha: require('../../assets/app-icons/preview/matcha-dark.png'),
  sakura: require('../../assets/app-icons/preview/sakura-dark.png'),
  lavender: require('../../assets/app-icons/preview/lavender-dark.png'),
  glacier: require('../../assets/app-icons/preview/glacier-dark.png'),
  terracotta: require('../../assets/app-icons/preview/terracotta-dark.png'),
  risograph: require('../../assets/app-icons/preview/risograph-dark.png'),
  origami: require('../../assets/app-icons/preview/origami-dark.png'),
  bauble: require('../../assets/app-icons/preview/bauble-dark.png'),
  cocoa: require('../../assets/app-icons/preview/cocoa-dark.png'),
  frost: require('../../assets/app-icons/preview/frost-dark.png'),
};

export const getPreviewSource = (id, previewDark) => (
  (previewDark && DARK_PREVIEWS[id]) || PREVIEWS[id]
);

// The Orbit sheet shows its icon still and larger than the pictures in the list.
export const getOrbitIconVector = (id, previewDark) => (
  (previewDark ? ORBIT_DARK_VECTORS : ORBIT_VECTORS)[id]
);
