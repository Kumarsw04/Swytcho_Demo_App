import React, {memo, useMemo} from 'react';
import {Animated, StyleSheet, View} from 'react-native';
import Svg, {Defs, LinearGradient, Path, Rect, Stop} from 'react-native-svg';

type BuildingGlassOverlayProps = {
  // Scroll position from the Home screen's Animated.FlatList.
  scrollY: Animated.Value;
  // Vertical position where analytics start, measured within HomeScreen.
  top: number;
  // Height of the entire analytics sheet, not just the first card.
  height: number;
};

/**
 * ONE shared glass sheet between the fixed building and all analytics cards.
 *
 * The sheet translates with the list using React Native's native animation
 * driver. No React state updates, blur capture, or SVG redraws on scroll.
 * pointerEvents="none" ensures it never steals scroll or building controls.
 *
 * This is lightweight glass-style translucency, NOT a live blur effect.
 */
function BuildingGlassOverlay({
  scrollY,
  top,
  height,
}: BuildingGlassOverlayProps) {
  const translateY = useMemo(
    () => Animated.multiply(scrollY, -1),
    [scrollY],
  );

  return (
    <Animated.View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.sheet,
        {
          top,
          height,
          transform: [{translateY}],
        },
      ]}>
      {/* A fixed, inexpensive shine only at the leading edge of the sheet. */}
      <View pointerEvents="none" style={styles.topReflection}>
        <Svg
          width="100%"
          height="100%"
          viewBox="0 0 360 158"
          preserveAspectRatio="none">
          <Defs>
            <LinearGradient
              id="swytchoSharedGlassLight"
              x1="0%"
              y1="0%"
              x2="100%"
              y2="100%">
              <Stop offset="0%" stopColor="#D5FFE9" stopOpacity={0.15} />
              <Stop offset="45%" stopColor="#7BEFBB" stopOpacity={0.035} />
              <Stop offset="100%" stopColor="#7BEFBB" stopOpacity={0} />
            </LinearGradient>
            <LinearGradient
              id="swytchoSharedGlassRim"
              x1="0%"
              y1="0%"
              x2="100%"
              y2="0%">
              <Stop offset="0%" stopColor="#A7FFE0" stopOpacity={0} />
              <Stop offset="50%" stopColor="#A7FFE0" stopOpacity={0.55} />
              <Stop offset="100%" stopColor="#A7FFE0" stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Path
            d="M 0 0 H 286 L 95 158 H 0 Z"
            fill="url(#swytchoSharedGlassLight)"
          />
          <Rect
            x="22"
            y="1"
            width="316"
            height="1.2"
            rx="0.6"
            fill="url(#swytchoSharedGlassRim)"
          />
        </Svg>
      </View>
      <View pointerEvents="none" style={styles.ambientReflection} />
    </Animated.View>
  );
}

export default memo(BuildingGlassOverlay);

const styles = StyleSheet.create({
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    backgroundColor: 'rgba(8, 28, 26, 0.64)',
    borderTopLeftRadius: 29,
    borderTopRightRadius: 29,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: 'rgba(158, 255, 204, 0.19)',
    overflow: 'hidden',
  },
  topReflection: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 158,
  },
  ambientReflection: {
    position: 'absolute',
    top: 126,
    left: 24,
    width: 126,
    height: 1,
    backgroundColor: 'rgba(147, 255, 204, 0.09)',
  },
});
