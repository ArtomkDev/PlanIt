const { orbitEnabled } = require('./storeEdition.cjs');

const premiumPacks = [
  {
    id: 'space',
    premium: true,
    icons: ['rocket', 'planet', 'moon_stars', 'meteor', 'shooting_star', 'sun'],
  },
  {
    id: 'nature',
    premium: true,
    icons: ['leaf', 'evergreen', 'butterfly', 'bird', 'fish', 'mountains'],
  },
];
const hidden = new Set(orbitEnabled ? [] : premiumPacks.flatMap(pack => pack.icons));

function isVisibleSubjectIcon(key) {
  return !hidden.has(key);
}

module.exports = { premiumPacks, isVisibleSubjectIcon };
