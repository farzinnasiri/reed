const { withAndroidManifest } = require('expo/config-plugins');

// Expo's camera intent needs legacy write access below Android 10. Photo and
// document pickers need no broad storage access on any supported Android OS.
module.exports = function withPickerPermissions(config) {
  return withAndroidManifest(config, config => {
    const manifest = config.modResults.manifest;
    const permissions = manifest['uses-permission'] ?? [];
    const write = permissions.find(entry => entry.$['android:name'] === 'android.permission.WRITE_EXTERNAL_STORAGE');
    const attributes = {
      'android:name': 'android.permission.WRITE_EXTERNAL_STORAGE',
      'android:maxSdkVersion': '28',
      'tools:replace': 'android:maxSdkVersion',
    };
    if (write) Object.assign(write.$, attributes);
    else permissions.push({ $: attributes });
    manifest['uses-permission'] = permissions;
    return config;
  });
};
