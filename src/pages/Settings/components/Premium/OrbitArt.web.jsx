import React from 'react';
import Svg from 'react-native-svg';
import { pictureScenes, themeScenes } from './OrbitBackdrops';
import { orbitScenes } from './OrbitScenes';

const backdrops = { ...themeScenes, ...pictureScenes };

export function OrbitArt({ name }) {
  const Scene = orbitScenes[name];
  return <Scene />;
}

export function OrbitBackdrop({ name }) {
  const { Backdrop } = backdrops[name];
  return <Svg width="100%" height="100%" viewBox="0 0 320 160" preserveAspectRatio={themeScenes[name] ? 'xMidYMax meet' : 'none'}>
    <Backdrop />
  </Svg>;
}
