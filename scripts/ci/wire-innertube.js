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

function detectKotlinVersion() {
  const candidates = [
    [path.join(androidDir, 'gradle.properties'), /^\s*android\.kotlinVersion\s*=\s*([^\s#]+)/m],
    [path.join(androidDir, 'build.gradle'), /kotlinVersion\s*=\s*.*?['"]([0-9]+\.[0-9]+\.[0-9]+[^'"]*)['"]/],
    [path.join(androidDir, 'build.gradle'), /kotlin-gradle-plugin:([0-9]+\.[0-9]+\.[0-9]+[^'")\s]*)/],
    [path.join('node_modules', '@react-native', 'gradle-plugin', 'gradle', 'libs.versions.toml'), /^\s*kotlin\s*=\s*["']([^"']+)["']/m],
    [path.join('node_modules', 'react-native', 'gradle', 'libs.versions.toml'), /^\s*kotlin\s*=\s*["']([^"']+)["']/m],
    [path.join('node_modules', 'expo-modules-core', 'android', 'build.gradle'), /kotlinVersion\s*=\s*.*?['"]([0-9]+\.[0-9]+\.[0-9]+[^'"]*)['"]/],
  ];
  for (const [filePath, regex] of candidates) {
    if (!fs.existsSync(filePath)) continue;
    const text = fs.readFileSync(filePath, 'utf8');
    const match = text.match(regex);
    if (match && match[1]) {
      return match[1].trim();
    }
  }
  return '2.3.21';
}

const kotlinVersion = detectKotlinVersion();
console.log(`Detected Kotlin version: ${kotlinVersion}`);

// 3. Wire :innertube and jitpack.io in android/settings.gradle
const settingsPath = path.join(androidDir, 'settings.gradle');
let settings = fs.readFileSync(settingsPath, 'utf8');
if (!settings.includes("include ':innertube'") && !settings.includes('include(":innertube")')) {
  settings += `\ninclude ':innertube'\nproject(':innertube').projectDir = new File(rootDir, 'innertube')\n`;
}
if (!settings.includes('jitpack.io') && /dependencyResolutionManagement\s*\{[\s\S]*?repositories\s*\{/.test(settings)) {
  settings = settings.replace(
    /(dependencyResolutionManagement\s*\{[\s\S]*?repositories\s*\{)/,
    `$1\n    maven { url 'https://jitpack.io' }`
  );
}
if (!settings.includes('gradlePluginPortal') && /pluginManagement\s*\{[\s\S]*?repositories\s*\{/.test(settings)) {
  settings = settings.replace(
    /(pluginManagement\s*\{[\s\S]*?repositories\s*\{)/,
    `$1\n    gradlePluginPortal()`
  );
}
fs.writeFileSync(settingsPath, settings);

// 4. Add kotlin-serialization classpath and jitpack.io in android/build.gradle
const rootGradlePath = path.join(androidDir, 'build.gradle');
let rootGradle = fs.readFileSync(rootGradlePath, 'utf8');
let serializationWired = rootGradle.includes('kotlin-serialization');
if (!serializationWired) {
  const buildscriptDepsRe = /(buildscript\s*\{[\s\S]*?dependencies\s*\{)/;
  if (buildscriptDepsRe.test(rootGradle)) {
    rootGradle = rootGradle.replace(
      buildscriptDepsRe,
      `$1\n    classpath("org.jetbrains.kotlin:kotlin-serialization:${kotlinVersion}")`
    );
    serializationWired = true;
    console.log(`Added kotlin-serialization:${kotlinVersion} to android/build.gradle buildscript`);
  }
}
if (!serializationWired) {
  const innertubeGradlePath = path.join(dstInnertube, 'build.gradle.kts');
  let innertubeGradle = fs.readFileSync(innertubeGradlePath, 'utf8');
  innertubeGradle = innertubeGradle.replace(
    'id("org.jetbrains.kotlin.plugin.serialization")',
    `id("org.jetbrains.kotlin.plugin.serialization") version "${kotlinVersion}"`
  );
  fs.writeFileSync(innertubeGradlePath, innertubeGradle);
  console.log(`Injected serialization plugin version ${kotlinVersion} into android/innertube/build.gradle.kts`);
}
if (!rootGradle.includes('jitpack.io')) {
  const allProjectsReposRe = /(allprojects\s*\{[\s\S]*?repositories\s*\{)/;
  if (allProjectsReposRe.test(rootGradle)) {
    rootGradle = rootGradle.replace(
      allProjectsReposRe,
      `$1\n    maven { url 'https://jitpack.io' }`
    );
  } else if (!settings.includes('jitpack.io')) {
    const innertubeGradlePath = path.join(dstInnertube, 'build.gradle.kts');
    let innertubeGradle = fs.readFileSync(innertubeGradlePath, 'utf8');
    if (!innertubeGradle.includes('jitpack.io')) {
      innertubeGradle += `\nrepositories {\n    mavenCentral()\n    maven("https://jitpack.io")\n}\n`;
      fs.writeFileSync(innertubeGradlePath, innertubeGradle);
    }
  }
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
  if (!mainApp.includes('add(MusicBridgePackage())')) {
    throw new Error('MainApplication.kt: PackageList(this).packages.apply { block not found');
  }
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
