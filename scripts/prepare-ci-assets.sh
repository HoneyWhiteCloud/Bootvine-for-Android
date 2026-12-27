#!/usr/bin/env bash
# ==============================================================================
# Prepare non-Rust build dependencies on Linux / GitHub Actions runners:
#   1. Fetch JetBrainsMono Nerd Font (bootvine-mono.ttf) if absent locally.
#   2. Compile android-surface-host/SurfaceHost.java into bootvine-surface.jar (DEX).
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

# ------------------------------------------------------------------------------
# 1. Ensure Nerd Font asset exists
# ------------------------------------------------------------------------------
FONT_DEST="$REPO_ROOT/packaging/ksu-module/fonts/bootvine-mono.ttf"
NERD_FONTS_VERSION="${NERD_FONTS_VERSION:-v3.3.0}"
PINNED_ARCHIVE_SHA256_V3_3_0="7d171ea3884be22fc08bf1a1aee640a3dc93f031989c27f6f9ceb30a6a668de1"
PINNED_TTF_SHA256_V3_3_0="9e4dad8c34fb31045d53790a936a0afc3aae3fb830e874faadf3670662b04853"
FONT_CACHE_DIR="${BOOTVINE_FONT_CACHE_DIR:-$HOME/.cache/bootvine-fonts/$NERD_FONTS_VERSION}"
CACHED_FONT="$FONT_CACHE_DIR/JetBrainsMonoNerdFontMono-Regular.ttf"

EXPECTED_ARCHIVE_SHA256="${NERD_FONTS_ARCHIVE_SHA256:-}"
EXPECTED_TTF_SHA256="${NERD_FONTS_TTF_SHA256:-}"
if [ "$NERD_FONTS_VERSION" = "v3.3.0" ]; then
  [ -n "$EXPECTED_ARCHIVE_SHA256" ] || EXPECTED_ARCHIVE_SHA256="$PINNED_ARCHIVE_SHA256_V3_3_0"
  [ -n "$EXPECTED_TTF_SHA256" ] || EXPECTED_TTF_SHA256="$PINNED_TTF_SHA256_V3_3_0"
fi

compute_sha256() {
  local target="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$target" | awk '{print tolower($1)}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$target" | awk '{print tolower($1)}'
  else
    echo "error: neither sha256sum nor shasum is available to verify $target" >&2
    return 1
  fi
}

verify_sha256() {
  local target="$1"
  local expected="${2,,}"
  local label="$3"
  local actual
  actual="$(compute_sha256 "$target")"
  if [ "$actual" != "$expected" ]; then
    echo "error: SHA-256 mismatch for $label ($target): got $actual, expected $expected" >&2
    return 1
  fi
}

TMP_FONT_DIR=""
cleanup() {
  if [ -n "$TMP_FONT_DIR" ] && [ -d "$TMP_FONT_DIR" ]; then
    rm -rf "$TMP_FONT_DIR"
  fi
}
trap cleanup EXIT

mkdir -p "$(dirname "$FONT_DEST")"

if [ -s "$FONT_DEST" ]; then
  if [ -n "$EXPECTED_TTF_SHA256" ]; then
    verify_sha256 "$FONT_DEST" "$EXPECTED_TTF_SHA256" "existing bootvine-mono.ttf (${NERD_FONTS_VERSION})"
  fi
  echo "==> [assets] Using verified font at $FONT_DEST ($(wc -c < "$FONT_DEST") bytes)"
else
  restored_from_cache=0
  if [ -s "$CACHED_FONT" ]; then
    if [ -z "$EXPECTED_TTF_SHA256" ] || verify_sha256 "$CACHED_FONT" "$EXPECTED_TTF_SHA256" "cached JetBrainsMonoNerdFontMono-Regular.ttf" 2>/dev/null; then
      echo "==> [assets] Restoring verified font from cache: $CACHED_FONT"
      cp "$CACHED_FONT" "${FONT_DEST}.tmp.$$"
      mv -f "${FONT_DEST}.tmp.$$" "$FONT_DEST"
      restored_from_cache=1
    else
      echo "==> [assets] Cached font failed SHA-256 check; evicting $CACHED_FONT and re-downloading..." >&2
      rm -f "$CACHED_FONT"
    fi
  fi

  if [ "$restored_from_cache" -eq 0 ]; then
    if [ -z "$EXPECTED_ARCHIVE_SHA256" ]; then
      echo "error: NERD_FONTS_ARCHIVE_SHA256 must be set when NERD_FONTS_VERSION (${NERD_FONTS_VERSION}) is not pinned." >&2
      exit 1
    fi
    echo "==> [assets] Downloading JetBrainsMono Nerd Font (${NERD_FONTS_VERSION})..."
    mkdir -p "$FONT_CACHE_DIR"
    TMP_FONT_DIR="$(mktemp -d /tmp/bootvine-font.XXXXXX)"
    ARCHIVE_PATH="$TMP_FONT_DIR/JetBrainsMono.tar.xz"
    FONT_URL="https://github.com/ryanoasis/nerd-fonts/releases/download/${NERD_FONTS_VERSION}/JetBrainsMono.tar.xz"

    curl --retry 3 --retry-delay 2 -fsSL "$FONT_URL" -o "$ARCHIVE_PATH"
    verify_sha256 "$ARCHIVE_PATH" "$EXPECTED_ARCHIVE_SHA256" "JetBrainsMono.tar.xz (${NERD_FONTS_VERSION})"
    tar -xJf "$ARCHIVE_PATH" -C "$TMP_FONT_DIR" JetBrainsMonoNerdFontMono-Regular.ttf
    if [ -n "$EXPECTED_TTF_SHA256" ]; then
      verify_sha256 "$TMP_FONT_DIR/JetBrainsMonoNerdFontMono-Regular.ttf" "$EXPECTED_TTF_SHA256" "JetBrainsMonoNerdFontMono-Regular.ttf (${NERD_FONTS_VERSION})"
    fi
    cp "$TMP_FONT_DIR/JetBrainsMonoNerdFontMono-Regular.ttf" "${CACHED_FONT}.tmp.$$"
    mv -f "${CACHED_FONT}.tmp.$$" "$CACHED_FONT"
    cp "$CACHED_FONT" "${FONT_DEST}.tmp.$$"
    mv -f "${FONT_DEST}.tmp.$$" "$FONT_DEST"
    rm -rf "$TMP_FONT_DIR"
    TMP_FONT_DIR=""
    echo "==> [assets] Installed verified $FONT_DEST ($(wc -c < "$FONT_DEST") bytes)"
  fi
fi

# ------------------------------------------------------------------------------
# 2. Compile SurfaceHost DEX jar (bootvine-surface.jar)
# ------------------------------------------------------------------------------
if [ "${SKIP_SURFACE_HOST_BUILD:-0}" = "1" ]; then
  echo "==> [assets] SKIP_SURFACE_HOST_BUILD=1; skipping SurfaceHost DEX compilation."
  exit 0
fi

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
  for api in 38.0 38 37.1 37.0 37 36.1 36 35 34 33 32 31 30 29; do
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

D8_BIN=""
if [ -n "${ANDROID_BUILD_TOOLS_VERSION:-}" ] && [ -x "$SDK_ROOT/build-tools/${ANDROID_BUILD_TOOLS_VERSION}/d8" ]; then
  D8_BIN="$SDK_ROOT/build-tools/${ANDROID_BUILD_TOOLS_VERSION}/d8"
elif [ -x "$SDK_ROOT/build-tools/36.0.0/d8" ]; then
  D8_BIN="$SDK_ROOT/build-tools/36.0.0/d8"
else
  D8_BIN="$(find "$SDK_ROOT/build-tools" -maxdepth 2 -type f -name 'd8' 2>/dev/null \
    | while IFS= read -r cand; do [ -x "$cand" ] && printf '%s\n' "$cand"; done \
    | sort -V | awk 'END{print}')"
fi
if [ -z "$D8_BIN" ] || [ ! -x "$D8_BIN" ]; then
  echo "error: d8 tool not found under $SDK_ROOT/build-tools" >&2
  exit 1
fi

SURFACE_CLASSES="$REPO_ROOT/target/surface-host/classes"
SURFACE_JAR="$REPO_ROOT/target/surface-host/bootvine-surface.jar"
rm -rf "$SURFACE_CLASSES" "$SURFACE_JAR"
mkdir -p "$SURFACE_CLASSES"

echo "==> [assets] Compiling SurfaceHost.java against $(basename "$(dirname "$ANDROID_JAR")")..."
javac --release 11 -encoding UTF-8 \
  -cp "$ANDROID_JAR" \
  -d "$SURFACE_CLASSES" \
  "$REPO_ROOT/android-surface-host/src/bootvine/SurfaceHost.java"

mapfile -d '' CLASS_FILES < <(find "$SURFACE_CLASSES" -type f -name '*.class' -print0)
if [ "${#CLASS_FILES[@]}" -eq 0 ]; then
  echo "error: javac produced no .class files" >&2
  exit 1
fi

echo "==> [assets] Packaging bootvine-surface.jar via $(basename "$(dirname "$D8_BIN")")/d8 (--min-api 29)..."
"$D8_BIN" --min-api 29 --lib "$ANDROID_JAR" --output "$SURFACE_JAR" "${CLASS_FILES[@]}"

if ! unzip -l "$SURFACE_JAR" classes.dex >/dev/null 2>&1; then
  echo "error: $SURFACE_JAR does not contain classes.dex" >&2
  exit 1
fi
ls -lh "$SURFACE_JAR"
