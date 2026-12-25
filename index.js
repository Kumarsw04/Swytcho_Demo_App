/**
 * @format
 */

import { AppRegistry, PermissionsAndroid, Platform } from 'react-native';
import App from './App';
import { name as appName } from './app.json';

import {
  getAPNSToken,
  getMessaging,
  getToken,
  onTokenRefresh,
  requestPermission,
} from '@react-native-firebase/messaging';
import { registerNativeNotifyDevice } from './native-notify/nativeNotifyClient';
import { setUpNativeNotifyDisplay } from './native-notify/nativeNotifyDisplay';

// Your Native Notify app id and app token — written by Agent Notify.
// Keep this repository private; rotate the token on the Keys page in Native Notify.
const NN_APP_ID = 34081;
const NN_APP_TOKEN = aShDHeHFUf5l9ca9I5MOpc;

// Android: draw every push ourselves (with its picture) in every app state.
// This sets Firebase's background handler, so it must run before
// AppRegistry.registerComponent — not inside a React component.
setUpNativeNotifyDisplay();

/**
 * Ask for notification permission, read this device's push token and register
 * it with Native Notify. Safe to call again on every app start.
 */
async function registerThisDevice() {
  try {
    const messaging = getMessaging();

    if (Platform.OS === 'ios') {
      // 1 = authorized, 2 = provisional; anything else means the user declined.
      const authStatus = await requestPermission(messaging);
      if (authStatus !== 1 && authStatus !== 2) {
        console.log('[NativeNotify] notifications not allowed yet');
        return;
      }
      const apnsToken = await getAPNSToken(messaging);
      await registerNativeNotifyDevice({
        appId: NN_APP_ID,
        appToken: NN_APP_TOKEN,
        platform: 'ios',
        apnsToken,
      });
      console.log('[NativeNotify] register ok (ios)');
      return;
    }

    // Android 13+ (API 33) asks for the notification permission at runtime —
    // without it the app registers fine but shows nothing.
    if (Number(Platform.Version) >= 33) {
      const permission = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
      );
      if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
        console.log('[NativeNotify] notifications not allowed yet');
        return;
      }
    }

    const fcmToken = await getToken(messaging);
    await registerNativeNotifyDevice({
      appId: NN_APP_ID,
      appToken: NN_APP_TOKEN,
      platform: 'android',
      fcmToken,
    });
    console.log('[NativeNotify] register ok (android)');
  } catch (error) {
    console.log(
      '[NativeNotify] registration failed:',
      error && error.message ? error.message : error,
    );
  }
}

registerThisDevice();

// A push token can rotate (reinstall, app data cleared) — register the new one.
onTokenRefresh(getMessaging(), () => {
  registerThisDevice();
});

AppRegistry.registerComponent(appName, () => App);
