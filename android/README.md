# Native Android development preview

A native Java Android application, not a browser wrapper. This offline-only
preview shares its illustrative catalogue with the web application. No account,
network, activation or payment functionality is enabled; it requests no
permissions and stores no customer information.

Build with JDK 17, Android SDK 35, Gradle 8.9 and AGP 8.7.3:
from the repository root, run
`node --experimental-strip-types scripts/generate-android-catalog.mjs`, then
`gradle -p android :app:assembleDebug :app:lintDebug`.

GitHub Actions builds and verifies a debug-signed APK and checksum. This is
not a Play Store release, a stable signing identity, or an automatic update
channel. Debug builds from different CI runs may require uninstalling the
previous preview. Physical-device testing and a securely managed release key
are required before distributing production APK/AAB packages.
