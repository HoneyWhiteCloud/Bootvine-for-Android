#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.cargo/bin:$PATH"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

VERSION="$(grep -E '^version=' packaging/ksu-module/module.prop | head -n 1 | cut -d= -f2 | tr -d '\r')"
if [ -z "$VERSION" ]; then
  VERSION="v0.2.0"
fi

cargo clippy -p bootvine-screen -p bootvine-android --all-targets -- -D warnings
cargo test -p bootvine-screen -p bootvine-android

SDK_ROOT="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
if [ -z "$SDK_ROOT" ] && command -v cmd.exe >/dev/null 2>&1; then
  WIN_LOCALAPPDATA="$(cmd.exe /c "echo %LOCALAPPDATA%" 2>/dev/null | tr -d '\r')"
  if [ -n "$WIN_LOCALAPPDATA" ]; then
    SDK_ROOT="$(wslpath -u "$WIN_LOCALAPPDATA")/Android/Sdk"
  fi
fi

NDK_VERSION="${ANDROID_NDK_VERSION:-28.2.13676358}"
NDK_ROOT="${ANDROID_NDK_ROOT:-$SDK_ROOT/ndk/$NDK_VERSION}"
if [ -d "$NDK_ROOT/toolchains/llvm/prebuilt/linux-x86_64" ]; then
  NDK_LLVM="$NDK_ROOT/toolchains/llvm/prebuilt/linux-x86_64"
else
  NDK_LLVM="$NDK_ROOT/toolchains/llvm/prebuilt/windows-x86_64"
fi
SYSROOT="$NDK_LLVM/sysroot"

if [ -x "$NDK_LLVM/bin/clang" ]; then
  CLANG_BIN="$NDK_LLVM/bin/clang"
else
  CLANG_BIN="${CLANG_BIN:-$(find "$HOME/kernel-build" -maxdepth 4 -path '*/clang*/bin/clang' -type f 2>/dev/null | head -n 1)}"
fi
if [ -z "$CLANG_BIN" ] || [ ! -x "$CLANG_BIN" ]; then
  echo "error: host Linux clang binary not found; set CLANG_BIN or install Linux NDK" >&2
  exit 1
fi
CLANG_DIR="$(dirname "$CLANG_BIN")"

TARGET_API=29
if [ ! -d "$SYSROOT/usr/lib/aarch64-linux-android/$TARGET_API" ]; then
  for candidate_api in 30 31 33 34 35; do
    if [ -d "$SYSROOT/usr/lib/aarch64-linux-android/$candidate_api" ]; then
      TARGET_API="$candidate_api"
      break
    fi
  done
fi
echo "==> Linking Android binary against Bionic API $TARGET_API (compatible with Android 10–16)"

WRAP_DIR="$(mktemp -d /tmp/bootvine-android-linker.XXXXXX)"
STAGE="$(mktemp -d /tmp/bootvine-module-stage.XXXXXX)"
trap 'rm -rf "$WRAP_DIR" "$STAGE"' EXIT

printf 'INPUT(-lunwind)\n' > "$WRAP_DIR/libgcc.a"

CLANG_RES_AARCH64="$(find "$NDK_LLVM/lib/clang" -maxdepth 4 -type d -name 'aarch64' | head -n 1)"
CLANG_RES_LINUX="$(dirname "$CLANG_RES_AARCH64")"

WRAPPER_BIN="$WRAP_DIR/aarch64-linux-android${TARGET_API}-clang"
cat > "$WRAPPER_BIN" <<EOF
#!/usr/bin/env bash
exec "$CLANG_BIN" \\
  --target=aarch64-linux-android${TARGET_API} \\
  --sysroot="$SYSROOT" \\
  -fuse-ld="$CLANG_DIR/ld.lld" \\
  -B"$SYSROOT/usr/lib/aarch64-linux-android/${TARGET_API}" \\
  -L"$SYSROOT/usr/lib/aarch64-linux-android/${TARGET_API}" \\
  -L"$SYSROOT/usr/lib/aarch64-linux-android" \\
  -L"$CLANG_RES_AARCH64" \\
  -L"$CLANG_RES_LINUX" \\
  -L"$WRAP_DIR" \\
  "\$@"
EOF
chmod +x "$WRAPPER_BIN"

CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$WRAPPER_BIN" \
  cargo build --release -p bootvine-android --target aarch64-linux-android

echo "==> [3/4] Assembling mountless KernelSU / APatch / Magisk module ZIP (with WebUI)..."
mkdir -p "$STAGE/bin" "$STAGE/fonts" "$STAGE/webroot" "$STAGE/META-INF/com/google/android"

cp packaging/ksu-module/module.prop "$STAGE/module.prop"
cp packaging/ksu-module/config.toml "$STAGE/config.toml"
cp packaging/ksu-module/customize.sh "$STAGE/customize.sh"
cp packaging/ksu-module/post-fs-data.sh "$STAGE/post-fs-data.sh"
cp packaging/ksu-module/action.sh "$STAGE/action.sh"
cp packaging/ksu-module/webroot/index.html "$STAGE/webroot/index.html"
cp packaging/ksu-module/webroot/styles.css "$STAGE/webroot/styles.css"
cp packaging/ksu-module/webroot/i18n.js "$STAGE/webroot/i18n.js"
cp packaging/ksu-module/webroot/app.js "$STAGE/webroot/app.js"
cp packaging/ksu-module/META-INF/com/google/android/update-binary "$STAGE/META-INF/com/google/android/update-binary"
cp packaging/ksu-module/META-INF/com/google/android/updater-script "$STAGE/META-INF/com/google/android/updater-script"
: > "$STAGE/skip_mount"

for f in \
  "$STAGE/module.prop" \
  "$STAGE/config.toml" \
  "$STAGE/customize.sh" \
  "$STAGE/post-fs-data.sh" \
  "$STAGE/action.sh" \
  "$STAGE/webroot/index.html" \
  "$STAGE/webroot/styles.css" \
  "$STAGE/webroot/i18n.js" \
  "$STAGE/webroot/app.js" \
  "$STAGE/META-INF/com/google/android/update-binary" \
  "$STAGE/META-INF/com/google/android/updater-script"; do
  sed -i 's/\r$//' "$f"
done

cp target/aarch64-linux-android/release/bootvine-android "$STAGE/bin/bootvine-android"
cp target/surface-host/bootvine-surface.jar "$STAGE/bin/bootvine-surface.jar"
cp packaging/ksu-module/fonts/bootvine-mono.ttf "$STAGE/fonts/bootvine-mono.ttf"

chmod 0755 "$STAGE/bin/bootvine-android" "$STAGE/post-fs-data.sh" "$STAGE/action.sh" "$STAGE/customize.sh"

mkdir -p "$REPO_ROOT/dist"
OUT_ZIP="$REPO_ROOT/dist/bootvine-android-${VERSION}-arm64.zip"
rm -f "$OUT_ZIP" "$OUT_ZIP.sha256"
(cd "$STAGE" && zip -r -9 "$OUT_ZIP" .)
(cd "$REPO_ROOT/dist" && sha256sum "bootvine-android-${VERSION}-arm64.zip" > "bootvine-android-${VERSION}-arm64.zip.sha256")
file "$STAGE/bin/bootvine-android"
ls -lh "$OUT_ZIP"
cat "$OUT_ZIP.sha256"
