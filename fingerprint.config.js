/** @type {import('expo/fingerprint').Config} */
// `extra` holds the backend URL and analytics keys, which only JavaScript reads and an update
// carries in its own manifest. Leaving them out keeps an update's fingerprint equal to the build's
// whatever environment it is published from (docs/ota-updates.md).
const { SourceSkips } = require('expo/fingerprint');

module.exports = {
  sourceSkips: SourceSkips.ExpoConfigExtraSection,
};
