const fs = require('fs');
const path = require('path');

const androidDir = 'android';
const appDir = path.join(androidDir, 'app');

// 1. Copy native/innertube -> android/innertube
const srcInnertube = path.join('native', 'innertube');
const dstInnertube = path.join(androidDir, 'innertube');
if (!fs.existsSync(srcInnertube)) {
  throw new Error('Missing native/innertube directory');
}
fs.rmSync(dstInnertube, { recursive: true, force: true });
fs.cpSync(srcInnertube, dstInnertube, { recursive: true });

// 2. Copy MusicBridge.kt & MusicBridgePackage.kt -> android/app/src/main/java/com/henrywizzrd/zyx/music/
const srcBridgeDir = path.join('native', 'android', 'com', 'henrywizzrd', 'zyx', 'music');
const dstBridgeDir = path.join(appDir, 'src', 'main', 'java', 'com', 'henrywizzrd', 'zyx', 'music');
fs.mkdirSync(dstBridgeDir, { recursive: true });
for (const file of ['MusicBridge.kt', 'MusicBridgePackage.kt']) {
  fs.copyFileSync(path.join(srcBridgeDir, file), path.join(dstBridgeDir, file));
}

// 3. Wire :innertube and jitpack.io in android/settings.gradle
const settingsPath = path.join(androidDir, 'settings.gradle');
let settings = fs.readFileSync(settingsPath, 'utf8');
if (!settings.includes("include ':innertube'") && !settings.includes('include(":innertube")')) {
  settings += `\ninclude ':innertube'\nproject(':innertube').projectDir = new File(rootDir, 'innertube')\n`;
}
if (!settings.includes('jitpack.io')) {
  settings = settings.replace(
    /repositories\s*\{/,
    `repositories {\n    maven { url 'https://jitpack.io' }`
  );
}
fs.writeFileSync(settingsPath, settings);

// 4. Add kotlin-serialization classpath and jitpack.io in android/build.gradle
const rootGradlePath = path.join(androidDir, 'build.gradle');
let rootGradle = fs.readFileSync(rootGradlePath, 'utf8');
if (!rootGradle.includes('kotlin-serialization')) {
  rootGradle = rootGradle.replace(
    /(classpath\(['"]org\.jetbrains\.kotlin:kotlin-gradle-plugin[^)]*\))/,
    `$1\n    classpath("org.jetbrains.kotlin:kotlin-serialization:\${findProperty('android.kotlinVersion') ?: '2.3.20'}")`
  );
}
if (!rootGradle.includes('jitpack.io')) {
  rootGradle = rootGradle.replace(
    /(allprojects\s*\{[\s\S]*?repositories\s*\{)/,
    `$1\n    maven { url 'https://jitpack.io' }`
  );
}
fs.writeFileSync(rootGradlePath, rootGradle);

// 5. Wire :innertube, serialization, coroutines, and desugaring in android/app/build.gradle
const appGradlePath = path.join(appDir, 'build.gradle');
let appGradle = fs.readFileSync(appGradlePath, 'utf8');
if (!appGradle.includes('coreLibraryDesugaringEnabled')) {
  if (/compileOptions\s*\{/.test(appGradle)) {
    appGradle = appGradle.replace(
      /compileOptions\s*\{/,
      `compileOptions {\n        coreLibraryDesugaringEnabled true`
    );
  } else {
    appGradle = appGradle.replace(
      /\nandroid\s*\{\n/,
      `\nandroid {\n    compileOptions {\n        coreLibraryDesugaringEnabled true\n        sourceCompatibility JavaVersion.VERSION_17\n        targetCompatibility JavaVersion.VERSION_17\n    }\n`
    );
  }
}
if (!appGradle.includes('project(":innertube")') && !appGradle.includes("project(':innertube')")) {
  const depsMarker = /\ndependencies\s*\{\n/;
  if (!depsMarker.test(appGradle)) {
    throw new Error('android/app/build.gradle: dependencies { block not found');
  }
  appGradle = appGradle.replace(
    depsMarker,
    `\ndependencies {\n    implementation project(":innertube")\n    implementation "org.jetbrains.kotlinx:kotlinx-serialization-json:1.8.0"\n    implementation "org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2"\n    coreLibraryDesugaring "com.android.tools:desugar_jdk_libs:2.1.5"\n`
  );
}
fs.writeFileSync(appGradlePath, appGradle);

// 6. Register MusicBridgePackage in MainApplication.kt
const mainAppPath = path.join(appDir, 'src', 'main', 'java', 'com', 'henrywizzrd', 'zyx', 'MainApplication.kt');
let mainApp = fs.readFileSync(mainAppPath, 'utf8');
if (!mainApp.includes('MusicBridgePackage')) {
  mainApp = mainApp.replace(
    /package com\.henrywizzrd\.zyx\s*\n/,
    `package com.henrywizzrd.zyx\n\nimport com.henrywizzrd.zyx.music.MusicBridgePackage\n`
  );
  mainApp = mainApp.replace(
    /(PackageList\(this\)\.packages\.apply\s*\{)/,
    `$1\n              add(MusicBridgePackage())`
  );
}
fs.writeFileSync(mainAppPath, mainApp);

// 7. Add R8 keep rules for MusicBridge, innertube, Ktor, and NewPipeExtractor
const rulesPath = path.join(appDir, 'proguard-rules.pro');
const extraRules = `
# ---- MusicBridge + OpenTune innertube ----
-keep class com.henrywizzrd.zyx.music.** { *; }
-keep class com.arturo254.opentune.innertube.** { *; }
-keep class com.liquidglassmorphism.** { *; }
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-keepclassmembers class * {
    @com.facebook.react.bridge.ReactMethod <methods>;
}
-keep,includedescriptorclasses class kotlinx.serialization.** { *; }
-keepclassmembers class kotlinx.serialization.json.** { *; }
-keep class io.ktor.** { *; }
-dontwarn io.ktor.**
-keep class org.schabi.newpipe.** { *; }
-dontwarn org.schabi.newpipe.**
-dontwarn org.mozilla.javascript.**
`;
const existingRules = fs.existsSync(rulesPath) ? fs.readFileSync(rulesPath, 'utf8') : '';
if (!existingRules.includes('MusicBridge + OpenTune innertube')) {
  fs.writeFileSync(rulesPath, existingRules + extraRules);
}

console.log('Wired :innertube and MusicBridge into android/');
