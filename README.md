# Zyx × OpenTune (Stage 1)

Open-source (**GPL-3.0**) Android music app combining **Zyx**'s React Native / Expo UI, **OpenTune**'s Kotlin `:innertube` engine, and **react-native-liquid-glassmorphism** (AGSL refraction shaders on Android 13+).

---

## What's Included in Stage 1

1. **OpenTune `:innertube` Gradle Module (`native/innertube/`)**
   - Extracted from OpenTune with `native/innertube/build.gradle.kts` configured for **JDK 17** (`Ktor 3.4.2`, `NewPipeExtractor v0.26.3`, `Brotli`, `RE2J`, `Rhino`, `OkHttp DoH`).
2. **Kotlin Native Module (`native/android/com/henrywizzrd/zyx/music/`)**
   - `MusicBridge.kt` & `MusicBridgePackage.kt` exposing Promise-based JSON methods:
     - `search(query)` (combined `searchSummary` results: top card, songs, videos, albums, artists, playlists)
     - `searchFiltered(query, kind)` (`song`, `video`/`youtube`, `album`, `artist`, `playlist`)
     - `getSuggestions(query)`
     - `getMoodAndGenres()`
     - `getStreamUrl(videoId)` (direct-URL client fallback via `YouTube.player` + `NewPipeUtils.getStreamUrl`)
     - `getAlbum(id)`
     - `getArtist(id)`
     - `getPlaylist(id)`
3. **TypeScript Bridge Wrapper (`src/native/MusicBridge.ts`)**
   - Typed Promise wrapper parsing JSON from `NativeModules.MusicBridge`, plus `toTrack` and `youtubeId` helpers.
4. **Search Screen Integration (`src/screens/SearchScreen.tsx`)**
   - Replaced `../data/mock` (`genres`) and `youtubei.js` (`ytmusic`) calls on `SearchScreen` with `MusicBridge`.
   - **Playback (`src/player/PlayerProvider.tsx` / `src/music/audioPlayer.ts`) is intentionally untouched in Stage 1.**
5. **Android Liquid Glass (`src/components/Glass.tsx`, `package.json`, `app.json`)**
   - Wired `react-native-liquid-glassmorphism` (`^1.2.1`) and its Expo config plugin.
   - `GlassFill` renders real-time AGSL refraction `<LiquidGlassView>` on Android 13+ (API 33+), `expo-glass-effect` on iOS 26+, and falls back to `BlurView` + `LinearGradient` on older OS versions.

---

## How to Build the APK From Your Android Phone (GitHub Actions)

Because Expo + React Native native modules (`Skia`, `Reanimated`, `react-native-audio-api`, `expo-audio`) require Node 22 + Android NDK/SDK, the cleanest way to build from an Android phone is **GitHub Actions**:

### Step 1: Push this workspace to a GitHub repository
- Option A (from AI Studio): Use **Push to GitHub** in the AI Studio menu (or **Export as ZIP**, extract in Termux/Files, and push).
- Option B (via **Termux** on Android):
  ```bash
  pkg install git
  cd /path/to/exported-project
  git init -b main
  git add .
  git commit -m "Stage 1: Zyx + OpenTune innertube MusicBridge [build]"
  git remote add origin https://github.com/<YOUR_USER>/<YOUR_REPO>.git
  git push -u origin main
  ```
  > Tip: Before pushing, you can delete the three `.zip` archives (`zyx-main.zip`, `opentuneAdvamp.zip`, `react-native-liquid-glassmorphism-*.zip`) so your repo stays small (`*.zip` is also ignored in `.gitignore`).

### Step 2: Run the Android build on GitHub
1. Open your repository in your phone's browser → **Actions** tab.
2. If you didn't include `[build]` in your commit message, select **Build Android APK** (`.github/workflows/build-android.yml`) and tap **Run workflow**.
3. Wait for the `android` job to finish (~8–15 minutes on first run).
   - What CI runs automatically:
     1. `npm install`
     2. `npx expo prebuild --platform android --no-install` (generates `android/`)
     3. `node scripts/ci/wire-innertube.js` (copies `native/innertube/` and `MusicBridge*.kt` into `android/`, wires `:innertube`, `jitpack.io`, `kotlin-serialization`, `coreLibraryDesugaring`, `MainApplication.kt`, and R8 keep rules including `com.liquidglassmorphism.**`)
     4. `node scripts/ci/android-signing.js` (falls back to debug keystore if no signing secrets are set)
     5. `node scripts/ci/android-release-tuning.js`
     6. `./gradlew assembleRelease`

### Step 3: Download & Install `Zyx.apk`
1. Open the completed workflow run in GitHub Actions.
2. Scroll down to **Artifacts** and download **Zyx-android**.
3. Extract the downloaded zip in your Android **Files** app and tap **`Zyx.apk`** (for modern 64-bit `arm64-v8a` phones; use `Zyx-32bit.apk` only for older 32-bit devices).

---

## Optional: Signing Secrets (GitHub Repo Settings → Secrets → Actions)
If you want release-signed APKs instead of the automatic debug keystore fallback:
- `ANDROID_KEYSTORE_BASE64` (base64-encoded `.jks`/`.keystore`)
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

---

## Optional: Local PC Build (Node 22 + JDK 17 + Android SDK)
```bash
npm install
npx expo prebuild --platform android --no-install
node scripts/ci/wire-innertube.js
cd android
./gradlew assembleDebug
```
The debug APK will be at `android/app/build/outputs/apk/debug/app-debug.apk`.

---

## Notes on Workspace Files
- Files under `app/`, `gradle/`, `build.gradle.kts`, and `settings.gradle.kts` at the repo root are leftover files from the AI Studio Android template; Expo builds inside `android/` (generated during `expo prebuild`), so they do not affect the GitHub Actions APK build.
- `.github/workflows/build-test-apps.yml` is `zyx`'s original dual-platform workflow; use **`.github/workflows/build-android.yml`** for Stage 1 Android builds.

---

## License & Credits
- **License:** GNU General Public License v3.0 (`LICENSE`)
- **UI Base:** [henrywizzrd/zyx](https://github.com/henrywizzrd/zyx) (MIT)
- **Music Engine (`innertube`):** [Arturo254/OpenTune](https://codeberg.org/Arturo254/OpenTune) (GPL-3.0)
- **Liquid Glass:** [himanshu-lal4/react-native-liquid-glassmorphism](https://github.com/himanshu-lal4/react-native-liquid-glassmorphism) (MIT)
