import {
  isNativeBridgeSignal,
  previewRunningSignal,
  showToast,
} from "../state/appStore";
import {
  draftConfigSignal,
  isDirtyComputed,
  preservedColorsTomlSignal,
} from "../state/configStore";
import {
  execRootWithTimeout,
  serializeConfigToToml,
  shQuote,
  sleepMs,
  utf8ToBase64,
} from "./bridge";
import { flushPendingChips } from "./chip-utils";
import { BIN_PATH, LOG_PATH, MODULE_DIR } from "./constants";
import { t } from "./i18n";
import { loadBootLog } from "./logs-service";

let previewAbortInFlight = false;
let previewAbortResetTimer: ReturnType<typeof setTimeout> | null = null;

export async function abortLivePreview(): Promise<void> {
  if (!previewRunningSignal.peek() || previewAbortInFlight || !isNativeBridgeSignal.peek()) {
    return;
  }
  previewAbortInFlight = true;
  showToast(t("toast_preview_stopping"));
  const abortCmd =
    `if [ -f /dev/bootvine.pid ]; then ` +
    `pid="$(tr -d ' \\t\\r\\n' < /dev/bootvine.pid 2>/dev/null)"; ` +
    `case "$pid" in ''|*[!0-9]*) exit 0 ;; esac; ` +
    `if [ -r "/proc/$pid/cmdline" ] && tr '\\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -Eq 'bootvine-android|action\\.sh'; then ` +
    `for sf in /proc/[0-9]*/stat; do ` +
    `[ -r "$sf" ] || continue; ` +
    `cpid="\${sf#/proc/}"; cpid="\${cpid%/stat}"; ` +
    `IFS= read -r st < "$sf" 2>/dev/null || continue; ` +
    `rest="\${st##*) }"; set -- $rest; ` +
    `if [ "$2" = "$pid" ] && [ -r "/proc/$cpid/cmdline" ]; then ` +
    `ccmd="$(tr '\\0' ' ' < "/proc/$cpid/cmdline" 2>/dev/null)"; ` +
    `case "$ccmd" in *app_process*|*SurfaceHost*) ;; *bootvine-android*) kill -TERM "$cpid" 2>/dev/null ;; esac; ` +
    `fi; ` +
    `done; ` +
    `kill -TERM "$pid" 2>/dev/null; ` +
    `fi; ` +
    `fi`;
  try {
    await execRootWithTimeout(abortCmd, 2500);
  } finally {
    if (previewAbortResetTimer !== null) {
      clearTimeout(previewAbortResetTimer);
    }
    previewAbortResetTimer = setTimeout(() => {
      previewAbortInFlight = false;
      previewAbortResetTimer = null;
    }, 1000);
  }
}

export async function triggerLivePreview(): Promise<void> {
  if (previewRunningSignal.peek()) return;
  flushPendingChips();
  previewRunningSignal.value = true;
  previewAbortInFlight = false;
  let launchedNative = false;

  try {
    if (!isNativeBridgeSignal.peek()) {
      if (__ENABLE_BROWSER_DEMO__) {
        showToast(t("toast_demo_preview"));
      }
      return;
    }

    if (isDirtyComputed.peek()) {
      // RAM-only (tmpfs) unique temp config: never touches /data or the module dir, so
      // WebUI hot-upgrade scans stay clean and concurrent previews cannot clobber each other.
      const previewConfigPath = `/dev/bootvine-preview-${Date.now()}.toml`;
      const tomlText = serializeConfigToToml(
        draftConfigSignal.peek(),
        "",
        preservedColorsTomlSignal.peek()
      );
      const b64 = utf8ToBase64(tomlText);
      const writePreviewCmd =
        `{ printf '%s' '${b64}' | /system/bin/base64 -d > "${previewConfigPath}.tmp" && ` +
        `mv -f "${previewConfigPath}.tmp" "${previewConfigPath}" && ` +
        `chmod 0644 "${previewConfigPath}"; } || { rc=$?; rm -f "${previewConfigPath}.tmp" "${previewConfigPath}" 2>/dev/null; exit "$rc"; }`;
      const writeRes = await execRootWithTimeout(writePreviewCmd, 4000);
      if (writeRes.errno !== 0) {
        showToast(t("toast_save_err", { err: writeRes.stderr || String(writeRes.errno) }));
        return;
      }

      showToast(t("toast_preview"));
      const previewScript =
        `p="$1"; cpid=""; pid_owned=0; ` +
        `cl() { [ "$pid_owned" -eq 1 ] && rm -f /dev/bootvine.pid 2>/dev/null; rm -f "$p" 2>/dev/null; }; ` +
        `st() { if [ -n "$cpid" ]; then kill -TERM "$cpid" 2>/dev/null; wait "$cpid" 2>/dev/null; cpid=""; fi; }; ` +
        `trap cl EXIT; trap 'st; cl; exit 130' INT; trap 'st; cl; exit 143' TERM; trap 'st; cl; exit 129' HUP; ` +
        `if [ -f "$2/action.sh" ] && grep -q -- '--config' "$2/action.sh" 2>/dev/null; then ` +
        `/system/bin/sh "$2/action.sh" --config "$p" & cpid=$!; wait "$cpid"; rc=$?; cpid=""; exit "$rc"; ` +
        `else ` +
        `printf '%s\\n' "$$" > /dev/bootvine.pid; pid_owned=1; ` +
        `"$3" --mode preview --module-dir "$2" --config "$p" & cpid=$!; wait "$cpid"; rc=$?; cpid=""; exit "$rc"; ` +
        `fi`;
      const launchRes = await execRootWithTimeout(
        `nohup /system/bin/sh -c ${shQuote(previewScript)} _ ` +
          `"${previewConfigPath}" "${MODULE_DIR}" "${BIN_PATH}" </dev/null >>"${LOG_PATH}" 2>&1 &`,
        2500
      );
      if (launchRes.errno !== 0 && launchRes.errno !== 124) {
        await execRootWithTimeout(`rm -f "${previewConfigPath}" 2>/dev/null`, 1500);
        showToast(t("toast_save_err", { err: launchRes.stderr || String(launchRes.errno) }));
        return;
      }
      launchedNative = true;
    } else {
      showToast(t("toast_preview"));
      const fallbackPreviewScript =
        `cpid=""; ` +
        `cl() { rm -f /dev/bootvine.pid 2>/dev/null; }; ` +
        `st() { if [ -n "$cpid" ]; then kill -TERM "$cpid" 2>/dev/null; wait "$cpid" 2>/dev/null; cpid=""; fi; }; ` +
        `trap cl EXIT; trap 'st; cl; exit 130' INT; trap 'st; cl; exit 143' TERM; trap 'st; cl; exit 129' HUP; ` +
        `printf '%s\\n' "$$" > /dev/bootvine.pid; ` +
        `"$2" --mode preview --module-dir "$1" & cpid=$!; wait "$cpid"; rc=$?; cpid=""; exit "$rc"`;
      const launchRes = await execRootWithTimeout(
        `if [ -f "${MODULE_DIR}/action.sh" ]; then ` +
          `nohup /system/bin/sh "${MODULE_DIR}/action.sh" </dev/null >>"${LOG_PATH}" 2>&1 & ` +
          `else ` +
          `nohup /system/bin/sh -c ${shQuote(fallbackPreviewScript)} _ "${MODULE_DIR}" "${BIN_PATH}" </dev/null >>"${LOG_PATH}" 2>&1 & ` +
          `fi`,
        2500
      );
      if (launchRes.errno !== 0 && launchRes.errno !== 124) {
        showToast(t("toast_save_err", { err: launchRes.stderr || String(launchRes.errno) }));
        return;
      }
      launchedNative = true;
    }

    const pollCmd =
      `alive=0; ` +
      `if [ -f /dev/bootvine.pid ]; then ` +
      `pid="$(tr -d ' \\t\\r\\n' < /dev/bootvine.pid 2>/dev/null)"; ` +
      `case "$pid" in ''|*[!0-9]*) ;; *) ` +
      `if kill -0 "$pid" 2>/dev/null && [ -r "/proc/$pid/cmdline" ] && tr '\\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -Eq 'bootvine-android|action\\.sh'; then alive=1; fi ;; esac; ` +
      `fi; ` +
      `if [ "$alive" -eq 1 ]; then echo "ALIVE"; ` +
      `elif [ -d /dev/.bootvine.lock ]; then echo "LOCK"; ` +
      `else echo "GONE"; fi`;

    const MAX_POLLS = 480;
    const GRACE_POLLS = 4;
    let seenAlive = false;
    for (let i = 0; i < MAX_POLLS; i += 1) {
      await sleepMs(400);
      const pollRes = await execRootWithTimeout(pollCmd, 2000);
      const status = (pollRes.stdout || "").trim();
      if (status === "ALIVE") {
        seenAlive = true;
        continue;
      }
      if (status === "LOCK" && !seenAlive && i < GRACE_POLLS) {
        continue;
      }
      if (seenAlive || i >= GRACE_POLLS) {
        break;
      }
    }
  } finally {
    if (previewAbortResetTimer !== null) {
      clearTimeout(previewAbortResetTimer);
      previewAbortResetTimer = null;
    }
    previewRunningSignal.value = false;
    previewAbortInFlight = false;
    if (launchedNative) {
      void loadBootLog();
      if (isNativeBridgeSignal.peek() && draftConfigSignal.peek().fade_out_ms > 0) {
        setTimeout(() => {
          void loadBootLog();
        }, 550);
      }
    }
  }
}
