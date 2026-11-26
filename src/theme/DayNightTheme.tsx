
import React, {
  createContext,
  useContext,
  useEffect,
  useState,
} from 'react';

import {AppState} from 'react-native';

// -----------------------------------
// Theme Types
// -----------------------------------

export type ThemeMode = 'day' | 'night';

// Change this to 'day' or 'night'
// while testing. Use 'auto' normally.
const PREVIEW_MODE: 'auto' | ThemeMode = 'auto';

// -----------------------------------
// Day Colors
// -----------------------------------

const dayColors = {
  background: '#F8ECD9',
  surface: '#FFF5E6',
  primary: '#2E4C18',
  text: '#24341C',
  secondaryText: '#607052',
  border: '#E4CFB4',
  tabBar: '#F8ECD9',
  activeTab: '#2E4C18',
  activeTabText: '#FFFFFF',
};

// -----------------------------------
// Night Colors
// -----------------------------------

const nightColors = {
  background: '#101E21',
  surface: '#203235',
  primary: '#A4D18B',
  text: '#EDF5DD',
  secondaryText: '#B2C9BC',
  border: '#37524D',
  tabBar: '#17282B',
  activeTab: '#365C42',
  activeTabText: '#FFFFFF',
};

type ThemeColors = typeof dayColors;

type ThemeContextType = {
  mode: ThemeMode;
  colors: ThemeColors;
};

const ThemeContext = createContext<
  ThemeContextType | undefined
>(undefined);

// -----------------------------------
// Determine Theme Using Puri Time
// -----------------------------------

function getCurrentTheme(): ThemeMode {
  if (PREVIEW_MODE !== 'auto') {
    return PREVIEW_MODE;
  }

  const now = new Date();

  // Puri, Odisha uses India Standard Time,
  // UTC +05:30, throughout the year.
  const minutesInPuri =
    (
      now.getUTCHours() * 60 +
      now.getUTCMinutes() +
      330
    ) % 1440;

  // 06:00 to 17:59 = Day
  if (
    minutesInPuri >= 6 * 60 &&
    minutesInPuri < 18 * 60
  ) {
    return 'day';
  }

  return 'night';
}

// -----------------------------------
// Shared Theme Provider
// -----------------------------------

export function DayNightThemeProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [mode, setMode] = useState<ThemeMode>(
    getCurrentTheme,
  );

  useEffect(() => {
    const updateTheme = () => {
      setMode(getCurrentTheme());
    };

    // Check once when the component mounts.
    updateTheme();

    // Check periodically while the app runs.
    const interval = setInterval(
      updateTheme,
      30000,
    );

    // Refresh when the app comes to foreground.
    const subscription = AppState.addEventListener(
      'change',
      nextState => {
        if (nextState === 'active') {
          updateTheme();
        }
      },
    );

    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, []);

  const colors =
    mode === 'day' ? dayColors : nightColors;

  return (
    <ThemeContext.Provider value={{mode, colors}}>
      {children}
    </ThemeContext.Provider>
  );
}

// -----------------------------------
// Access Theme From Any Component
// -----------------------------------

export function useDayNightTheme() {
  const context = useContext(ThemeContext);

  if (!context) {
    throw new Error(
      'useDayNightTheme must be used inside DayNightThemeProvider',
    );
  }

  return context;
}
