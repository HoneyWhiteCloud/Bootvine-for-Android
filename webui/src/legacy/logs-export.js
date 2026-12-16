export function registerLogsExport() {


  const UI = (window.BootvineUI = window.BootvineUI || {});
  const { MODULE_DIR, CONFIG_PATH, LOG_PATH, GITHUB_REPO_URL, GITHUB_ISSUES_URL } = UI.constants;
  const { state } = UI;
  const {
    activeLang,
    t,
    detectNativeBridge,
    execRootWithTimeout,
    showToast,
    utf8ToBase64,
    shQuote,
    serializeConfigToToml,
    recordDiagEvent,
  } = UI.bridge;

  const SAVE_DIR_PREF_KEY = "bootvine_export_dir_v1";
  const DEFAULT_SAVE_DIR = "/sdcard/Download";
  let currentSaveDir = DEFAULT_SAVE_DIR;
  let saveDirLoadSeq = 0;
  let saveInProgress = false;
  let rawBootLogCache = "";

  function renderBootLogText(rawText) {
    const text = String(rawText ?? "").trim();
    rawBootLogCache = text;
    const box = document.getElementById("bootLogBox");
    if (!box) return;
    box.replaceChildren();
    if (!text) {
      const empty = document.createElement("span");
      empty.className = "log-empty-msg";
      empty.setAttribute("data-i18n", "log_empty");
      empty.textContent = t("log_empty");
      box.appendChild(empty);
      return;
    }

    const lines = text.split(/\r?\n/);
    const frag = document.createDocumentFragment();
    const tsRe = /^(\[(?:bootvine|SurfaceHost)[^\]]*\]|\[\s*\d+\.\d+s?\])\s?(.*)$/;
    const errRe = /\b(error|failed|fatal|panic|exception|abort|denied)\b/i;
    const errnoRe = /errno=[1-9]\d*/i;
    const bangErrRe = /^!\s/;
    const warnRe = /\b(warn|warning|timeout|timed out|degraded|fallback|skipping|stale)\b/i;
    const okRe = /\b(cleanly|ready|connected|finished)\b/i;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const lineSpan = document.createElement("span");
      lineSpan.className = "log-line";
      if (errRe.test(line) || errnoRe.test(line) || bangErrRe.test(line)) {
        lineSpan.classList.add("is-err");
      } else if (warnRe.test(line)) {
        lineSpan.classList.add("is-warn");
      } else if (okRe.test(line)) {
        lineSpan.classList.add("is-ok");
      }

      const m = line.match(tsRe);
      if (m) {
        const tsSpan = document.createElement("span");
        tsSpan.className = "log-ts";
        tsSpan.textContent = m[1];
        lineSpan.appendChild(tsSpan);
        const msgSpan = document.createElement("span");
        msgSpan.className = "log-msg";
        msgSpan.textContent = m[2] ? ` ${m[2]}` : "";
        lineSpan.appendChild(msgSpan);
      } else {
        lineSpan.textContent = line;
      }

      frag.appendChild(lineSpan);
      if (i < lines.length - 1) {
        frag.appendChild(document.createTextNode("\n"));
      }
    }
    box.appendChild(frag);
  }

  async function loadBootLog() {
    if (!state.isNativeBridge) return true;
    const res = await execRootWithTimeout(
      `if [ -f "${LOG_PATH}" ]; then tail -n 120 "${LOG_PATH}"; fi`,
      2500
    );
    if (res.errno !== 0) {
      return false;
    }
    renderBootLogText(res.stdout);
    return true;
  }

  function formatExportTimestamp(date = new Date()) {
    const pad = (n) => String(n).padStart(2, "0");
    return (
      `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
      `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
    );
  }

  async function buildDiagnosticBundleText() {
    const nowIso = new Date().toISOString();
    const versionText = document.getElementById("moduleVersionPill")?.textContent?.trim() || "unknown";
    const lines = [
      "=== Bootvine for Android WebUI & Runtime Diagnostic Log ===",
      `Exported At: ${nowIso}`,
      `Module Version: ${versionText}`,
      `UI Locale: ${activeLang()} (pref=${state.uiPrefs.lang}, colorMode=${state.uiPrefs.colorMode}, seed=${state.uiPrefs.seedSource})`,
      `Viewport: ${window.innerWidth}x${window.innerHeight} @ ${window.devicePixelRatio || 1}x`,
      `Location: ${location.href}`,
      `User-Agent: ${navigator.userAgent}`,
      `Bridge Status: isNativeBridge=${state.isNativeBridge}, ksu=${typeof window.ksu}, ksu_download=${typeof window.ksu_download}`,
      `Startup State: ready=${state.startupDiag.ready}, attempts=${state.startupDiag.attempts}, lastErrno=${state.startupDiag.lastProbeErrno ?? "none"}`,
    ];

    if (state.startupDiag.lastProbeStderr) {
      lines.push(`Last Probe Stderr: ${state.startupDiag.lastProbeStderr}`);
    }
    if (state.startupDiag.events.length > 0) {
      lines.push("", "--- WebUI Startup Timeline ---", ...state.startupDiag.events);
    }

    if (state.currentReport) {
      const meta = state.currentReport.meta || {};
      const checks = Array.isArray(state.currentReport.checks) ? state.currentReport.checks : [];
      const localize = UI.compat?.localizeCheckItem;
      lines.push(
        "",
        "--- Compatibility Probe Summary ---",
        `Device: ${meta.host_label || "--"}`,
        `ROM: ${meta.rom_label || "--"} (Android ${meta.android_release || "?"}, SDK ${meta.sdk_int || "?"})`,
        `SDK Diagnostics: ${meta.sdk_diagnostics || "--"}`,
        `Kernel: ${meta.kernel_release || "--"}`,
        `Display: ${meta.display_resolution || "--"}`,
        `Root & SELinux: ${meta.root_provider || "--"} | ${meta.selinux_mode || "--"}`,
        `Hardware Tier: ${state.currentReport.hardware_tier || "--"} | Effective Tier: ${state.currentReport.effective_tier || "--"}`,
        ...checks.map((c) => {
          const loc = localize ? localize(c, meta) : { name: c.id, detail: c.detail };
          return `[${c.supported ? "OK" : "NO"}] ${c.id} (${loc.name}): ${loc.detail}`;
        })
      );
    }

    if (detectNativeBridge()) {
      const shellDumpCmd =
        `echo ">>> /dev/bootvine.log <<<"; ` +
        `if [ -f "${LOG_PATH}" ]; then tail -n 240 "${LOG_PATH}"; else echo "(not present)"; fi; ` +
        `echo ""; echo ">>> config.toml <<<"; ` +
        `if [ -f "${CONFIG_PATH}" ]; then cat "${CONFIG_PATH}"; else echo "(not present)"; fi; ` +
        `echo ""; echo ">>> compat-report.json <<<"; ` +
        `if [ -f "${MODULE_DIR}/compat-report.json" ]; then cat "${MODULE_DIR}/compat-report.json"; else echo "(not present)"; fi; ` +
        `echo ""; echo ">>> /dev/bootvine-report.json <<<"; ` +
        `if [ -f "/dev/bootvine-report.json" ]; then cat "/dev/bootvine-report.json"; else echo "(not present)"; fi; ` +
        `echo ""; echo ">>> kernel/dmesg bootvine tail <<<"; ` +
        `dmesg 2>/dev/null | grep -iE 'bootvine|SurfaceHost' | tail -n 40 || true`;
      const dumpRes = await execRootWithTimeout(shellDumpCmd, 2000);
      lines.push(
        "",
        `--- Device Shell Snapshot (errno=${dumpRes.errno}) ---`,
        (dumpRes.stdout || dumpRes.stderr || "(empty)").trim()
      );
    } else {
      const domLog =
        rawBootLogCache || document.getElementById("bootLogBox")?.textContent?.trim() || "(empty)";
      lines.push(
        "",
        "--- In-Memory Serialized config.toml ---",
        serializeConfigToToml(
          state.config,
          "",
          state.preservedColorsToml
        ).trim(),
        "",
        "--- UI Log Buffer ---",
        domLog
      );
    }

    lines.push("");
    return lines.join("\n");
  }

  function normalizeSaveDir(raw) {
    let p = String(raw ?? "");
    if (!p.trim()) p = DEFAULT_SAVE_DIR;
    p = p.replace(/\\/g, "/");
    p = p.replace(/^\/storage\/emulated\/0(?=\/|$)/, "/sdcard");
    p = p.replace(/^\/storage\/self\/primary(?=\/|$)/, "/sdcard");
    p = p.replace(/\/+/g, "/");
    if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
    if (p !== "/sdcard" && !p.startsWith("/sdcard/")) {
      return DEFAULT_SAVE_DIR;
    }
    if (p.split("/").includes("..")) {
      return DEFAULT_SAVE_DIR;
    }
    return p;
  }

  function sanitizeExportFileName(raw, fallback) {
    const cleaned = String(raw || "")
      .trim()
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, "_")
      .replace(/^\.+/, "");
    return cleaned || fallback;
  }

  function renderSaveDirEmptyState(listEl, message) {
    const empty = document.createElement("div");
    empty.className = "save-dir-empty";
    empty.textContent = message;
    listEl.replaceChildren(empty);
  }

  async function loadSaveSubdirectories(dir) {
    const normalized = normalizeSaveDir(dir);
    currentSaveDir = normalized;
    const pathEl = document.getElementById("saveCurrentPath");
    const upBtn = document.getElementById("btnSaveDirUp");
    const listEl = document.getElementById("saveDirList");
    if (pathEl) pathEl.textContent = normalized;
    if (upBtn) upBtn.disabled = normalized === "/sdcard";

    document.querySelectorAll("#saveQuickDirs .save-dir-chip").forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.dir === normalized);
    });

    if (!listEl) return;
    saveDirLoadSeq += 1;
    const seq = saveDirLoadSeq;
    renderSaveDirEmptyState(listEl, t("save_dir_loading"));

    const listCmd =
      `if [ -d ${shQuote(normalized)} ]; then ` +
      `cd ${shQuote(normalized)} 2>/dev/null && ` +
      `for d in */; do [ -d "$d" ] && printf '%s\\n' "\${d%/}"; done; ` +
      `fi`;
    const res = await execRootWithTimeout(listCmd, 2500);
    if (seq !== saveDirLoadSeq) return;

    const folders = (res.stdout || "")
      .split(/\r?\n/)
      .filter((s) => s.length > 0 && s !== "*" && !s.startsWith("."))
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));

    if (folders.length === 0) {
      renderSaveDirEmptyState(listEl, t("save_dir_empty"));
      return;
    }

    const frag = document.createDocumentFragment();
    for (const name of folders) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "save-dir-item";
      btn.innerHTML =
        `<svg class="dir-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
        `<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />` +
        `</svg>` +
        `<span class="dir-name"></span>` +
        `<svg class="dir-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
        `<path d="m9 18 6-6-6-6" />` +
        `</svg>`;
      btn.querySelector(".dir-name").textContent = name;
      btn.addEventListener("click", () => {
        loadSaveSubdirectories(`${normalized}/${name}`);
      });
      frag.appendChild(btn);
    }
    listEl.replaceChildren(frag);
  }

  function openSaveLogModal(defaultFileName) {
    const modal = document.getElementById("saveLogModal");
    if (!modal) return;
    const openerEl = document.activeElement;
    let initialDir = DEFAULT_SAVE_DIR;
    try {
      initialDir = normalizeSaveDir(localStorage.getItem(SAVE_DIR_PREF_KEY) || DEFAULT_SAVE_DIR);
    } catch (_) {}

    const inputEl = document.getElementById("saveFileNameInput");
    if (inputEl) inputEl.value = defaultFileName;

    modal.classList.remove("hidden");
    UI.nav?.pushOverlay?.("saveLogModal", (o) => closeSaveLogModal(o), openerEl);
    loadSaveSubdirectories(initialDir);
  }

  function closeSaveLogModal(opts = {}) {
    const modal = document.getElementById("saveLogModal");
    if (!modal || modal.classList.contains("hidden")) return;
    if (!(opts && opts.fromOverlayStack) && UI.nav?.popOverlay) {
      if (UI.nav.popOverlay("saveLogModal") !== false) {
        return;
      }
    }
    modal.classList.add("hidden");
  }

  async function confirmSaveLogModal() {
    if (saveInProgress) return;
    saveInProgress = true;
    const confirmBtn = document.getElementById("btnSaveModalConfirm");
    if (confirmBtn) confirmBtn.disabled = true;

    try {
      const fallbackName = `bootvine-diagnostic-${formatExportTimestamp()}.log`;
      const inputEl = document.getElementById("saveFileNameInput");
      const fileName = sanitizeExportFileName(inputEl?.value, fallbackName);
      const targetDir = normalizeSaveDir(currentSaveDir);
      const fullPath = `${targetDir}/${fileName}`;

      const content = await buildDiagnosticBundleText();
      const b64 = utf8ToBase64(content);

      let writeErr = null;
      if (detectNativeBridge()) {
        const tmpPath = `${fullPath}.tmp`;
        const MAX_B64_CHUNK = 49152;
        const mkdirRes = await execRootWithTimeout(
          `mkdir -p ${shQuote(targetDir)} && rm -f ${shQuote(tmpPath)}`,
          2500
        );
        if (mkdirRes.errno !== 0) {
          writeErr = mkdirRes.stderr || `errno=${mkdirRes.errno}`;
        } else {
          const totalChunks = Math.max(1, Math.ceil(b64.length / MAX_B64_CHUNK));
          for (let i = 0; i < totalChunks; i += 1) {
            const chunk = b64.slice(i * MAX_B64_CHUNK, (i + 1) * MAX_B64_CHUNK);
            const redir = i === 0 ? ">" : ">>";
            const chunkCmd = `printf '%s' '${chunk}' | /system/bin/base64 -d ${redir} ${shQuote(tmpPath)}`;
            const chunkRes = await execRootWithTimeout(chunkCmd, 3500);
            if (chunkRes.errno !== 0) {
              writeErr = chunkRes.stderr || `errno=${chunkRes.errno}`;
              break;
            }
          }

          if (writeErr !== null) {
            await execRootWithTimeout(`rm -f ${shQuote(tmpPath)} 2>/dev/null`, 1200);
          } else {
            const finalizeRes = await execRootWithTimeout(
              `[ -s ${shQuote(tmpPath)} ] && mv -f ${shQuote(tmpPath)} ${shQuote(fullPath)}`,
              2500
            );
            if (finalizeRes.errno !== 0) {
              await execRootWithTimeout(`rm -f ${shQuote(tmpPath)} 2>/dev/null`, 1200);
              writeErr = finalizeRes.stderr || `errno=${finalizeRes.errno}`;
            } else {
              await execRootWithTimeout(
                `chmod 0664 ${shQuote(fullPath)} 2>/dev/null; ` +
                  `/system/bin/am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d ${shQuote("file://" + fullPath)} >/dev/null 2>&1; ` +
                  `true`,
                2500
              );
            }
          }
        }
      } else {
        writeErr = "native bridge unavailable";
      }

      if (writeErr !== null) {
        let savedViaFallback = false;
        if (
          targetDir === "/sdcard/Download" &&
          typeof window.ksu_download !== "undefined" &&
          typeof window.ksu_download.save === "function"
        ) {
          try {
            window.ksu_download.save(b64, fileName);
            savedViaFallback = true;
          } catch (dlErr) {
            writeErr = String(dlErr?.message || dlErr || writeErr);
          }
        }
        if (!savedViaFallback) {
          showToast(t("toast_export_err", { err: writeErr }));
          return;
        }
      }

      try {
        localStorage.setItem(SAVE_DIR_PREF_KEY, targetDir);
      } catch (_) {}

      closeSaveLogModal();
      showToast(t("toast_log_saved_path", { path: fullPath }));
    } catch (err) {
      showToast(t("toast_export_err", { err: String(err?.message || err) }));
    } finally {
      saveInProgress = false;
      if (confirmBtn) confirmBtn.disabled = false;
    }
  }

  async function exportDiagnosticLogs() {
    const fileName = `bootvine-diagnostic-${formatExportTimestamp()}.log`;
    if (detectNativeBridge()) {
      openSaveLogModal(fileName);
      return;
    }

    // Manager WebViews (e.g. MMRL) may expose a native download bridge without ksu.exec;
    // `<a download>` blob links frequently fail there, so prefer the bridge when present.
    if (
      typeof window.ksu_download !== "undefined" &&
      typeof window.ksu_download.save === "function"
    ) {
      try {
        const bridgeContent = await buildDiagnosticBundleText();
        window.ksu_download.save(utf8ToBase64(bridgeContent), fileName);
        showToast(t("toast_log_exported"));
        return;
      } catch (err) {
        recordDiagEvent(`ksu_download.save fallback: ${err?.message || err}`);
      }
    }

    const isAndroidWebView = /\bwv\b/i.test(navigator.userAgent || "");
    if (!isAndroidWebView && typeof window.showSaveFilePicker === "function") {
      let pickerBlurred = false;
      const onBlur = () => {
        pickerBlurred = true;
      };
      window.addEventListener("blur", onBlur, { once: true, passive: true });
      const startedAt = performance.now();
      try {
        const fileHandle = await window.showSaveFilePicker({
          suggestedName: fileName,
          types: [
            {
              description: "Bootvine Diagnostic Log",
              accept: { "text/plain": [".log", ".txt"] },
            },
          ],
        });
        window.removeEventListener("blur", onBlur);
        const content = await buildDiagnosticBundleText();
        const writable = await fileHandle.createWritable();
        await writable.write(content);
        await writable.close();
        showToast(t("toast_log_exported"));
        return;
      } catch (err) {
        window.removeEventListener("blur", onBlur);
        const elapsed = performance.now() - startedAt;
        if (err && err.name === "AbortError" && (pickerBlurred || elapsed > 450)) {
          return;
        }
        recordDiagEvent(`showSaveFilePicker fallback: ${err?.name || err}`);
      }
    }

    try {
      const content = await buildDiagnosticBundleText();
      const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
      const blobUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = blobUrl;
      anchor.download = fileName;
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
      showToast(t("toast_log_exported"));
    } catch (err) {
      showToast(t("toast_export_err", { err: String(err?.message || err) }));
    }
  }

  async function openExternalUrl(targetUrl) {
    try {
      if (
        typeof window.ksu_download !== "undefined" &&
        typeof window.ksu_download.openExternal === "function"
      ) {
        window.ksu_download.openExternal(targetUrl);
        return;
      }
      if (detectNativeBridge()) {
        const res = await execRootWithTimeout(
          `/system/bin/am start -a android.intent.action.VIEW -d ${shQuote(targetUrl)} >/dev/null 2>&1`,
          1800
        );
        if (res.errno === 0) return;
      }
    } catch (_) {}
    window.open(targetUrl, "_blank", "noopener,noreferrer");
  }

  function bindLogsUi() {
    document.getElementById("btnRefreshLog")?.addEventListener("click", async () => {
      const ok = await loadBootLog();
      if (ok) showToast(t("toast_log_refreshed"));
    });
    document.getElementById("btnCopyBootLog")?.addEventListener("click", async () => {
      const text = rawBootLogCache || document.getElementById("bootLogBox")?.textContent || "";
      const ok = await UI.bridge.copyTextToClipboard(text);
      showToast(t(ok ? "toast_log_copied" : "toast_copy_err"));
    });
    document.getElementById("btnCopyToml")?.addEventListener("click", async () => {
      const text = document.getElementById("tomlPreviewBox")?.textContent || "";
      const ok = await UI.bridge.copyTextToClipboard(text);
      showToast(t(ok ? "toast_toml_copied" : "toast_copy_err"));
    });
    document.getElementById("btnExportLog")?.addEventListener("click", exportDiagnosticLogs);
    document.getElementById("btnLogsOpenGithub")?.addEventListener("click", () => {
      openExternalUrl(GITHUB_REPO_URL);
    });
    document.getElementById("btnStartupExportLog")?.addEventListener("click", exportDiagnosticLogs);
    document.getElementById("btnStartupOpenGithub")?.addEventListener("click", () => {
      openExternalUrl(GITHUB_ISSUES_URL);
    });
    document.getElementById("btnSaveModalClose")?.addEventListener("click", () => closeSaveLogModal());
    document.getElementById("btnSaveModalCancel")?.addEventListener("click", () => closeSaveLogModal());
    document.getElementById("btnSaveModalConfirm")?.addEventListener("click", confirmSaveLogModal);
    document.getElementById("btnSaveDirUp")?.addEventListener("click", () => {
      if (currentSaveDir === "/sdcard") return;
      const parent = currentSaveDir.slice(0, currentSaveDir.lastIndexOf("/")) || "/sdcard";
      loadSaveSubdirectories(parent);
    });
    document.querySelectorAll("#saveQuickDirs .save-dir-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        if (chip.dataset.dir) loadSaveSubdirectories(chip.dataset.dir);
      });
    });
    document.getElementById("saveLogModal")?.addEventListener("click", (e) => {
      if (e.target === e.currentTarget) closeSaveLogModal();
    });
  }

  UI.logs = {
    loadBootLog,
    renderBootLogText,
    closeSaveLogModal,
    bindLogsUi,
  };
}
