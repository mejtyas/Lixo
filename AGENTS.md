# Testing on a device

- Verify UI changes through the T3 device tools (`device_list`, `device_open`,
  then `agent-device`). Prefer `Lixo_AOSP_36` when available. It has no Google
  Play services and shuts down after 20 minutes without Android input on this PC.
  Use `Pixel_API_36` as a fallback or for Google services. Run one AVD at a time.
- Start the app with `npx expo start --go --android`. Without `--go`, Expo looks
  for a development build because `expo-dev-client` is installed.
- In Expo Go, the `expo-notifications` "removed from Expo Go" error is expected.
  Its banner covers the bottom tabs, so close it before tapping them.
- There is no sign-in and no server; a fresh install starts with an empty database.
- iOS cannot be tested from this Windows machine.

# Expo SDK policy

- This project is intentionally pinned to Expo SDK 54 so it works with the public
  iOS Expo Go 54.0.2 app on physical iPhones.
- Read `README.md` → `Expo SDK compatibility` before changing Expo, React,
  React Native, Expo Router, Jest, or native-package versions.
- Do not upgrade beyond SDK 54 unless a compatible public iOS Expo Go build is
  available or the user explicitly accepts signed development/TestFlight-only
  testing.
- After an approved SDK change, run `npx expo install --fix`, `npm run doctor`,
  `npm run validate`, and `npx expo export --platform all`.
