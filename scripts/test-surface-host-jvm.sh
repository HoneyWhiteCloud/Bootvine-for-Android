#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

SDK_ROOT="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
if [ -z "$SDK_ROOT" ] || [ ! -d "$SDK_ROOT" ]; then
  echo "error: ANDROID_SDK_ROOT / ANDROID_HOME is not set or does not exist." >&2
  exit 1
fi

ANDROID_JAR=""
if [ -n "${ANDROID_PLATFORM_VERSION:-}" ] && [ -f "$SDK_ROOT/platforms/${ANDROID_PLATFORM_VERSION}/android.jar" ]; then
  ANDROID_JAR="$SDK_ROOT/platforms/${ANDROID_PLATFORM_VERSION}/android.jar"
fi
if [ -z "$ANDROID_JAR" ]; then
  for api in 38.0 38 37.1 37.0 37 36.1 36 35 34 33 31 30 29; do
    candidate="$SDK_ROOT/platforms/android-${api}/android.jar"
    if [ -f "$candidate" ]; then
      ANDROID_JAR="$candidate"
      break
    fi
  done
fi
if [ -z "$ANDROID_JAR" ]; then
  ANDROID_JAR="$(find "$SDK_ROOT/platforms" -maxdepth 2 -type f -name 'android.jar' 2>/dev/null \
    | awk -F/ '{
        dir = $(NF - 1);
        if (dir ~ /^android-[0-9]+(\.[0-9]+)?$/) {
          ver = substr(dir, 9);
          split(ver, parts, ".");
          if (parts[1] + 0 >= 29) print $0;
        }
      }' \
    | sort -V | awk 'END{print}')"
fi
if [ -z "$ANDROID_JAR" ]; then
  echo "error: No Android platform android.jar (API >= 29) found under $SDK_ROOT/platforms" >&2
  exit 1
fi

TMP_CLASSES="$(mktemp -d /tmp/bootvine-jvm-test.XXXXXX)"
trap 'rm -rf "$TMP_CLASSES"' EXIT

echo "==> Compiling SurfaceHost.java & BootProjectionTest.java against $(basename "$(dirname "$ANDROID_JAR")")..."
javac --release 11 -encoding UTF-8 \
  -cp "$ANDROID_JAR" \
  -d "$TMP_CLASSES" \
  "$REPO_ROOT/android-surface-host/src/bootvine/SurfaceHost.java" \
  "$REPO_ROOT/android-surface-host/test/bootvine/BootProjectionTest.java"

echo "==> Running Host JVM BootProjectionTest..."
java -cp "$TMP_CLASSES:$ANDROID_JAR" bootvine.BootProjectionTest
