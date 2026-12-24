#!/usr/bin/env bash
# Build the demo-shop Android fixture APK with only SDK command-line tools
# (aapt2 + javac + d8 + zipalign + apksigner); no Gradle/Android Studio.
#
# Prerequisites:
#   - Android SDK build-tools and one platform (android.jar)
#   - JDK 17 (or JDK with javac/keytool) via JAVA_HOME
#   - SDK root via ANDROID_HOME / ANDROID_SDK_ROOT, default ~/Library/Android/sdk
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="${1:-$HERE/build}"
# Keep the debug signing key outside build/ so rebuilds can `adb install -r`
# without uninstalling the fixture first.
STATE="${RIFT_ANDROID_FIXTURE_STATE:-$HERE/.build}"
mkdir -p "$STATE"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
BT="$(find "$SDK/build-tools" -maxdepth 1 -mindepth 1 -type d | sort -V | tail -1)"
PLATFORM_JAR="$(find "$SDK/platforms" -maxdepth 2 -name android.jar | sort -V | tail -1)"
if [ -z "${BT:-}" ] || [ ! -x "$BT/aapt2" ]; then
  echo "build-tools/aapt2 not found under $SDK" >&2; exit 1
fi
if [ -z "${PLATFORM_JAR:-}" ]; then
  echo "platforms/*/android.jar not found under $SDK" >&2; exit 1
fi
if [ -n "${JAVA_HOME:-}" ]; then
  export PATH="$JAVA_HOME/bin:$PATH"
fi
KEYTOOL="${JAVA_HOME:+$JAVA_HOME/bin/}keytool"

rm -rf "$OUT"
mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex"

"$BT/aapt2" link \
  -o "$OUT/unsigned.apk" \
  -I "$PLATFORM_JAR" \
  --manifest "$HERE/AndroidManifest.xml" \
  --java "$OUT/gen" \
  --min-sdk-version 24 \
  --target-sdk-version 25

SOURCES="$(find "$HERE/src" "$OUT/gen" -name '*.java' 2>/dev/null)"
javac -source 8 -target 8 -Xlint:-options \
  -bootclasspath "$PLATFORM_JAR" \
  -d "$OUT/classes" $SOURCES

"$BT/d8" --release --lib "$PLATFORM_JAR" --min-api 24 \
  --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')

(cd "$OUT/dex" && zip -q "$OUT/unsigned.apk" classes.dex)
"$BT/zipalign" -f 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"

KEYSTORE="$STATE/debug.keystore"
if [ ! -f "$KEYSTORE" ]; then
  "$KEYTOOL" -genkeypair -keystore "$KEYSTORE" \
    -storepass android -keypass android -alias androiddebugkey \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Android Debug,O=Android,C=US" >/dev/null 2>&1
fi
"$BT/apksigner" sign \
  --ks "$KEYSTORE" --ks-pass pass:android --key-pass pass:android \
  --ks-key-alias androiddebugkey \
  --out "$OUT/demo-shop-android-fixture.apk" "$OUT/aligned.apk"

echo "built: $OUT/demo-shop-android-fixture.apk"
