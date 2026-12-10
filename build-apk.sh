#!/usr/bin/env bash
# Build an Android APK of Truck Parking on Arch Linux.
#
#   ./build-apk.sh            debug APK  -> dist/truck-parking-debug.apk
#   ./build-apk.sh --install  same, then installs it on a USB-connected phone (adb)
#
# What it does:
#   1. installs missing system packages with pacman (node, npm, JDK 21, unzip)
#   2. downloads the Android SDK command-line tools to ~/Android/Sdk if needed
#   3. installs the SDK platform + build tools and accepts the licenses
#   4. wraps www/ into an Android app with Capacitor and builds it with Gradle
#
# The android/ folder is generated on each build and is not committed.

set -euo pipefail
cd "$(dirname "$0")"

INSTALL=0
[[ "${1:-}" == "--install" ]] && INSTALL=1

ANDROID_PLATFORM="android-35"
BUILD_TOOLS="35.0.0"
CMDLINE_TOOLS_ZIP="commandlinetools-linux-11076708_latest.zip"

say() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mError: %s\033[0m\n' "$*" >&2; exit 1; }

# ---- 1. system packages ----
say "Checking system packages"
need=()
command -v node  >/dev/null || need+=(nodejs)
command -v npm   >/dev/null || need+=(npm)
command -v unzip >/dev/null || need+=(unzip)
command -v curl  >/dev/null || need+=(curl)
if [[ ! -d /usr/lib/jvm/java-21-openjdk ]]; then need+=(jdk21-openjdk); fi
if ((${#need[@]})); then
  echo "Installing: ${need[*]}"
  sudo pacman -S --needed --noconfirm "${need[@]}"
fi
export JAVA_HOME="/usr/lib/jvm/java-21-openjdk"
export PATH="$JAVA_HOME/bin:$PATH"
java -version 2>&1 | head -1

# ---- 2. Android SDK ----
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
SDKMANAGER="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
if [[ ! -x "$SDKMANAGER" ]]; then
  say "Downloading Android command-line tools to $ANDROID_HOME"
  mkdir -p "$ANDROID_HOME/cmdline-tools"
  tmp="$(mktemp -d)"
  curl -fL --progress-bar -o "$tmp/tools.zip" "https://dl.google.com/android/repository/$CMDLINE_TOOLS_ZIP" \
    || die "download failed. Get the 'Command line tools only' zip for Linux from https://developer.android.com/studio and set CMDLINE_TOOLS_ZIP"
  unzip -q "$tmp/tools.zip" -d "$tmp"
  mv "$tmp/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest"
  rm -r "$tmp"
fi
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"

say "Installing SDK packages ($ANDROID_PLATFORM, build-tools $BUILD_TOOLS)"
yes | sdkmanager --licenses >/dev/null || true
sdkmanager --install "platform-tools" "platforms;$ANDROID_PLATFORM" "build-tools;$BUILD_TOOLS" >/dev/null

# ---- 3. JS deps + tests ----
say "Installing npm packages"
npm install --no-fund --no-audit

say "Running tests"
npm test

# ---- 4. Capacitor + Gradle ----
if [[ ! -d android ]]; then
  say "Creating Android project"
  npx cap add android
fi
say "Copying web files into the Android project"
npx cap sync android
./scripts/patch-android.sh

say "Building APK with Gradle"
(cd android && ./gradlew --no-daemon assembleDebug)

mkdir -p dist
cp android/app/build/outputs/apk/debug/app-debug.apk dist/truck-parking-debug.apk
say "Done: dist/truck-parking-debug.apk"

if ((INSTALL)); then
  say "Installing on the connected phone"
  adb devices
  adb install -r dist/truck-parking-debug.apk
fi
