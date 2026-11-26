
import React from 'react';

import {
  NavigationContainer,
  DefaultTheme,
  DarkTheme,
} from '@react-navigation/native';

import BottomTabNavigator from './BottomTabNavigator';

import {
  useDayNightTheme,
} from '../theme/DayNightTheme';

export default function AppNavigator() {
  const {mode, colors} = useDayNightTheme();

  const baseTheme =
    mode === 'day' ? DefaultTheme : DarkTheme;

  const navigationTheme = {
    ...baseTheme,
    colors: {
      ...baseTheme.colors,
      primary: colors.primary,
      background: colors.background,
      card: colors.surface,
      text: colors.text,
      border: colors.border,
    },
  };

  return (
    <NavigationContainer theme={navigationTheme}>
      <BottomTabNavigator />
    </NavigationContainer>
  );
}
