import { orbitEnabled } from './storeEdition.cjs';
import { cleanPattern, patternContrast } from './classPatterns.js';

function pack(id, colorsByPicture, premium = false) {
  const pictures = Object.entries(colorsByPicture).map(([id, colors]) => ({ id, colors, premium }));
  return { id, premium, pictures };
}

export const CLASS_PICTURE_PACKS = [
  pack('standard', {
    hideAndSeek: ['#241D42', '#342365', '#6040B8'],
    loop: ['#401831', '#712339', '#AE3535'],
    paperBoat: ['#092739', '#093F52', '#077586'],
  }),
  pack('worlds', {
    frog: ['#082E31', '#0A4947', '#07806E'],
    sakura: ['#311732', '#63254F', '#C34B79'],
    honeybee: ['#392221', '#6F3322', '#AC5A1C'],
    koi: ['#07273B', '#0A4055', '#127B84'],
  }),
  pack('winter', {
    fox: ['#112739', '#1B475B', '#307590'],
    rocket: ['#0A2043', '#163879', '#245EC6'],
    headphones: ['#2E1546', '#512266', '#90399D'],
  }),
  pack('glass', {
    jellyfish: ['#0E1542', '#1A2463', '#4952AA'],
    vinyl: ['#390E32', '#701843', '#BE3961'],
    flyingSaucer: ['#181838', '#202359', '#453CA2'],
  }, true),
  pack('characters', {
    plumSketch: ['#321F40', '#592740', '#F9565D'],
    blymRhythm: ['#331934', '#571939', '#AF2A68'],
    orbiStars: ['#101C39', '#19285B', '#412C91'],
    plumDive: ['#10263E', '#123450', '#086490'],
    spaceRace: ['#401D32', '#6E2C3D', '#BA3340'],
    firstSprout: ['#102F36', '#164737', '#0B8163'],
    labPartners: ['#291F46', '#472C76', '#6E3DAB'],
    sailingCrew: ['#0D2944', '#104959', '#149CAE'],
    firstSnow: ['#142141', '#243560', '#366AC2'],
    oneMorePage: ['#211935', '#38224B', '#57419C'],
  }),
  pack('coast', {
    blueWhale: ['#0D2540', '#12456C', '#258CCA'],
    beacon: ['#151932', '#352555', '#955286'],
    sandCrab: ['#282034', '#653546', '#DB8552'],
    seaPony: ['#132346', '#244483', '#367FBF'],
    manta: ['#101D43', '#243477', '#5767D0'],
    bottlePost: ['#113445', '#146063', '#20A791'],
  }),
  pack('woodland', {
    nightOwl: ['#141D37', '#263364', '#6E63B8'],
    hedgehog: ['#35212F', '#64313D', '#AF6038'],
    raccoon: ['#102738', '#183F55', '#397C8E'],
    acorn: ['#3C2030', '#703037', '#CD6134'],
    honeyBear: ['#37282C', '#62432A', '#B2762C'],
    meadowRabbit: ['#0D3435', '#205A4D', '#4A9B73'],
  }),
  pack('cafe', {
    pancakes: ['#39202F', '#813939', '#DB803B'],
    lemonade: ['#143532', '#146157', '#42AF85'],
    riceBall: ['#192438', '#274357', '#319689'],
    shortcake: ['#3B1B3B', '#8A365B', '#EA7690'],
    latte: ['#292035', '#583240', '#A95E47'],
    ramen: ['#391C2D', '#832932', '#D54937'],
  }),
  pack('journeys', {
    balloonRide: ['#352044', '#803456', '#E88163'],
    cableCar: ['#15294C', '#315898', '#72BDEB'],
    toriiGate: ['#351C3A', '#7C2846', '#F27568'],
    windmill: ['#143444', '#236879', '#67C9BD'],
    pyramids: ['#432134', '#9D3F36', '#EE9752'],
    steamTrain: ['#1C2945', '#424885', '#9D81C7'],
  }),
  pack('workshop', {
    tinyRobot: ['#131F40', '#2A377D', '#496FD9'],
    instantCamera: ['#302040', '#673878', '#D66688'],
    paintBox: ['#30203F', '#623678', '#C56898'],
    compassArc: ['#0F293F', '#144C74', '#117EB6'],
    stargazer: ['#151839', '#2D2860', '#6258BC'],
    pocketGame: ['#171A40', '#51358D', '#9B51CB'],
  }),
];

export const CLASS_PICTURES = CLASS_PICTURE_PACKS.flatMap(pack => pack.pictures);
const pictures = new Map(CLASS_PICTURES.map(picture => [picture.id, picture]));

export function getClassPicture(id, premium) {
  const picture = pictures.get(id);
  return picture && (!picture.premium || premium) ? picture : undefined;
}

const patternArtwork = new WeakMap();

// Subject artwork takes precedence over its fallback colour or gradient.
export function getClassArtwork(subject, premium) {
  const value = subject?.pattern;
  if (!value || typeof value !== 'object') return getClassPicture(subject?.picture, orbitEnabled && premium);
  if (patternArtwork.has(value)) return patternArtwork.get(value);
  const pattern = cleanPattern(value);
  if (!pattern) return getClassPicture(subject.picture, orbitEnabled && premium);
  const artwork = { pattern, colors: pattern.base.colors, ...patternContrast(pattern) };
  patternArtwork.set(value, artwork);
  return artwork;
}
