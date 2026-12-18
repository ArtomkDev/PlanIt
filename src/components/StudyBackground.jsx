import React, { useEffect, useState } from 'react';
import { Image, StyleSheet } from 'react-native';
import { useScheduleData } from '../context/ScheduleProvider';
import { readStudyBackground, studyBackgroundOpacity } from '../services/studyBackground';

export default function StudyBackground() {
  const { user, global } = useScheduleData();
  const uid = user?.uid;
  const revision = global?.appearance?.background;
  const opacity = studyBackgroundOpacity(global?.appearance?.photoLevel);
  const [image, setImage] = useState(null);
  useEffect(() => {
    let active = true;
    readStudyBackground(uid).then(uri => {
      if (active) setImage({ uid, uri });
    }).catch(() => { if (active) setImage(null); });
    return () => { active = false; };
  }, [uid, revision]);
  return image?.uid === uid && image?.uri ? <Image source={{ uri: image.uri }} accessible={false}
    pointerEvents="none" resizeMode="cover" style={[StyleSheet.absoluteFill, { opacity }]} /> : null;
}
