
import React from 'react';

import {
  View,
  Text,
  StyleSheet,
} from 'react-native';

import {useRoute} from '@react-navigation/native';

import {
  useDayNightTheme,
} from '../../theme/DayNightTheme';

export default function TabPlaceholderScreen() {
  const route = useRoute();

  const {mode, colors} = useDayNightTheme();

  const pageTitle =
    route.name === 'GridMap'
      ? 'Grid Map'
      : route.name;

  return (
    <View
      style={[
        styles.container,
        {backgroundColor: colors.background},
      ]}>

      <Text
        style={[
          styles.title,
          {color: colors.primary},
        ]}>
        {pageTitle}
      </Text>

      <Text
        style={[
          styles.subtitle,
          {color: colors.text},
        ]}>
        SWYTCHO {pageTitle}
      </Text>

      <Text
        style={[
          styles.mode,
          {color: colors.secondaryText},
        ]}>
        {mode === 'day'
          ? '☀ Day Mode'
          : '☾ Night Mode'}
      </Text>

    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 30,
    fontWeight: '700',
  },
  subtitle: {
    marginTop: 10,
    fontSize: 16,
  },
  mode: {
    marginTop: 20,
    fontSize: 15,
    fontWeight: '600',
  },
});
