import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'flutter_app', 'android', 'app', 'build.gradle.kts');
if (!fs.existsSync(file)) {
  throw new Error('Generate flutter_app/android first with flutter create --platforms=android --org=com.indexesstore .');
}
let original = fs.readFileSync(file, 'utf8');
original = original.replace(/minSdk\s*=\s*(?:flutter\.minSdkVersion|\d+)/, 'minSdk = 23');
original = original.replace(/ndkVersion\s*=\s*(?:flutter\.ndkVersion|"[^"]+")/, 'ndkVersion = "27.0.12077973"');
if (!original.includes('minSdk = 23') || !original.includes('ndkVersion = "27.0.12077973"')) {
  throw new Error('Unable to configure Firebase-compatible Android SDK');
}
fs.writeFileSync(file, original);
const manifest = path.join(root, 'flutter_app', 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
let xml = fs.readFileSync(manifest, 'utf8');
if (!xml.includes('android.permission.INTERNET')) {
  xml = xml.replace('<application', '<uses-permission android:name="android.permission.INTERNET" />\n    <application');
  fs.writeFileSync(manifest, xml);
}
if (!xml.includes('android.permission.VIBRATE')) {
  xml = xml.replace('<application', '<uses-permission android:name="android.permission.VIBRATE" />\n    <application');
}
// Hardware-accelerated Skia OpenGL ES avoids Adreno 6xx / Gralloc 0x38
// GraphicBuffer & FrameEvents failures with embedded WebView PlatformViews.
if (!xml.includes('io.flutter.embedding.android.EnableImpeller')) {
  xml = xml.replace(
    '</application>',
    '    <meta-data android:name="io.flutter.embedding.android.EnableImpeller" android:value="false" />\n    </application>',
  );
}
// Paired printers only. No location, Bluetooth scan, storage or USB attach intent.
for (const permission of ['BLUETOOTH', 'BLUETOOTH_CONNECT', 'ACCESS_NETWORK_STATE', 'ACCESS_WIFI_STATE', 'CHANGE_WIFI_STATE']) {
  const name = 'android.permission.' + permission;
  if (!xml.includes('android:name="' + name + '"')) {
    const legacy = permission === 'BLUETOOTH' ? ' android:maxSdkVersion="30"' : '';
    xml = xml.replace('<application', '<uses-permission android:name="' + name + '"' + legacy + ' />\n    <application');
  }
}
const encoder = 'implementation("com.google.zxing:core:3.5.3")';
if (!original.includes(encoder)) fs.appendFileSync(file, '\ndependencies {\n    ' + encoder + '\n}\n');
// QR camera only: Android runtime permission is requested after the camera
// button invokes getUserMedia. Do not request microphone or storage access.
if (!xml.includes('android.permission.CAMERA')) {
  xml = xml.replace('<application', '<uses-permission android:name="android.permission.CAMERA" />\n    <application');
}
// CAMERA otherwise implies a required rear camera/autofocus in Play filtering.
for (const feature of ['android.hardware.usb.host', 'android.hardware.bluetooth', 'android.hardware.bluetooth_le', 'android.hardware.wifi.direct', 'android.hardware.wifi', 'android.hardware.camera', 'android.hardware.camera.any', 'android.hardware.camera.autofocus']) {
  if (!xml.includes(`android:name="${feature}"`)) {
    xml = xml.replace('<application', `<uses-feature android:name="${feature}" android:required="false" />\n    <application`);
  }
}
fs.writeFileSync(manifest, xml);
// Restrict document sharing to a dedicated cache subtree. The system
// chooser grants temporary read access only to the explicitly selected file.
if (!xml.includes('android:authorities="${applicationId}.documents"')) {
  xml = xml.replace('</application>', '    <provider android:name="androidx.core.content.FileProvider" android:authorities="${applicationId}.documents" android:exported="false" android:grantUriPermissions="true">\n      <meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/nasqo_document_paths" />\n    </provider>\n</application>');
  fs.writeFileSync(manifest, xml);
}
const xmlDir = path.join(path.dirname(manifest), 'res', 'xml');
fs.mkdirSync(xmlDir, {recursive:true});
fs.writeFileSync(
  path.join(xmlDir,'nasqo_document_paths.xml'),
  '<?xml version="1.0" encoding="utf-8"?>\n' +
  '<paths xmlns:android="http://schemas.android.com/apk/res/android">\n' +
  '  <cache-path name="documents" path="nasqo-shared-documents/" />\n' +
  '  <files-path name="vault_exports" path="nasqo-file-vault/exports/" />\n' +
  '</paths>\n',
);
const receiveMarker = '<!-- NASQO Universal File & Share Engine 360 inbound intents -->';
if (!xml.includes(receiveMarker)) {
  const mimeBlock = [
    '                <data android:mimeType="application/pdf" />',
    '                <data android:mimeType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" />',
    '                <data android:mimeType="application/vnd.ms-excel" />',
    '                <data android:mimeType="text/csv" />',
    '                <data android:mimeType="text/tab-separated-values" />',
    '                <data android:mimeType="text/plain" />',
    '                <data android:mimeType="application/json" />',
    '                <data android:mimeType="application/xml" />',
    '                <data android:mimeType="text/xml" />',
    '                <data android:mimeType="image/png" />',
    '                <data android:mimeType="image/jpeg" />',
    '                <data android:mimeType="image/webp" />',
    '                <data android:mimeType="application/zip" />',
    '                <data android:mimeType="application/octet-stream" />',
  ].join('\n');
  const filters = `\n            ${receiveMarker}\n` +
    `            <intent-filter>\n` +
    `                <action android:name="android.intent.action.SEND" />\n` +
    `                <category android:name="android.intent.category.DEFAULT" />\n` +
    `${mimeBlock}\n` +
    `            </intent-filter>\n` +
    `            <intent-filter>\n` +
    `                <action android:name="android.intent.action.SEND_MULTIPLE" />\n` +
    `                <category android:name="android.intent.category.DEFAULT" />\n` +
    `${mimeBlock}\n` +
    `            </intent-filter>\n` +
    `            <intent-filter>\n` +
    `                <action android:name="android.intent.action.VIEW" />\n` +
    `                <category android:name="android.intent.category.DEFAULT" />\n` +
    `                <data android:scheme="content" />\n` +
    `${mimeBlock}\n` +
    `            </intent-filter>`;
  xml = xml.replace('</activity>', `${filters}\n        </activity>`);
  fs.writeFileSync(manifest, xml);
}
if (!xml.includes('android:scheme="content" android:mimeType="application/pdf"') && xml.includes('<queries>')) {
  xml = xml.replace(
    '</queries>',
    '        <intent>\n' +
    '            <action android:name="android.intent.action.VIEW" />\n' +
    '            <data android:scheme="content" android:mimeType="application/pdf" />\n' +
    '        </intent>\n' +
    '        <intent>\n' +
    '            <action android:name="android.intent.action.SEND" />\n' +
    '            <data android:mimeType="*/*" />\n' +
    '        </intent>\n' +
    '    </queries>',
  );
  fs.writeFileSync(manifest, xml);
}
const dependency = 'implementation("androidx.webkit:webkit:1.12.1")';
if (!original.includes(dependency)) {
  fs.appendFileSync(file, `\n// Local, offline React ES module loading through WebViewAssetLoader.\ndependencies {\n    ${dependency}\n}\n`);
}
console.log('[android-hybrid] WebViewAssetLoader dependency configured.');
// Run after flutter create so its generated Flutter icon cannot replace NASQO.
const {configureAndroidBrand}=await import('./configure-android-brand.mjs');
configureAndroidBrand();
console.log('[android-hybrid] NASQO launcher and native launch screen configured.');
