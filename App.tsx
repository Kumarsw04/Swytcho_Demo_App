
import React from 'react';

import {
  StatusBar,
  StyleSheet,
  View,
} from 'react-native';

import {
  SafeAreaProvider,
} from 'react-native-safe-area-context';

import AppNavigator from './src/navigation/AppNavigator';

import IncidentArcDial from './src/components/common/IncidentArcDial';
import {GestureHandlerRootView} from 'react-native-gesture-handler';

import {
  DayNightThemeProvider,
  useDayNightTheme,
} from './src/theme/DayNightTheme';

// Main app content
function AppContent() {
  const {mode, colors} = useDayNightTheme();

  return (
    <View
      style={[
        styles.container,
        {backgroundColor: colors.background},
      ]}>

      <StatusBar
        barStyle={
          mode === 'day'
            ? 'dark-content'
            : 'light-content'
        }
      />

      <AppNavigator />

      <IncidentArcDial />

    </View>
  );
}

// Root application
export default function App() {
  return (
    <GestureHandlerRootView style={styles.container}>
      <SafeAreaProvider>
        <DayNightThemeProvider>
          <AppContent />
        </DayNightThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
