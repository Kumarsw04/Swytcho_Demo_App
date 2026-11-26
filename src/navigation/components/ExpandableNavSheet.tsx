import React, {useEffect, useRef, useState} from 'react';
import {
  Animated,
  Easing,
  Modal,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import {BlurView} from '@react-native-community/blur';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useDayNightTheme} from '../../theme/DayNightTheme';
import MoreNavigationWindow, {type NavSheetRoute} from './MoreNavigationWindow';
import NotificationsWindow from './NotificationsWindow';

export type {NavSheetRoute} from './MoreNavigationWindow';
export type NavPanel = 'more' | 'notifications';

type Props = {
  panel: NavPanel | null;
  activeRoute?: NavSheetRoute | null;
  onClose: () => void;
  onNavigate: (route: NavSheetRoute) => void;
  dock: React.ReactNode;
};

export default function ExpandableNavSheet({
  panel,
  activeRoute = null,
  onClose,
  onNavigate,
  dock,
}: Props) {
  const {mode} = useDayNightTheme();
  const {height: screenHeight} = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const night = mode === 'night';

  // Keep the Modal mounted until its closing animation has finished.
  const [mounted, setMounted] = useState(panel !== null);
  const [lastPanel, setLastPanel] = useState<NavPanel>(panel ?? 'more');
  const progress = useRef(new Animated.Value(panel ? 1 : 0)).current;

  // Using `panel` directly when open prevents the previous panel from
  // flashing for a frame when switching More <-> Notifications.
  const displayedPanel = panel ?? lastPanel;
  const currentPanelRef = useRef(panel);
  currentPanelRef.current = panel;

  // Opening animation starts only once the native Android Modal is shown.
  // Otherwise the Modal's first frame can reveal the dock/backdrop before
  // the sheet begins its animation.
  const waitingForModalShow = useRef(false);

  useEffect(() => {
    if (panel !== null) {
      setLastPanel(panel);
      progress.stopAnimation();

      if (!mounted) {
        progress.setValue(0);
        waitingForModalShow.current = true;
        setMounted(true);
      } else if (!waitingForModalShow.current) {
        // Already mounted: switching panel contents does NOT remount or
        // restart the entrance transition.
        Animated.timing(progress, {
          toValue: 1,
          duration: 180,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }).start();
      }
      return;
    }

    if (mounted) {
      waitingForModalShow.current = false;
      progress.stopAnimation();
      Animated.timing(progress, {
        toValue: 0,
        duration: 170,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }).start(({finished}) => {
        // Don't hide the Modal if the user reopened a panel while closing.
        if (finished && currentPanelRef.current === null) {
          setMounted(false);
        }
      });
    }
  }, [panel, mounted, progress]);

  const startEntrance = () => {
    if (currentPanelRef.current === null || !waitingForModalShow.current) {
      return;
    }
    waitingForModalShow.current = false;
    progress.stopAnimation();
    Animated.timing(progress, {
      toValue: 1,
      duration: 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  };

  const bottomInset = Math.max(insets.bottom, 0);
  const dockSurfaceHeight = Math.max(64 + bottomInset, 80);
  const panelBottom = 22 + dockSurfaceHeight + 12;
  const availableHeight = Math.max(
    190,
    screenHeight - panelBottom - insets.top - 16,
  );
  const requestedHeight =
    displayedPanel === 'more'
      ? Math.max(310, Math.min(screenHeight * 0.46, 455))
      : Math.max(255, Math.min(screenHeight * 0.35, 350));
  const panelHeight = Math.min(availableHeight, requestedHeight);

  const border = night ? '#355D58' : '#B6D3C0';
  const background = night
    ? 'rgba(10, 32, 38, 0.82)'
    : 'rgba(243, 250, 239, 0.86)';
  const fallbackBackground = night ? '#112D32' : '#E2F1E3';

  const opacity = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 1],
  });
  const shadeOpacity = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 0.48],
  });
  const translateY = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [35, 0],
  });

  return (
    <Modal
      transparent
      visible={mounted}
      animationType="none"
      statusBarTranslucent
      onShow={startEntrance}
      onRequestClose={onClose}>
      <View style={styles.modalRoot}>
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: night ? '#031317' : '#10251B',
              opacity: shadeOpacity,
            },
          ]}
        />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss window"
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />

        <Animated.View
          style={[
            styles.window,
            {
              height: panelHeight,
              bottom: panelBottom,
              borderColor: border,
              backgroundColor: fallbackBackground,
              opacity,
              transform: [{translateY}],
            },
            displayedPanel === 'notifications' && styles.notificationWidth,
          ]}>
          <BlurView
            style={StyleSheet.absoluteFill}
            blurType={night ? 'dark' : 'light'}
            blurAmount={18}
            overlayColor="transparent"
            reducedTransparencyFallbackColor={fallbackBackground}
          />
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, {backgroundColor: background}]}
          />

          {displayedPanel === 'more' ? (
            <MoreNavigationWindow
              activeRoute={activeRoute}
              onClose={onClose}
              onNavigate={onNavigate}
            />
          ) : (
            <NotificationsWindow onClose={onClose} />
          )}
        </Animated.View>

        {/* Fade in the modal's dock copy with the sheet. This prevents a
            one-frame dock replacement when the native Modal mounts. */}
        <Animated.View style={[styles.overlayDock, {opacity}]}>
          {dock}
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalRoot: {flex: 1},
  window: {
    position: 'absolute',
    left: 14,
    right: 14,
    borderWidth: 1,
    borderRadius: 26,
    overflow: 'hidden',
    elevation: 14,
  },
  notificationWidth: {
    left: 22,
    right: 14,
  },
  overlayDock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
});
