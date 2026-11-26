import {useIsFocused} from '@react-navigation/native';
import React, {useEffect, useRef} from 'react';
import {Animated, Easing, StyleSheet, View} from 'react-native';
import type {StyleProp, ViewStyle} from 'react-native';
import Svg, {Defs, LinearGradient, Path, Stop} from 'react-native-svg';
import {useDayNightTheme} from '../../../theme/DayNightTheme';

type Props = {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Unique SVG gradient suffix when multiple panels appear together. */
  id: string;
};

/** Shared SWYTCHO surface: same green depth, curved corners and bottom glow as HeroEnergyCard. */
export default function GlowPanel({children, style, id}: Props) {
  const {mode} = useDayNightTheme();
  const isFocused = useIsFocused();
  const pulse = useRef(new Animated.Value(0.72)).current;

  useEffect(() => {
    if (!isFocused) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 1850,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.62,
          duration: 1850,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, isFocused]);

  const night = mode === 'night';
  return (
    <View
      style={[
        styles.frame,
        {
          backgroundColor: night ? '#091915' : '#163027',
          borderColor: night ? '#35594B' : '#4F7961',
        },
        style,
      ]}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.ambient]} />
      <View pointerEvents="none" style={styles.cornerWash} />
      {children}
      <Animated.View pointerEvents="none" style={[styles.glow, {opacity: pulse}]}>
        <Svg width="100%" height="100%" viewBox="0 0 320 62" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id={`bottom-${id}`} x1="0%" x2="0%" y1="100%" y2="0%">
              <Stop offset="0%" stopColor="#20FF70" stopOpacity={0.66} />
              <Stop offset="76%" stopColor="#23FF6B" stopOpacity={0.08} />
              <Stop offset="100%" stopColor="#23FF6B" stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Path d="M 0 0 H 320 V 62 H 0 Z" fill={`url(#bottom-${id})`} />
          <Path d="M 25 60 H 295" stroke="#60FF9A" strokeWidth={2.5} strokeOpacity={0.83} strokeLinecap="round" />
        </Svg>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    borderWidth: 1,
    borderRadius: 27,
    padding: 15,
    overflow: 'hidden',
    minWidth: 0,
  },
  ambient: {backgroundColor: 'rgba(13,60,47,0.10)'},
  cornerWash: {
    position: 'absolute',
    right: -44,
    top: -61,
    width: 190,
    height: 190,
    borderRadius: 95,
    backgroundColor: 'rgba(61,179,116,0.065)',
  },
  glow: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 58,
  },
});
