import { signal } from "@preact/signals";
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
  writeBase64FileChunked,
} from "./bridge";
import { flushPendingChips } from "./chip-utils";
import { BIN_PATH, LOG_PATH, MODULE_DIR } from "./constants";
import { t } from "./i18n";
import { loadBootLog } from "./logs-service";

export const previewCanStopSignal = signal(true);
let stopRequested = false;

export function abortLivePreview(): void {
  if (
    !previewRunningSignal.peek() ||
    !previewCanStopSignal.peek() ||
    stopRequested ||
    !isNativeBridgeSignal.peek()
  ) {
    return;
  }
  // Back can arrive while writing the draft or before action.sh owns the PID file.
  stopRequested = true;
  showToast(t("toast_preview_stopping"));
}

function previewPollCommand(launcherPid: string, stop: boolean): string {
  // Dirty previews can run action.sh as a child of the scratch-file wrapper.
  // A bridge timeout can lose $!; then we can only observe, never signal a shared PID.
  const owner = launcherPid
    ? `{ [ "$pid" = "${launcherPid}" ] || grep -Eq '^PPid:[[:space:]]+${launcherPid}$' "/proc/$pid/status" 2>/dev/null; } && `
    : "";
  const abortCmd = !stop || !owner ? "" : (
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
    `kill -TERM "$pid" 2>/dev/null; `
  );
  return (
    `alive=0; ` +
    `if [ -f /dev/bootvine.pid ]; then ` +
    `pid="$(tr -d ' \\t\\r\\n' < /dev/bootvine.pid 2>/dev/null)"; ` +
    `case "$pid" in ''|0*|*[!0-9]*) ;; *) ` +
    `if ${owner}kill -0 "$pid" 2>/dev/null && [ -r "/proc/$pid/cmdline" ] && tr '\\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -Eq 'bootvine-android|action\\.sh'; then alive=1; fi ;; esac; ` +
    `fi; ` +
    `if [ "$alive" -eq 1 ]; then ${abortCmd}echo "ALIVE"; ` +
    `elif [ -d /dev/.bootvine.lock ]; then echo "LOCK"; ` +
    `else echo "GONE"; fi`
  );
}

export async function triggerLivePreview(): Promise<void> {
  if (previewRunningSignal.peek()) return;
  flushPendingChips();
  stopRequested = false;
  previewRunningSignal.value = true;
  let launchedNative = false;
  let launcherPid = "";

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
      const writeRes = await writeBase64FileChunked(previewConfigPath, b64, { mode: "0644" });
      if (!writeRes.ok || stopRequested) {
        await execRootWithTimeout(`rm -f "${previewConfigPath}" 2>/dev/null`, 1200);
        if (!writeRes.ok) showToast(t("toast_save_err", { err: writeRes.error }));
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
          `"${previewConfigPath}" "${MODULE_DIR}" "${BIN_PATH}" </dev/null >>"${LOG_PATH}" 2>&1 & echo "$!"`,
        2500
      );
      if (launchRes.errno !== 0 && launchRes.errno !== 124) {
        await execRootWithTimeout(`rm -f "${previewConfigPath}" 2>/dev/null`, 1500);
        showToast(t("toast_save_err", { err: launchRes.stderr || String(launchRes.errno) }));
        return;
      }
      launcherPid = launchRes.stdout.trim();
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
          `fi; echo "$!"`,
        2500
      );
      if (launchRes.errno !== 0 && launchRes.errno !== 124) {
        showToast(t("toast_save_err", { err: launchRes.stderr || String(launchRes.errno) }));
        return;
      }
      launcherPid = launchRes.stdout.trim();
      launchedNative = true;
    }

    if (!/^[1-9][0-9]*$/.test(launcherPid) || launcherPid === "1") {
      launcherPid = "";
      previewCanStopSignal.value = false;
    }
    const pollCmd = previewPollCommand(launcherPid, false);
    const MAX_POLLS = 480;
    const GRACE_POLLS = 4;
    let seenAlive = false;
    for (let i = 0; i < MAX_POLLS; i += 1) {
      await sleepMs(400);
      const stopping = stopRequested;
      const cmd = stopping ? previewPollCommand(launcherPid, true) : pollCmd;
      const pollRes = await execRootWithTimeout(cmd, stopping ? 2500 : 2000);
      const status = (pollRes.stdout || "").trim();
      if (status === "ALIVE") {
        if (stopping) stopRequested = false;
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
    stopRequested = false;
    previewRunningSignal.value = false;
    previewCanStopSignal.value = true;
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
