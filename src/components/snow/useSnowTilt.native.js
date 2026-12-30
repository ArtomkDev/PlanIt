import { SensorType, useAnimatedSensor, useDerivedValue } from 'react-native-reanimated';

export default function useSnowTilt() {
  const { sensor } = useAnimatedSensor(SensorType.GRAVITY, { interval: 60, adjustToInterfaceOrientation: true });
  return useDerivedValue(() => sensor.value.x / 6);
}
