import React, {memo} from 'react';
import {StyleSheet, View} from 'react-native';
import Svg, {Defs, LinearGradient, Path, Stop} from 'react-native-svg';

/**
 * A STATIC glass sheen that sits behind the card's text and graph.
 *
 * The actual architectural image is visible through the semi-transparent
 * HeroEnergyCard background. This layer adds only highlights and does not
 * duplicate the building, blur the screen, or animate on scroll.
 *
 * Apply after the card's inner background wash and before its content.
 */
function BuildingGlassReflection() {
  return (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, styles.overlay]}>
      <Svg
        width="100%"
        height="100%"
        viewBox="0 0 340 338"
        preserveAspectRatio="none">
        <Defs>
          <LinearGradient id="heroGlassSheen" x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor="#E2FFF1" stopOpacity={0.12} />
            <Stop offset="42%" stopColor="#7CEAB4" stopOpacity={0.025} />
            <Stop offset="100%" stopColor="#7CEAB4" stopOpacity={0} />
          </LinearGradient>
          <LinearGradient id="heroGlassRim" x1="0%" y1="0%" x2="100%" y2="0%">
            <Stop offset="0%" stopColor="#B5FFE0" stopOpacity={0} />
            <Stop offset="40%" stopColor="#B5FFE0" stopOpacity={0.25} />
            <Stop offset="100%" stopColor="#B5FFE0" stopOpacity={0} />
          </LinearGradient>
          <LinearGradient id="heroGlassFoot" x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor="#6FFFC8" stopOpacity={0} />
            <Stop offset="100%" stopColor="#6FFFC8" stopOpacity={0.07} />
          </LinearGradient>
        </Defs>
        {/* A diagonal highlight on the glass, kept away from the graph center. */}
        <Path d="M 0 0 H 235 L 46 265 H 0 Z" fill="url(#heroGlassSheen)" />
        {/* Thin specular reflection along the top edge. */}
        <Path
          d="M 34 1.5 C 111 1.5 184 1.5 302 1.5"
          stroke="url(#heroGlassRim)"
          strokeWidth={1.5}
          fill="none"
        />
        {/* Low-level reflection near the neon lower edge. */}
        <Path
          d="M 0 273 Q 170 255 340 276 L 340 338 H 0 Z"
          fill="url(#heroGlassFoot)"
        />
      </Svg>
    </View>
  );
}

export default memo(BuildingGlassReflection);

const styles = StyleSheet.create({
  overlay: {
    zIndex: 0,
  },
});
