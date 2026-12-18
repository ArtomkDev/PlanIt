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
];

export const CLASS_PICTURES = CLASS_PICTURE_PACKS.flatMap(pack => pack.pictures);
const pictures = new Map(CLASS_PICTURES.map(picture => [picture.id, picture]));

export function getClassPicture(id, premium) {
  const picture = pictures.get(id);
  return picture && (!picture.premium || premium) ? picture : undefined;
}
