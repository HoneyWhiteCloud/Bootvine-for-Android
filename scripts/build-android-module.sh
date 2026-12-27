#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.cargo/bin:$PATH"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

SKIP_CHECKS=0
PREBUILT_WEBROOT=""
LOCAL_TEST=0
SYNC_UPDATE_JSON=0

usage() {
  cat <<'EOF'
Usage: scripts/build-android-module.sh [OPTIONS]

Options:
  --skip-checks                Skip host cargo clippy and cargo test (when already run in CI)
  --prebuilt-webroot <dir>     Copy prebuilt production WebUI assets instead of invoking npm build
  --local-test                 Only package arm64-v8a + universal ZIPs and exit
  --sync-update-json           Also copy generated dist/update.json to repo root update.json
  -h, --help                   Show this help message
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --skip-checks)
      SKIP_CHECKS=1
      shift
      ;;
    --prebuilt-webroot)
      if [ "$#" -lt 2 ] || [ -z "${2:-}" ]; then
        echo "error: --prebuilt-webroot requires a directory path" >&2
        exit 1
      fi
      PREBUILT_WEBROOT="$2"
      shift 2
      ;;
    --prebuilt-webroot=*)
      PREBUILT_WEBROOT="${1#*=}"
      if [ -z "$PREBUILT_WEBROOT" ]; then
        echo "error: --prebuilt-webroot requires a non-empty directory path" >&2
        exit 1
      fi
      shift
      ;;
    --local-test)
      LOCAL_TEST=1
      shift
      ;;
    --sync-update-json)
      SYNC_UPDATE_JSON=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "error: unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [ -n "$PREBUILT_WEBROOT" ]; then
  if [ ! -d "$PREBUILT_WEBROOT" ]; then
    echo "error: --prebuilt-webroot directory not found: $PREBUILT_WEBROOT" >&2
    exit 1
  fi
  PREBUILT_WEBROOT="$(cd "$PREBUILT_WEBROOT" && pwd)"
fi

cd "$REPO_ROOT"

VERSION="$(awk -F= '/^version=/{sub(/\r$/, "", $2); gsub(/[[:space:]]/, "", $2); print $2; exit}' packaging/ksu-module/module.prop)"
if [ -z "$VERSION" ]; then
  echo "Missing module version" >&2
  exit 1
fi
VERSION_CODE="$(awk -F= '/^versionCode=/{sub(/\r$/, "", $2); gsub(/[[:space:]]/, "", $2); print $2; exit}' packaging/ksu-module/module.prop)"
if ! [[ "$VERSION_CODE" =~ ^[0-9]+$ ]]; then
  echo "Invalid module versionCode" >&2
  exit 1
fi

if [[ "$REPO_ROOT" == /mnt/* ]]; then
  export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$HOME/.cache/bootvine-android-target}"
else
  export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$REPO_ROOT/target}"
fi
mkdir -p "$CARGO_TARGET_DIR"

if [ "$SKIP_CHECKS" -eq 0 ]; then
  cargo clippy -p bootvine-screen -p bootvine-android --all-targets -- -D warnings
  cargo test -p bootvine-screen -p bootvine-android
else
  echo "==> Skipping host cargo clippy & cargo test (--skip-checks)..."
fi

SDK_ROOT="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
if [ -z "$SDK_ROOT" ] && [ -d "$HOME/Library/Android/sdk" ]; then
  SDK_ROOT="$HOME/Library/Android/sdk"
elif [ -z "$SDK_ROOT" ] && command -v cmd.exe >/dev/null 2>&1; then
  WIN_LOCALAPPDATA="$(cmd.exe /c "echo %LOCALAPPDATA%" 2>/dev/null | tr -d '\r')"
  if [ -n "$WIN_LOCALAPPDATA" ]; then
    SDK_ROOT="$(wslpath -u "$WIN_LOCALAPPDATA")/Android/Sdk"
  fi
fi

NDK_VERSION="${ANDROID_NDK_VERSION:-28.2.13676358}"
NDK_ROOT="${ANDROID_NDK_ROOT:-$SDK_ROOT/ndk/$NDK_VERSION}"
if [ -d "$NDK_ROOT/toolchains/llvm/prebuilt/linux-x86_64" ]; then
  NDK_LLVM="$NDK_ROOT/toolchains/llvm/prebuilt/linux-x86_64"
elif [ -d "$NDK_ROOT/toolchains/llvm/prebuilt/darwin-arm64" ]; then
  NDK_LLVM="$NDK_ROOT/toolchains/llvm/prebuilt/darwin-arm64"
elif [ -d "$NDK_ROOT/toolchains/llvm/prebuilt/darwin-x86_64" ]; then
  NDK_LLVM="$NDK_ROOT/toolchains/llvm/prebuilt/darwin-x86_64"
else
  NDK_LLVM="$NDK_ROOT/toolchains/llvm/prebuilt/windows-x86_64"
fi
SYSROOT="$NDK_LLVM/sysroot"

if [ -x "$NDK_LLVM/bin/clang" ]; then
  CLANG_BIN="$NDK_LLVM/bin/clang"
else
  CLANG_BIN="${CLANG_BIN:-$(find "$HOME/kernel-build" -maxdepth 4 -path '*/clang*/bin/clang' -type f 2>/dev/null | awk 'NR==1{print}')}"
fi
if [ -z "$CLANG_BIN" ] || [ ! -x "$CLANG_BIN" ]; then
  echo "error: host NDK clang binary not found; set CLANG_BIN or install Android NDK ($NDK_ROOT)" >&2
  exit 1
fi
CLANG_DIR="$(dirname "$CLANG_BIN")"
CLANG_RES_LINUX="$(find "$NDK_LLVM/lib/clang" -maxdepth 3 -type d -name 'linux' 2>/dev/null | awk 'NR==1{print}')"
if [ -z "$CLANG_RES_LINUX" ] || [ ! -d "$CLANG_RES_LINUX" ]; then
  echo "error: NDK clang linux resource directory not found under $NDK_LLVM/lib/clang" >&2
  exit 1
fi

WRAP_DIR="$(mktemp -d /tmp/bootvine-android-linker.XXXXXX)"
STAGE_BASE="$(mktemp -d /tmp/bootvine-module-base.XXXXXX)"
PKG_WORK_ROOT="$(mktemp -d /tmp/bootvine-pkg-work.XXXXXX)"
WEBUI_TMP_OUT=""
cleanup() {
  rm -rf "$WRAP_DIR" "$STAGE_BASE" "$PKG_WORK_ROOT"
  if [ -n "${WEBUI_TMP_OUT:-}" ] && [ -e "$WEBUI_TMP_OUT" ]; then
    rm -rf "$WEBUI_TMP_OUT"
  fi
}
trap cleanup EXIT

printf 'INPUT(-lunwind)\n' > "$WRAP_DIR/libgcc.a"
INSTALLED_TARGETS="$(rustup target list --installed 2>/dev/null || true)"

resolve_target_api() {
  local sysroot_subdir="$1"
  local api=""
  for candidate_api in 29 30 31 32 33 34 35 36 37 38; do
    if [ -d "$SYSROOT/usr/lib/$sysroot_subdir/$candidate_api" ]; then
      api="$candidate_api"
      break
    fi
  done
  if [ -z "$api" ] || [ "$api" -lt 29 ]; then
    echo "error: no Android NDK sysroot API >= 29 found under $SYSROOT/usr/lib/$sysroot_subdir" >&2
    return 1
  fi
  echo "$api"
}

build_android_target() {
  local abi_label="$1"
  local rust_target="$2"
  local clang_prefix="$3"
  local sysroot_subdir="$4"
  local clang_res_subdir="$5"
  local extra_ldflags="$6"
  local cargo_linker_var="$7"

  local target_api
  target_api="$(resolve_target_api "$sysroot_subdir")"
  local clang_triple="${clang_prefix}${target_api}"
  local wrapper_bin="$WRAP_DIR/${clang_triple}-clang"

  echo "==> Compiling $abi_label ($rust_target) against Bionic API $target_api (Android 10–18)..."
  cat > "$wrapper_bin" <<EOF
#!/usr/bin/env bash
exec "$CLANG_BIN" \\
  --target=${clang_triple} \\
  --sysroot="$SYSROOT" \\
  -fuse-ld="$CLANG_DIR/ld.lld" \\
  ${extra_ldflags} \\
  -B"$SYSROOT/usr/lib/${sysroot_subdir}/${target_api}" \\
  -L"$SYSROOT/usr/lib/${sysroot_subdir}/${target_api}" \\
  -L"$SYSROOT/usr/lib/${sysroot_subdir}" \\
  -L"$CLANG_RES_LINUX/${clang_res_subdir}" \\
  -L"$CLANG_RES_LINUX" \\
  -L"$WRAP_DIR" \\
  "\$@"
EOF
  chmod +x "$wrapper_bin"

  local build_rustflags="${RUSTFLAGS:+$RUSTFLAGS }--remap-path-prefix=${REPO_ROOT}=/bootvine"
  if [ -n "${CARGO_HOME:-}" ]; then
    build_rustflags="${build_rustflags} --remap-path-prefix=${CARGO_HOME}=/cargo"
  elif [ -d "$HOME/.cargo" ]; then
    build_rustflags="${build_rustflags} --remap-path-prefix=$HOME/.cargo=/cargo"
  fi
  if [ -n "${RUSTUP_HOME:-}" ]; then
    build_rustflags="${build_rustflags} --remap-path-prefix=${RUSTUP_HOME}=/rustup"
  elif [ -d "$HOME/.rustup" ]; then
    build_rustflags="${build_rustflags} --remap-path-prefix=$HOME/.rustup=/rustup"
  fi

  if grep -qx "$rust_target" <<< "$INSTALLED_TARGETS"; then
    env "${cargo_linker_var}=${wrapper_bin}" RUSTFLAGS="$build_rustflags" \
      cargo build --release -p bootvine-android --target "$rust_target"
  else
    env "${cargo_linker_var}=${wrapper_bin}" RUSTFLAGS="$build_rustflags" \
      cargo build --release -Z build-std=std,panic_abort -p bootvine-android --target "$rust_target"
  fi

  file "$CARGO_TARGET_DIR/$rust_target/release/bootvine-android"
}

build_android_target "arm64-v8a"   "aarch64-linux-android"   "aarch64-linux-android"     "aarch64-linux-android" "aarch64" "-Wl,-z,max-page-size=16384" "CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER"
build_android_target "armeabi-v7a" "armv7-linux-androideabi" "armv7a-linux-androideabi"  "arm-linux-androideabi" "arm"     ""                           "CARGO_TARGET_ARMV7_LINUX_ANDROIDEABI_LINKER"
build_android_target "x86_64"      "x86_64-linux-android"    "x86_64-linux-android"      "x86_64-linux-android"  "x86_64"  "-Wl,-z,max-page-size=16384" "CARGO_TARGET_X86_64_LINUX_ANDROID_LINKER"
build_android_target "x86"         "i686-linux-android"      "i686-linux-android"        "i686-linux-android"    "i386"    ""                           "CARGO_TARGET_I686_LINUX_ANDROID_LINKER"

echo "==> [3/4] Preparing common mountless module template (with WebUI)..."
mkdir -p "$STAGE_BASE/bin" "$STAGE_BASE/fonts" "$STAGE_BASE/webroot" "$STAGE_BASE/META-INF/com/google/android"

cp packaging/ksu-module/module.prop "$STAGE_BASE/module.prop"
cp packaging/ksu-module/config.toml "$STAGE_BASE/config.toml"
cp packaging/ksu-module/customize.sh "$STAGE_BASE/customize.sh"
cp packaging/ksu-module/post-fs-data.sh "$STAGE_BASE/post-fs-data.sh"
cp packaging/ksu-module/action.sh "$STAGE_BASE/action.sh"
cp packaging/ksu-module/META-INF/com/google/android/update-binary "$STAGE_BASE/META-INF/com/google/android/update-binary"
cp packaging/ksu-module/META-INF/com/google/android/updater-script "$STAGE_BASE/META-INF/com/google/android/updater-script"
: > "$STAGE_BASE/skip_mount"

strip_cr_inplace() {
  local target="$1"
  local tmp_file="${target}.lf.tmp.$$"
  LC_ALL=C sed $'s/\r$//' "$target" > "$tmp_file"
  cat "$tmp_file" > "$target"
  rm -f "$tmp_file"
}

write_sha256_file() {
  local dir="$1"
  local file_name="$2"
  if command -v sha256sum >/dev/null 2>&1; then
    (cd "$dir" && sha256sum "$file_name" > "${file_name}.sha256")
  elif command -v shasum >/dev/null 2>&1; then
    (cd "$dir" && shasum -a 256 "$file_name" > "${file_name}.sha256")
  else
    echo "error: neither sha256sum nor shasum found on PATH" >&2
    return 1
  fi
}

for f in \
  "$STAGE_BASE/module.prop" \
  "$STAGE_BASE/config.toml" \
  "$STAGE_BASE/customize.sh" \
  "$STAGE_BASE/post-fs-data.sh" \
  "$STAGE_BASE/action.sh" \
  "$STAGE_BASE/META-INF/com/google/android/update-binary" \
  "$STAGE_BASE/META-INF/com/google/android/updater-script"; do
  strip_cr_inplace "$f"
done

STRIP_DEMO_FLAG="0"
if [[ "${STRIP_WEBUI_DEMO:-${GITHUB_ACTIONS:-false}}" == "true" || "${STRIP_WEBUI_DEMO:-0}" == "1" ]]; then
  STRIP_DEMO_FLAG="1"
fi

if [ -n "$PREBUILT_WEBROOT" ]; then
  if [ ! -s "$PREBUILT_WEBROOT/index.html" ] || [ ! -s "$PREBUILT_WEBROOT/app.js" ]; then
    echo "error: --prebuilt-webroot ($PREBUILT_WEBROOT) must contain non-empty index.html and app.js" >&2
    exit 1
  fi
  echo "==> Copying prebuilt WebUI bundle from $PREBUILT_WEBROOT into staged webroot..."
  cp -R -L "$PREBUILT_WEBROOT/." "$STAGE_BASE/webroot/"
else
  NPM_BIN="$(command -v npm || true)"
  if [ -z "$NPM_BIN" ]; then
    echo "error: npm not found on PATH; install Node.js 22+ to build WebUI (or pass --prebuilt-webroot <dir>)" >&2
    exit 1
  fi

  if [[ "$NPM_BIN" == /mnt/* ]]; then
    if [ ! -d "$REPO_ROOT/webui/node_modules" ]; then
      echo "==> Installing WebUI dependencies via Windows npm interop..."
      (cd "$REPO_ROOT/webui" && npm ci)
    fi
    WEBUI_TMP_OUT="$(mktemp -d "$REPO_ROOT/webui/.stage-webroot.XXXXXX")"
    echo "==> Building WebUI bundle into staged webroot via Windows npm interop (STRIP_WEBUI_DEMO=${STRIP_DEMO_FLAG})..."
    (
      cd "$REPO_ROOT/webui"
      WSLENV="${WSLENV:+${WSLENV}:}STRIP_WEBUI_DEMO" \
        STRIP_WEBUI_DEMO="$STRIP_DEMO_FLAG" \
        npm run build -- --outDir "$(basename "$WEBUI_TMP_OUT")" --emptyOutDir
    )
    cp -R -L "$WEBUI_TMP_OUT/." "$STAGE_BASE/webroot/"
    rm -rf "$WEBUI_TMP_OUT"
    WEBUI_TMP_OUT=""
  else
    if [ ! -d "$REPO_ROOT/webui/node_modules" ]; then
      echo "==> Installing WebUI dependencies..."
      npm --prefix "$REPO_ROOT/webui" ci
    fi
    echo "==> Building WebUI bundle into staged webroot (STRIP_WEBUI_DEMO=${STRIP_DEMO_FLAG})..."
    STRIP_WEBUI_DEMO="$STRIP_DEMO_FLAG" npm --prefix "$REPO_ROOT/webui" run build -- --outDir "$STAGE_BASE/webroot" --emptyOutDir
  fi
fi

if [ -n "$(find "$STAGE_BASE/webroot" -type l -print -quit)" ]; then
  echo "error: staged webroot contains symlinks!" >&2
  exit 1
fi

while IFS= read -r -d '' wf; do
  strip_cr_inplace "$wf"
done < <(find "$STAGE_BASE/webroot" -type f \( -name '*.html' -o -name '*.css' -o -name '*.js' -o -name '*.json' -o -name '*.svg' -o -name '*.txt' -o -name '*.toml' \) -print0)

verify_no_cr() {
  local f="$1"
  if LC_ALL=C grep -q $'\r' "$f"; then
    echo "error: CR (CRLF) detected in staged module text file: $f" >&2
    exit 1
  fi
}

for f in \
  "$STAGE_BASE/module.prop" \
  "$STAGE_BASE/config.toml" \
  "$STAGE_BASE/customize.sh" \
  "$STAGE_BASE/post-fs-data.sh" \
  "$STAGE_BASE/action.sh" \
  "$STAGE_BASE/META-INF/com/google/android/update-binary" \
  "$STAGE_BASE/META-INF/com/google/android/updater-script"; do
  verify_no_cr "$f"
done

while IFS= read -r -d '' wf; do
  verify_no_cr "$wf"
done < <(find "$STAGE_BASE/webroot" -type f \( -name '*.html' -o -name '*.css' -o -name '*.js' -o -name '*.json' -o -name '*.svg' -o -name '*.txt' -o -name '*.toml' \) -print0)

if [ "$STRIP_DEMO_FLAG" = "1" ]; then
  if grep -rnEq 'buildDemoMockReport|buildDemoBootReport|demoBanner|demo_banner|toast_demo_preview|demo-data|@DEMO_START|@DEMO_END' "$STAGE_BASE/webroot"; then
    echo "error: staged webroot still contains browser demo tokens after STRIP_WEBUI_DEMO=1 build!" >&2
    exit 1
  fi
fi

if [ ! -s "packaging/ksu-module/fonts/bootvine-mono.ttf" ]; then
  SKIP_SURFACE_HOST_BUILD=1 bash "$SCRIPT_DIR/prepare-ci-assets.sh"
fi
SURFACE_JAR="$REPO_ROOT/target/surface-host/bootvine-surface.jar"
SURFACE_SRC="$REPO_ROOT/android-surface-host/src/bootvine/SurfaceHost.java"
if [ ! -s "$SURFACE_JAR" ] || [ "$SURFACE_SRC" -nt "$SURFACE_JAR" ]; then
  ANDROID_SDK_ROOT="$SDK_ROOT" bash "$SCRIPT_DIR/prepare-ci-assets.sh"
fi

cp target/surface-host/bootvine-surface.jar "$STAGE_BASE/bin/bootvine-surface.jar"
cp packaging/ksu-module/fonts/bootvine-mono.ttf "$STAGE_BASE/fonts/bootvine-mono.ttf"
python3 "$SCRIPT_DIR/generate-build-info.py" \
  --stage-dir "$STAGE_BASE" \
  --repo-root "$REPO_ROOT" \
  --bin "$CARGO_TARGET_DIR/aarch64-linux-android/release/bootvine-android" \
  --bin "$CARGO_TARGET_DIR/armv7-linux-androideabi/release/bootvine-android" \
  --bin "$CARGO_TARGET_DIR/x86_64-linux-android/release/bootvine-android" \
  --bin "$CARGO_TARGET_DIR/i686-linux-android/release/bootvine-android"
verify_no_cr "$STAGE_BASE/webroot/js/build-info.js"
chmod 0755 \
  "$STAGE_BASE/bin/bootvine-surface.jar" \
  "$STAGE_BASE/post-fs-data.sh" \
  "$STAGE_BASE/action.sh" \
  "$STAGE_BASE/customize.sh" \
  "$STAGE_BASE/META-INF/com/google/android/update-binary"

mkdir -p "$REPO_ROOT/dist"

package_single_abi() {
  local abi_suffix="$1"
  local ksu_arch="$2"
  local rust_target="$3"
  local pkg_stage
  pkg_stage="$(mktemp -d "$PKG_WORK_ROOT/pkg-${abi_suffix}.XXXXXX")"

  cp -a "$STAGE_BASE/." "$pkg_stage/"
  cp "$CARGO_TARGET_DIR/$rust_target/release/bootvine-android" "$pkg_stage/bin/bootvine-android"
  printf '%s\n' "$ksu_arch" > "$pkg_stage/bin/target_arch"
  chmod -R 0755 "$pkg_stage/bin"

  local zip_name="bootvine-android-${VERSION}-${abi_suffix}.zip"
  local out_zip="$REPO_ROOT/dist/$zip_name"
  rm -f "$out_zip" "$out_zip.sha256"
  (cd "$pkg_stage" && zip -q -r -9 "$out_zip" .)
  write_sha256_file "$REPO_ROOT/dist" "$zip_name"
  rm -rf "$pkg_stage"
  ls -lh "$out_zip"
  cat "$out_zip.sha256"
}

package_universal() {
  local pkg_stage
  pkg_stage="$(mktemp -d "$PKG_WORK_ROOT/pkg-universal.XXXXXX")"
  cp -a "$STAGE_BASE/." "$pkg_stage/"

  mkdir -p "$pkg_stage/bin/arm64" "$pkg_stage/bin/arm" "$pkg_stage/bin/x64" "$pkg_stage/bin/x86"
  cp "$CARGO_TARGET_DIR/aarch64-linux-android/release/bootvine-android"   "$pkg_stage/bin/arm64/bootvine-android"
  cp "$CARGO_TARGET_DIR/armv7-linux-androideabi/release/bootvine-android" "$pkg_stage/bin/arm/bootvine-android"
  cp "$CARGO_TARGET_DIR/x86_64-linux-android/release/bootvine-android"    "$pkg_stage/bin/x64/bootvine-android"
  cp "$CARGO_TARGET_DIR/i686-linux-android/release/bootvine-android"      "$pkg_stage/bin/x86/bootvine-android"
  chmod -R 0755 "$pkg_stage/bin"

  local zip_name="bootvine-android-${VERSION}-universal.zip"
  local out_zip="$REPO_ROOT/dist/$zip_name"
  rm -f "$out_zip" "$out_zip.sha256"
  (cd "$pkg_stage" && zip -q -r -9 "$out_zip" .)
  write_sha256_file "$REPO_ROOT/dist" "$zip_name"
  rm -rf "$pkg_stage"
  ls -lh "$out_zip"
  cat "$out_zip.sha256"
}

package_single_abi "arm64-v8a"   "arm64" "aarch64-linux-android"
if [ "$LOCAL_TEST" -eq 1 ]; then
  package_universal
  exit 0
fi
package_single_abi "armeabi-v7a" "arm"   "armv7-linux-androideabi"
package_single_abi "x86_64"      "x64"   "x86_64-linux-android"
package_single_abi "x86"         "x86"   "i686-linux-android"
package_universal

SAFE_VERSION="$(printf '%s' "$VERSION" | sed -E 's/[^A-Za-z0-9._-]+/_/g; s/^[._-]+//; s/[._-]+$//' | cut -c1-64)"
[ -z "$SAFE_VERSION" ] && SAFE_VERSION="unknown"
RELEASE_ASSET_NAME="bootvine-${VERSION_CODE}-${SAFE_VERSION}.zip"

cat > "$REPO_ROOT/dist/update.json" <<EOF
{
  "version": "${VERSION}",
  "versionCode": ${VERSION_CODE},
  "zipUrl": "https://github.com/HoneyWhiteCloud/Bootvine-for-Android/releases/download/${VERSION}/${RELEASE_ASSET_NAME}",
  "changelog": "https://raw.githubusercontent.com/HoneyWhiteCloud/Bootvine-for-Android/main/CHANGELOG.md"
}
EOF
if [ "$SYNC_UPDATE_JSON" -eq 1 ]; then
  cp "$REPO_ROOT/dist/update.json" "$REPO_ROOT/update.json"
fi
