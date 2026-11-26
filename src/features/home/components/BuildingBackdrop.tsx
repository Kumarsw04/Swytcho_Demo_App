import React, {memo} from 'react';
import {Image, StyleSheet, View} from 'react-native';

/**
 * A completely fixed background. It is NOT animated by the scroll position.
 * The image includes the reflection/glow, so the background costs no recurring
 * JavaScript animations and is not recreated as the analytics list scrolls.
 *
 * The full interactive .glb viewer is a separate, on-demand future feature.
 */
const buildingImage = require('../assets/building-backdrop.webp');

function BuildingBackdrop() {
  return (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, styles.container]}>
      <Image
        source={buildingImage}
        resizeMode="cover"
        fadeDuration={0}
        accessibilityIgnoresInvertColors
        style={styles.image}
      />
      {/* Gentle static vignette for text legibility near the screen edges.
          The building and its baked reflection never move on scroll. */}
      <View style={styles.bottomShade} />
    </View>
  );
}

export default memo(BuildingBackdrop);

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#071A18',
    overflow: 'hidden',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  bottomShade: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 65,
    backgroundColor: 'rgba(4,19,18,0.20)',
  },
});
