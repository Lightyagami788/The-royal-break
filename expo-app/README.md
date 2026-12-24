# The Royal Break — Expo Go App (Android & iOS)

This folder contains a **self-contained, offline-first Expo Go app** for both **Android** and **iOS** with a built-in local backend and database engine (no separate Node server required). Your existing web application outside this folder is untouched.

## What's Built In
- **Offline-First Local Database (`AsyncStorage`)**: All tables, PS5 stations, sessions, bills, staff accounts, granular powers, Owner/Admin approval requests, and cash drawer entries are saved locally on the device and keep working with zero internet.
- **Automatic Online Sync Queue (`NetInfo` + Firebase Firestore)**: Every offline action is queued locally. When internet connectivity returns (or when you tap **Sync to Cloud Now** in **Sync & Settings**), queued updates sync to your existing Firebase Firestore database.
- **Expo Go Compatible Only**: Uses only built-in Expo Go libraries (`expo-camera`, `expo-crypto`, `react-native-qrcode-svg`, `@react-native-async-storage/async-storage`, `@react-native-community/netinfo`, `firebase`). No custom native build or eject required.
- **Full Club Features**:
  - Camera QR scanner & permanent QR code generator
  - Compulsory **Start Approval** & **Close Approval** (timer pauses at close request)
  - Exact second-by-second billing (Pool, Regent, Royal, PS5 2P/4P)
  - Cash Drawer starting at **₹0.00** + **Add Offline Game**
  - Staff accounts with custom powers + **Dev / Owner-only** Owner/Admin approval queue
  - Add / **Delete** tables & PS5 stations (Dev / Owner only)

## Run in Expo Go (Android & iOS)
1. Copy the `expo-app` folder to your computer.
2. Install **Expo Go** from the Google Play Store (Android) or App Store (iOS).
3. Open a terminal inside `expo-app` and run:
   ```bash
   npm install
   npx expo start
   ```
4. Scan the terminal QR code using **Expo Go** (Android) or the **Camera app** (iOS).

## Building an APK Later (When Ready)
You can generate an Android APK or iOS build anytime from `expo-app` using Expo EAS Build:
```bash
npm install -g eas-cli
eas login
eas build -p android --profile preview
```
