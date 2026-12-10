import React from 'react';
import { Image } from 'react-native';

const RATIO = 972 / 484;

export default function AppLogo({ width = 220 }) {
  const height = Math.round(width / RATIO);
  return (
    <Image
      source={require('../assets/logo.png')}
      style={{ width, height }}
      resizeMode="contain"
      accessibilityRole="image"
      accessibilityLabel="Dhaara A2 Milk"
    />
  );
}
