
import React from 'react';

import {
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  useSafeAreaInsets,
} from 'react-native-safe-area-context';

import {
  useDayNightTheme,
} from '../../../theme/DayNightTheme';

import GridNetworkTree from '../components/GridNetworkTree';

// =====================================
// GRID MAP MAIN SCREEN
// =====================================

export default function GridMapScreen() {
  // Get current theme
  const {mode, colors} = useDayNightTheme();

  // Safe area for Android status bar
  const insets = useSafeAreaInsets();

  const isNight = mode === 'night';

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.background,
        },
      ]}>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: insets.top + 12,
          },
        ]}
        showsVerticalScrollIndicator={false}
        nestedScrollEnabled>

        {/* ============================
            SCREEN HEADER
        ============================ */}

        <View style={styles.header}>

          <Text
            style={[
              styles.location,
              {
                color: colors.secondaryText,
              },
            ]}>
            PURI · ODISHA
          </Text>

          <Text
            style={[
              styles.title,
              {
                color: colors.text,
              },
            ]}>
            Grid Map
          </Text>

          <View style={styles.modeContainer}>

            <View
              style={[
                styles.modeIndicator,
                {
                  backgroundColor: isNight
                    ? '#A4D18B'
                    : '#D6A12C',
                },
              ]}
            />

            <Text
              style={[
                styles.modeText,
                {
                  color: colors.secondaryText,
                },
              ]}>
              {isNight
                ? 'Night View · Network Topology'
                : 'Day View · Network Topology'}
            </Text>

          </View>
        </View>

        {/* ============================
            ELECTRICAL NETWORK TREE
        ============================ */}

        <GridNetworkTree />

        {/* ============================
            INFORMATION FOOTER
        ============================ */}

        <View style={styles.footerContainer}>

          <Text
            style={[
              styles.footer,
              {
                color: colors.secondaryText,
              },
            ]}>
            SWYTCHO Electrical Distribution Network
          </Text>

          <Text
            style={[
              styles.disclaimer,
              {
                color: colors.secondaryText,
              },
            ]}>
            Simulated network for Puri, Odisha.
            Not live utility data.
          </Text>

        </View>

      </ScrollView>
    </View>
  );
}

// =====================================
// STYLES
// =====================================

const styles = StyleSheet.create({

  container: {
    flex: 1,
  },

  scrollView: {
    flex: 1,
  },

  content: {
    paddingHorizontal: 14,
    paddingBottom: 28,
  },

  // Header
  header: {
    marginBottom: 20,
  },

  location: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.4,
  },

  title: {
    fontSize: 28,
    fontWeight: '700',
    marginTop: 6,
  },

  // Day/Night indicator
  modeContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },

  modeIndicator: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },

  modeText: {
    fontSize: 12,
    fontWeight: '500',
  },

  // Footer
  footerContainer: {
    marginTop: 20,
    alignItems: 'center',
    gap: 5,
  },

  footer: {
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
  },

  disclaimer: {
    fontSize: 10,
    textAlign: 'center',
    lineHeight: 15,
  },
});
