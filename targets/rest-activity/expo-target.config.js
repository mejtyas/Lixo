/** Widget extension that draws the rest timer Live Activity on the lock screen and Dynamic Island. */
/** @type {import('@bacons/apple-targets/app.plugin').Config} */
module.exports = {
  type: 'widget',
  name: 'LixoRestActivity',
  bundleIdentifier: '.restactivity',
  // Live Activity buttons need iOS 17.
  deploymentTarget: '17.0',
  frameworks: ['SwiftUI', 'WidgetKit', 'ActivityKit', 'AppIntents', 'UserNotifications'],
};
