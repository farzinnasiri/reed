import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import type { ConfigContext, ExpoConfig } from 'expo/config';

const selectedEnvFile = process.env.REED_ENV_FILE ?? '.env.local';
const resolvedEnvFile = resolve(selectedEnvFile);

if (!process.env.EXPO_NO_DOTENV && !process.env.CI && !process.env.VERCEL && existsSync(resolvedEnvFile)) {
  loadEnv({ path: resolvedEnvFile, override: true, quiet: true });
}

// Reed is dark only; this is `canvas` from design/system.ts, which Expo config cannot import.
const canvasColor = '#121110';
const slug = 'reed';
const projectId = 'c18d73a3-d9b8-405e-a082-2bdcd9069f45';
const microphonePermission = 'Reed records your voice to turn spoken notes into editable text.';
const appVariant = getAppVariant();
const appName = appVariant === 'development' ? 'Reed Development' : appVariant === 'dev' ? 'Reed Dev' : 'Reed';
const scheme = appVariant === 'production' ? 'reed' : `reed-${appVariant}`;
const androidPackage = appVariant === 'production'
  ? 'com.farzinnasiri.reed'
  : `com.farzinnasiri.reed.${appVariant}`;
const iosBundleIdentifier = appVariant === 'production'
  ? 'com.oooflabs.reed'
  : `com.oooflabs.reed.${appVariant}`;

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: appName,
  slug,
  version: '1.0.0',
  orientation: 'portrait',
  // Over-the-air updates (docs/ota-updates.md). An update reaches only builds whose native code
  // is identical to the one it was made from.
  runtimeVersion: { policy: 'fingerprint' },
  updates: {
    url: `https://u.expo.dev/${projectId}`,
    checkAutomatically: 'ON_LOAD',
    fallbackToCacheTimeout: 0,
  },
  icon: './assets/images/icon.png',
  scheme,
  userInterfaceStyle: 'dark',
  backgroundColor: canvasColor,
  ios: {
    supportsTablet: true,
    bundleIdentifier: iosBundleIdentifier,
    config: {
      usesNonExemptEncryption: false,
    },
    // Rest alerts are Time Sensitive so a Focus lets the end of rest through.
    entitlements: { 'com.apple.developer.usernotifications.time-sensitive': true },
  },
  android: {
    package: androidPackage,
    permissions: ['android.permission.SCHEDULE_EXACT_ALARM'],
    blockedPermissions: [
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.READ_MEDIA_IMAGES',
      'android.permission.READ_MEDIA_VIDEO',
      'android.permission.READ_MEDIA_AUDIO',
      'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
    ],
    adaptiveIcon: {
      foregroundImage: './assets/images/adaptive-icon.png',
      monochromeImage: './assets/images/monochrome-icon.png',
      backgroundColor: canvasColor,
    },
    backgroundColor: canvasColor,
    predictiveBackGestureEnabled: false,
  },
  web: {
    bundler: 'metro',
    output: 'static',
    favicon: './assets/images/favicon.png',
  },
  plugins: [
    '@react-native-community/datetimepicker',
    ['expo-dev-client', { addGeneratedScheme: appVariant === 'development' }],
    '@clerk/expo',
    'expo-router',
    'expo-font',
    [
      'expo-splash-screen',
      {
        image: './assets/images/splash-icon.png',
        imageWidth: 180,
        resizeMode: 'contain',
        backgroundColor: canvasColor,
      },
    ],
    'expo-asset',
    'expo-secure-store',
    'expo-status-bar',
    'expo-localization',
    'expo-web-browser',
    [
      'expo-image-picker',
      {
        cameraPermission: 'Reed uses the camera to take training photos you choose to attach.',
        photosPermission: false,
        // ImagePicker also writes this key. Keep it aligned with expo-audio;
        // setting false here would block Android dictation's RECORD_AUDIO.
        microphonePermission,
      },
    ],
    'expo-document-picker',
    './plugins/with-picker-permissions.cjs',
    [
      'expo-audio',
      {
        microphonePermission,
        recordAudioAndroid: true,
        enableBackgroundPlayback: false,
      },
    ],
    [
      'expo-widgets',
      {
        // The workout Live Activity: Dynamic Island and Lock Screen. Layout in lib/live-activity.
        bundleIdentifier: `${iosBundleIdentifier}.workout`,
        groupIdentifier: `group.${iosBundleIdentifier}`,
        enablePushNotifications: false,
        frequentUpdates: false,
      },
    ],
    // Native modules in every build so later features can ship over the air (docs/ota-updates.md).
    'expo-image',
    'expo-video',
    'expo-sharing',
    'expo-background-task',
    [
      'expo-camera',
      {
        cameraPermission: 'Reed uses the camera to take training photos you choose to attach.',
        microphonePermission,
        recordAudioAndroid: true,
      },
    ],
    [
      'expo-location',
      {
        locationWhenInUsePermission: 'Reed uses your location while you train outdoors to measure distance and pace.',
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: false,
      },
    ],
    [
      'expo-notifications',
      {
        color: '#3d66f2',
        defaultChannel: 'rest-timer-alerts-v6',
        icon: './assets/images/notification-icon.png',
        sounds: ['./assets/sounds/rest_alarm.wav'],
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
  },
  extra: {
    eas: {
      projectId,
    },
    convexUrl: process.env.EXPO_PUBLIC_CONVEX_URL ?? '',
    convexSiteUrl: process.env.EXPO_PUBLIC_CONVEX_SITE_URL ?? '',
    posthogProjectToken: process.env.POSTHOG_PROJECT_TOKEN,
    posthogHost: process.env.POSTHOG_HOST,
  },
});

function getAppVariant() {
  const explicitVariant = process.env.REED_APP_VARIANT;
  if (explicitVariant === 'dev' || explicitVariant === 'development' || explicitVariant === 'production') {
    return explicitVariant;
  }

  if (selectedEnvFile.includes('.env.dev')) return 'dev';
  if (selectedEnvFile.includes('.env.prod')) return 'production';
  return 'development';
}
