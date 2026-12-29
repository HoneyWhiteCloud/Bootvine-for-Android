import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createHash, generateKeyPairSync, sign as cryptoSign, webcrypto } from "node:crypto";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
const WEBUI_DIR = path.join(REPO_ROOT, "webui");

const webuiRequire = createRequire(path.join(WEBUI_DIR, "package.json"));
let esbuild;
try {
  esbuild = webuiRequire("esbuild");
} catch {
  const viteEntry = webuiRequire.resolve("vite");
  const viteRequire = createRequire(viteEntry);
  esbuild = viteRequire("esbuild");
}

function buildTestBundle() {
  const entryLines = [
    'import * as bridge from "./core/bridge";',
    'import * as constants from "./core/constants";',
    'import * as appStore from "./state/appStore";',
    'import * as configStore from "./state/configStore";',
    'import { buildVerifyController } from "./state/buildVerify";',
    'import { OFFICIAL_PUBLIC_MODULUS_HEX, buildCanonicalBuildInfoJs, buildCanonicalBytes, createBuildVerifyController, expectedBuildInfoJsSha256, extractBuildInfoJson, validateManifestShape, verifyLiveFilesOnDisk } from "./core/build-verify";',
    'import { loadBundledNerdFont } from "./engine/nerd-font-loader";',
    'import * as theme from "./core/theme";',
    'import { BOOTVINE_I18N, langSignal, t } from "./core/i18n";',
    'import * as overlayHistory from "./core/overlay-history";',
    'import * as livePreview from "./core/live-preview";',
    'import { bindNavDrag } from "./core/nav-drag";',
    'import * as chipUtils from "./core/chip-utils";',
    'import * as bootReportSvc from "./core/boot-report-service";',
    'import * as compatHelpers from "./core/compat-helpers";',
    'import { effect as signalsEffect } from "@preact/signals";',
    'import * as logsSvc from "./core/logs-service";',
    'import * as startup from "./core/startup";',
    'import { selectNextDeferredTab } from "./components/AppShell";',
    'import { splitOptionLabel } from "./components/Md3Select";',
    'import * as tuiSim from "./engine/tui-simulator";',
    'import * as simulatorStore from "./state/simulatorStore";',
    "globalThis.__testExports = { bridge, constants, appStore, configStore, buildVerifyController, OFFICIAL_PUBLIC_MODULUS_HEX, buildCanonicalBuildInfoJs, buildCanonicalBytes, createBuildVerifyController, expectedBuildInfoJsSha256, extractBuildInfoJson, validateManifestShape, verifyLiveFilesOnDisk, loadBundledNerdFont, theme, BOOTVINE_I18N, langSignal, t, overlayHistory, livePreview, bindNavDrag, chipUtils, bootReportSvc, compatHelpers, signalsEffect, logsSvc, startup, selectNextDeferredTab, splitOptionLabel, tuiSim, simulatorStore };",
  ].join("\n");

  const res = esbuild.buildSync({
    stdin: {
      contents: entryLines,
      resolveDir: path.join(WEBUI_DIR, "src"),
      loader: "ts",
    },
    absWorkingDir: WEBUI_DIR,
    bundle: true,
    write: false,
    format: "iife",
    target: "es2020",
    platform: "browser",
    jsx: "automatic",
    jsxImportSource: "preact",
    define: {
      __ENABLE_BROWSER_DEMO__: "true",
      __BOOTVINE_MODULE_VERSION__: JSON.stringify("v0.3.1"),
    },
  });
  return res.outputFiles[0].text;
}

const BUNDLE_CORE = buildTestBundle();

function createWebUiContext({
  cryptoImpl = webcrypto,
  initialLocalStorage = null,
  documentImpl = null,
  matchMediaImpl = null,
  requestAnimationFrameImpl = null,
  cancelAnimationFrameImpl = null,
} = {}) {
  const storage = new Map(initialLocalStorage ? Object.entries(initialLocalStorage) : []);
  const sandbox = {
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Symbol,
    RegExp,
    JSON,
    Promise,
    Error,
    BigInt,
    Uint8Array,
    Uint32Array,
    DataView,
    ArrayBuffer,
    TextEncoder,
    TextDecoder,
    URLSearchParams,
    btoa: (str) => Buffer.from(str, "binary").toString("base64"),
    atob: (b64) => Buffer.from(b64, "base64").toString("binary"),
    parseInt,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    performance: { now: () => Date.now() },
    navigator: { languages: ["en-US"], language: "en-US" },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    document: documentImpl || {
      getElementById: () => null,
      documentElement: null,
      querySelectorAll: () => [],
    },
  };
  if (typeof matchMediaImpl === "function") {
    sandbox.matchMedia = matchMediaImpl;
  }
  if (typeof requestAnimationFrameImpl === "function") {
    sandbox.requestAnimationFrame = requestAnimationFrameImpl;
  }
  if (typeof cancelAnimationFrameImpl === "function") {
    sandbox.cancelAnimationFrame = cancelAnimationFrameImpl;
  }
  if (cryptoImpl !== undefined) {
    sandbox.crypto = cryptoImpl;
  }
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(BUNDLE_CORE, sandbox, {
    filename: "webui-core.iife.js",
  });
  return sandbox;
}

function makeSampleManifest({
  channel = "release",
  version = "v0.3.1",
  versionCode = 310,
  commit = "abc1234",
} = {}) {
  const digestA = "a".repeat(64);
  const digestB = "b".repeat(64);
  return {
    schema: 1,
    channel,
    version,
    versionCode,
    commit,
    bins: [digestA],
    files: {
      "action.sh": digestB,
      "bin/bootvine-surface.jar": digestB,
      "fonts/bootvine-mono.ttf": digestB,
      "module.prop": digestB,
      "post-fs-data.sh": digestB,
      "webroot/app.js": digestB,
      "webroot/index.html": digestB,
    },
    signature: "0".repeat(512),
  };
}

function buildCanonicalMessage(info) {
  const lines = [
    "bootvine-build-v1",
    `channel=${info.channel}`,
    `version=${info.version}`,
    `version_code=${info.versionCode}`,
    `commit=${info.commit}`,
    `bins=${info.bins.join(",")}`,
  ];
  for (const rel of Object.keys(info.files).sort()) {
    lines.push(`file:${rel}=${info.files[rel]}`);
  }
  return Buffer.from(lines.join("\n"), "utf8");
}

test("bridge.ts extractColorsTomlSections preserves [colors] tables while ignoring multiline strings", () => {
  const ctx = createWebUiContext();
  assert.equal(ctx.BootvineUI, undefined);
  const { extractColorsTomlSections } = ctx.__testExports.bridge;

  const rawToml = [
    "[android]",
    'custom-host = """',
    "[colors]",
    'fg = "#112233"',
    '"""',
    "custom-note = '''",
    "[colors.palette]",
    'bg = "#000000"',
    "'''",
    "",
    "[colors]",
    'bg = "#1a1b26"',
    'fg = "#c0caf5"',
    "",
    "[colors.palette]",
    'accent = "#7aa2f7"',
    "",
    "[panels]",
    "show-timeline = true",
    "",
  ].join("\n");

  const extracted = extractColorsTomlSections(rawToml);
  assert.equal(
    extracted,
    [
      "[colors]",
      'bg = "#1a1b26"',
      'fg = "#c0caf5"',
      "",
      "[colors.palette]",
      'accent = "#7aa2f7"',
    ].join("\n")
  );

  assert.equal(extractColorsTomlSections('[timing]\nkeep-final-frame-for = "2s"\n'), "");

  const quotedColors = extractColorsTomlSections(
    '["colors".custom]\naccent = "#fff"\n[display]\nfps = 60\n'
  );
  assert.equal(quotedColors, '["colors".custom]\naccent = "#fff"');
});

test("bridge.ts serializeConfigToToml round-trips defaults, clamps bounds, escapes strings, and retains [colors]", () => {
  const ctx = createWebUiContext();
  const { DEFAULT_CONFIG } = ctx.__testExports.constants;
  const { extractColorsTomlSections, serializeConfigToToml } = ctx.__testExports.bridge;

  const customColors = [
    "[colors]",
    'bg = "#101218"',
    "",
    "[colors.extra]",
    'accent = "#88c0d0"',
  ].join("\n");

  const input = {
    ...DEFAULT_CONFIG,
    fps: 999,
    preview_speed: 3.25,
    orientation: "LANDSCAPE",
    theme: "monet",
    monet_seed: "#7aa2f7",
    custom_host: 'Pixel "9"\nPro\\Test',
    extra_daemons: ["vendor.qti", "hwservicemanager"],
    ignored_failures: ["wifisar"],
    columns: 20,
    bg_opacity: 10,
  };

  const toml = serializeConfigToToml(input, "", customColors);
  assert.match(toml, /\[timing\]/);
  assert.match(toml, /fps = 120\b/);
  assert.match(toml, /preview-speed = 3\.25\b/);
  assert.match(toml, /orientation = "landscape"/);
  assert.match(toml, /monet-seed = "#7aa2f7"/);
  assert.match(toml, /custom-host = "Pixel \\"9\\" Pro\\\\Test"/);
  assert.match(toml, /extra-daemons = \["vendor\.qti", "hwservicemanager"\]/);
  assert.match(toml, /ignored-failures = \["wifisar"\]/);
  assert.match(toml, /columns = 44\b/);
  assert.match(toml, /bg-opacity = 35\b/);
  assert.equal(extractColorsTomlSections(toml), customColors);
});

test("build-verify.ts rejects unsigned/forged manifests and classifies build statuses accurately", async () => {
  const ctx = createWebUiContext();
  const {
    verifyManifestSignature,
    verifyManifestSignatureAsync,
    classifyBuildStatus,
    classifyNativeReportMeta,
  } = ctx.__testExports.buildVerifyController;

  const unsigned = makeSampleManifest();
  assert.equal(verifyManifestSignature(unsigned), false);
  assert.equal(await verifyManifestSignatureAsync(unsigned), false);

  const forged = makeSampleManifest();
  forged.signature = "a".repeat(512);
  assert.equal(verifyManifestSignature(forged), false);
  assert.equal(await verifyManifestSignatureAsync(forged), false);

  const badPath = makeSampleManifest();
  badPath.files["../evil"] = "b".repeat(64);
  assert.equal(verifyManifestSignature(badPath), false);
  assert.equal(await verifyManifestSignatureAsync(badPath), false);

  assert.deepEqual(
    { ...classifyBuildStatus({ channel: "release", version: "v1.0.0", commit: "abc" }, true, true) },
    { visible: false, kind: "release", meta: "v1.0.0 · abc" }
  );
  assert.deepEqual(
    {
      ...classifyBuildStatus(
        { channel: "prerelease", version: "v1.0.0-rc.1", commit: "abc" },
        true,
        true
      ),
    },
    { visible: true, kind: "prerelease", meta: "v1.0.0-rc.1 · abc" }
  );
  assert.deepEqual(
    { ...classifyBuildStatus({ channel: "ci", version: "v1.0.0", commit: "abc" }, false, false) },
    { visible: true, kind: "ci_unsigned", meta: "v1.0.0 · abc" }
  );
  assert.deepEqual(
    {
      ...classifyNativeReportMeta({
        module_version: "v1.0.0",
        build_commit: "abc",
        build_official_sig: true,
        build_integrity_ok: true,
        build_status: "release",
        build_channel: "release",
      }),
    },
    { visible: false, kind: "release", meta: "v1.0.0 · abc" }
  );
});

test("build-verify.ts validateManifestShape checks 7 core required files and >= 7 file count", () => {
  const ctx = createWebUiContext();
  const { validateManifestShape } = ctx.__testExports;

  const validSeven = makeSampleManifest();
  assert.equal(Object.keys(validSeven.files).length, 7);
  assert.equal(validateManifestShape(validSeven), true);

  const missingAppTooFew = makeSampleManifest();
  delete missingAppTooFew.files["webroot/app.js"];
  assert.equal(Object.keys(missingAppTooFew.files).length, 6);
  assert.equal(validateManifestShape(missingAppTooFew), false);

  const missingAppWithExtra = makeSampleManifest();
  delete missingAppWithExtra.files["webroot/app.js"];
  missingAppWithExtra.files["webroot/assets/style.css"] = "b".repeat(64);
  assert.equal(Object.keys(missingAppWithExtra.files).length, 7);
  assert.equal(validateManifestShape(missingAppWithExtra), false);

  const missingIndexHtml = makeSampleManifest();
  delete missingIndexHtml.files["webroot/index.html"];
  missingIndexHtml.files["webroot/assets/style.css"] = "b".repeat(64);
  assert.equal(Object.keys(missingIndexHtml.files).length, 7);
  assert.equal(validateManifestShape(missingIndexHtml), false);
});

test("build-verify.ts WebCrypto fast path and BigInt fallback both verify valid RSA-2048 signatures and reject tampering", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicExponent: 0x10001,
  });
  const pubJwk = publicKey.export({ format: "jwk" });
  const testModulusHex = Buffer.from(pubJwk.n, "base64url").toString("hex");
  assert.equal(testModulusHex.length, 512);

  const validManifest = makeSampleManifest();
  const sigBuf = cryptoSign("sha256", buildCanonicalMessage(validManifest), privateKey);
  validManifest.signature = sigBuf.toString("hex");

  const tamperedManifest = { ...validManifest, version: "v9.9.9" };
  const tamperedSig = {
    ...validManifest,
    signature:
      validManifest.signature.slice(0, 510) +
      (validManifest.signature.endsWith("00") ? "ff" : "00"),
  };

  // 1. Sync BigInt path & WebCrypto path
  const webCryptoCtx = createWebUiContext({ cryptoImpl: webcrypto });
  assert.equal(
    webCryptoCtx.__testExports.buildVerifyController.verifyManifestSignature(
      validManifest,
      testModulusHex
    ),
    true
  );
  assert.equal(
    webCryptoCtx.__testExports.buildVerifyController.verifyManifestSignature(
      tamperedManifest,
      testModulusHex
    ),
    false
  );
  assert.equal(
    webCryptoCtx.__testExports.buildVerifyController.verifyManifestSignature(
      tamperedSig,
      testModulusHex
    ),
    false
  );
  assert.equal(
    await webCryptoCtx.__testExports.buildVerifyController.verifyManifestSignatureAsync(
      validManifest,
      testModulusHex
    ),
    true
  );
  assert.equal(
    await webCryptoCtx.__testExports.buildVerifyController.verifyManifestSignatureAsync(
      tamperedManifest,
      testModulusHex
    ),
    false
  );
  assert.equal(
    await webCryptoCtx.__testExports.buildVerifyController.verifyManifestSignatureAsync(
      tamperedSig,
      testModulusHex
    ),
    false
  );

  // 2. Fallback when crypto.subtle is unavailable (non-secure context / legacy WebView)
  const noSubtleCtx = createWebUiContext({ cryptoImpl: {} });
  assert.equal(
    await noSubtleCtx.__testExports.buildVerifyController.verifyManifestSignatureAsync(
      validManifest,
      testModulusHex
    ),
    true
  );
  assert.equal(
    await noSubtleCtx.__testExports.buildVerifyController.verifyManifestSignatureAsync(
      tamperedManifest,
      testModulusHex
    ),
    false
  );

  // 3. Fallback when crypto.subtle.verify throws
  const throwingSubtleCtx = createWebUiContext({
    cryptoImpl: {
      subtle: {
        importKey: async () => ({}),
        verify: async () => {
          throw new Error("simulated WebView subtle failure");
        },
      },
    },
  });
  assert.equal(
    await throwingSubtleCtx.__testExports.buildVerifyController.verifyManifestSignatureAsync(
      validManifest,
      testModulusHex
    ),
    true
  );
  assert.equal(
    await throwingSubtleCtx.__testExports.buildVerifyController.verifyManifestSignatureAsync(
      tamperedSig,
      testModulusHex
    ),
    false
  );
});

test("build-verify.ts compensates scrolled .tab-view panels when banner collapses or expands", () => {
  const ops = [];
  const cssVars = new Map();
  const rafQueue = new Map();
  let nextRafId = 1;

  function makeClassList(ownerId, initial = []) {
    const classes = new Set(initial);
    return {
      add(cls) {
        ops.push(`${ownerId}:class+:${cls}`);
        classes.add(cls);
      },
      remove(cls) {
        ops.push(`${ownerId}:class-:${cls}`);
        classes.delete(cls);
      },
      toggle(cls, force) {
        if (force === undefined) {
          if (classes.has(cls)) classes.delete(cls);
          else classes.add(cls);
          return classes.has(cls);
        }
        if (force) classes.add(cls);
        else classes.delete(cls);
        return Boolean(force);
      },
      contains(cls) {
        return classes.has(cls);
      },
    };
  }

  function makePanel(id, initialScrollTop) {
    let scrollTop = initialScrollTop;
    const classList = makeClassList(id, ["tab-view"]);
    return {
      id,
      classList,
      get offsetTop() {
        ops.push(`${id}:read:offsetTop`);
        return 0;
      },
      get scrollTop() {
        return scrollTop;
      },
      set scrollTop(value) {
        ops.push(`${id}:write:scrollTop=${value}`);
        scrollTop = value;
      },
    };
  }

  const bannerListeners = new Map();
  const banner = {
    id: "buildNoticeBanner",
    dataset: {},
    classList: makeClassList("buildNoticeBanner"),
    removeAttribute() {},
    addEventListener(type, fn) {
      if (!bannerListeners.has(type)) bannerListeners.set(type, new Set());
      bannerListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      if (bannerListeners.has(type)) bannerListeners.get(type).delete(fn);
    },
    dispatchTransitionEnd(propertyName) {
      const set = bannerListeners.get("transitionend");
      if (!set) return;
      for (const fn of Array.from(set)) {
        fn({ target: banner, propertyName });
      }
    },
  };

  let stackHeight = 64;
  const stack = {
    id: "topBannerStack",
    children: [banner],
    classList: makeClassList("topBannerStack"),
    getBoundingClientRect() {
      return { height: stackHeight };
    },
  };

  const panelReport = makePanel("panel-report", 400);
  const panelCompat = makePanel("panel-compat", 20);
  const panelLogs = makePanel("panel-logs", 0);
  const panels = [panelReport, panelCompat, panelLogs];

  const documentMock = {
    documentElement: {
      style: {
        setProperty(name, value) {
          ops.push(`setCssVar:${name}=${value}`);
          cssVars.set(name, value);
        },
      },
    },
    getElementById(id) {
      if (id === "topBannerStack") return stack;
      if (id === "buildNoticeBanner") return banner;
      return null;
    },
    querySelectorAll(selector) {
      return selector === ".tab-view" ? panels : [];
    },
  };

  const ctx = createWebUiContext({
    documentImpl: documentMock,
    matchMediaImpl: () => ({ matches: false }),
    requestAnimationFrameImpl(cb) {
      const id = nextRafId;
      nextRafId += 1;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrameImpl(id) {
      rafQueue.delete(id);
    },
  });

  const { syncBannerOffset, dismissBanner } = ctx.__testExports.buildVerifyController;

  // 1. Initial sync (prevPx = -1 -> 64): no panel scroll compensation.
  syncBannerOffset();
  assert.equal(cssVars.get("--banner-offset"), "64px");
  assert.equal(panelReport.scrollTop, 400);
  assert.equal(panelCompat.scrollTop, 20);
  assert.equal(panelLogs.scrollTop, 0);
  assert.equal(panelReport.classList.contains("no-banner-offset-transition"), false);
  assert.equal(rafQueue.size, 0);

  // 2. Dismiss banner on scrolled #panel-report (64px -> 0px).
  ops.length = 0;
  dismissBanner();
  assert.equal(banner.classList.contains("is-closing"), true);
  banner.dispatchTransitionEnd("opacity");

  assert.equal(banner.classList.contains("hidden"), true);
  assert.equal(cssVars.get("--banner-offset"), "0px");
  assert.equal(panelReport.scrollTop, 336);
  assert.equal(panelCompat.scrollTop, 0);
  assert.equal(panelLogs.scrollTop, 0);

  assert.equal(panelReport.classList.contains("no-banner-offset-transition"), true);
  assert.equal(panelCompat.classList.contains("no-banner-offset-transition"), true);
  assert.equal(panelLogs.classList.contains("no-banner-offset-transition"), false);

  const idxLock = ops.indexOf("panel-report:class+:no-banner-offset-transition");
  const idxCss = ops.indexOf("setCssVar:--banner-offset=0px");
  const idxFlush = ops.indexOf("panel-report:read:offsetTop");
  const idxScroll = ops.indexOf("panel-report:write:scrollTop=336");
  assert.ok(idxLock >= 0 && idxLock < idxCss, "transition suppressed before changing CSS var");
  assert.ok(idxCss < idxFlush, "CSS var updated before layout flush");
  assert.ok(idxFlush < idxScroll, "layout flushed before compensating scrollTop");

  // 3. Flushing queued rAF restores padding-top transition on compensated panels.
  assert.equal(rafQueue.size, 1);
  for (const [id, cb] of Array.from(rafQueue.entries())) {
    rafQueue.delete(id);
    cb(0);
  }
  assert.equal(panelReport.classList.contains("no-banner-offset-transition"), false);
  assert.equal(panelCompat.classList.contains("no-banner-offset-transition"), false);

  // 4. Banner reappearing/expanding while scrolled (0px -> 52px) increases scrolled scrollTop.
  banner.classList.remove("hidden");
  stackHeight = 52;
  syncBannerOffset();
  assert.equal(cssVars.get("--banner-offset"), "52px");
  assert.equal(panelReport.scrollTop, 388);
  assert.equal(panelCompat.scrollTop, 0);
  assert.equal(panelLogs.scrollTop, 0);
  assert.equal(panelReport.classList.contains("no-banner-offset-transition"), true);
  assert.equal(panelCompat.classList.contains("no-banner-offset-transition"), false);
  for (const [id, cb] of Array.from(rafQueue.entries())) {
    rafQueue.delete(id);
    cb(16);
  }
  assert.equal(panelReport.classList.contains("no-banner-offset-transition"), false);
});

test("i18n.ts provides reactive langSignal, t() interpolation, and complete 3-locale parity", () => {
  const ctx = createWebUiContext();
  const { BOOTVINE_I18N, langSignal, t } = ctx.__testExports;
  const { updateUiPrefs, setCompatReport } = ctx.__testExports.appStore;

  const phaseNewKeys = [
    "nd_btn_unignore_failure",
    "toast_failure_unignored",
    "btn_clear_log",
    "toast_log_cleared",
    "label_wait_dm",
    "sim_btn_wallpaper",
  ];
  const baseKeys = Object.keys(BOOTVINE_I18N["zh-CN"]).sort();
  assert.ok(baseKeys.length >= 300, `expected >= 300 i18n keys, got ${baseKeys.length}`);

  const extractPlaceholders = (text) =>
    Array.from(text.matchAll(/\{([a-zA-Z0-9_]+)\}/g), (m) => m[1]).sort();

  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    const tsKeys = Object.keys(BOOTVINE_I18N[locale]).sort();
    assert.deepEqual(tsKeys, baseKeys, `locale key set mismatch between zh-CN and ${locale}`);
    for (const k of phaseNewKeys) {
      assert.ok(tsKeys.includes(k), `missing new key ${k} in ${locale}`);
    }
    for (const k of baseKeys) {
      const val = BOOTVINE_I18N[locale][k];
      assert.equal(typeof val, "string", `non-string translation for ${locale}.${k}`);
      assert.ok(val.trim().length > 0, `empty translation for ${locale}.${k}`);
      if (locale !== "zh-CN") {
        assert.deepEqual(
          extractPlaceholders(val),
          extractPlaceholders(BOOTVINE_I18N["zh-CN"][k]),
          `placeholder mismatch for ${k} in ${locale}`
        );
      }
    }
  }

  assert.equal(langSignal.value, "en");
  assert.equal(t("ready_ratio", { ok: 3, total: 5 }), "3/5 ready");

  setCompatReport({ hardware_tier: "full", effective_tier: "full", meta: { detected_lang: "zh-Hant-TW" }, checks: [] });
  assert.equal(langSignal.value, "zh-TW");
  assert.equal(t("ready_ratio", { ok: 3, total: 5 }), "3/5 就緒");

  updateUiPrefs({ lang: "zh-CN" });
  assert.equal(langSignal.value, "zh-CN");
  assert.equal(t("ready_ratio", { ok: 3, total: 5 }), "3/5 就绪");
});

test("configStore.ts tracks Signals draft/saved state, dirty/TOML computeds, undo stack, resetSection, and [colors]", () => {
  const ctx = createWebUiContext();
  const configStore = ctx.__testExports.configStore;
  const {
    draftConfigSignal,
    preservedColorsTomlSignal,
    isDirtyComputed,
    changedFieldCountComputed,
    tomlPreviewComputed,
    hasPreservedColorsComputed,
    updateConfigField,
    undoConfig,
    resetSection,
    commitSavedBaseline,
  } = configStore;

  assert.equal(isDirtyComputed.value, false);
  assert.equal(changedFieldCountComputed.value, 0);
  assert.equal(hasPreservedColorsComputed.value, false);

  preservedColorsTomlSignal.value = '[colors]\nbg = "#111111"';
  assert.equal(hasPreservedColorsComputed.value, true);
  assert.match(tomlPreviewComputed.value, /\[colors\]\nbg = "#111111"/);

  updateConfigField("columns", 80, "cols");
  assert.equal(draftConfigSignal.value.columns, 80);
  assert.equal(isDirtyComputed.value, true);
  assert.equal(changedFieldCountComputed.value, 1);
  assert.match(tomlPreviewComputed.value, /columns = 80\b/);

  updateConfigField("fps", 90, "fps");
  assert.equal(changedFieldCountComputed.value, 2);

  assert.equal(undoConfig(), true);
  assert.equal(draftConfigSignal.value.fps, 60);
  assert.equal(draftConfigSignal.value.columns, 80);
  assert.equal(isDirtyComputed.value, true);

  resetSection(["columns"], "reset:display");
  assert.equal(draftConfigSignal.value.columns, 68);
  assert.equal(isDirtyComputed.value, false);

  updateConfigField("theme", "nord", "theme");
  assert.equal(isDirtyComputed.value, true);
  commitSavedBaseline();
  assert.equal(isDirtyComputed.value, false);
  assert.match(tomlPreviewComputed.value, /theme = "nord"/);
  assert.match(tomlPreviewComputed.value, /\[colors\]\nbg = "#111111"/);
});

test("appStore.ts manages activeTab, uiPrefs localStorage persistence, overlayStack, and toastSignal", () => {
  const ctx = createWebUiContext();
  const { appStore, constants } = ctx.__testExports;
  const { PREFS_KEY } = constants;
  const {
    activeTabSignal,
    uiPrefsSignal,
    overlayStackSignal,
    toastSignal,
    setActiveTab,
    updateUiPrefs,
    pushOverlay,
    popOverlay,
    closeTopOverlay,
    hasOpenOverlay,
    showToast,
  } = appStore;

  assert.equal(activeTabSignal.value, "panel-report");
  setActiveTab("panel-display");
  assert.equal(activeTabSignal.value, "panel-display");

  updateUiPrefs({ colorMode: "dark", simScaleMode: "fill" });
  assert.equal(uiPrefsSignal.value.colorMode, "dark");
  const stored = JSON.parse(ctx.localStorage.getItem(PREFS_KEY));
  assert.equal(stored.colorMode, "dark");
  assert.equal(stored.simScaleMode, "fill");

  pushOverlay("modalA", () => {});
  pushOverlay("modalB", () => {});
  assert.equal(hasOpenOverlay(), true);
  assert.equal(overlayStackSignal.value.length, 2);
  assert.equal(closeTopOverlay()?.id, "modalB");
  assert.equal(popOverlay("modalA")?.id, "modalA");
  assert.equal(hasOpenOverlay(), false);

  showToast("hello bootvine");
  assert.equal(toastSignal.value.visible, true);
  assert.equal(toastSignal.value.message, "hello bootvine");
});

test("theme.ts generates MD3 dark/light schemes and Monet TUI palettes cleanly", () => {
  const ctx = createWebUiContext();
  const { generateMd3SchemeFromSeed, generateMonetTuiPalette } = ctx.__testExports.theme;

  const darkScheme = generateMd3SchemeFromSeed("#4f63ac", true);
  const lightScheme = generateMd3SchemeFromSeed("#4f63ac", false);
  assert.match(darkScheme["--md-sys-color-primary"], /^hsl\(/);
  assert.match(lightScheme["--md-sys-color-primary"], /^hsl\(/);
  assert.notEqual(darkScheme["--md-sys-color-surface"], lightScheme["--md-sys-color-surface"]);

  const monetPal = generateMonetTuiPalette("#7aa2f7");
  assert.equal(monetPal.seedHex, "#7aa2f7");
  assert.equal(monetPal.bg, "#000000");
  assert.match(monetPal.primary, /^#[0-9a-f]{6}$/);
});

test("tui-layout.ts tracks real native device resolution instead of legacy simDemoRes and matches auto multi-col threshold", () => {
  const ctx2d = {
    font: "",
    measureText: () => ({ width: 28.8 }),
  };

  // 1. Native device running at QHD+ (OnePlus 13 1440x3168) with polluted simDemoRes="1080x2376" in localStorage.
  const nativeCtx = createWebUiContext({
    initialLocalStorage: {
      bootvine_webui_prefs_v2: JSON.stringify({ simDemoRes: "1080x2376" }),
    },
  });
  const { resolveSelectedResolution, computeSurfaceGridLayout } = nativeCtx.__testExports.tuiSim;
  const qhdMeta = {
    display_resolution: "1440x3168",
    display_modes: ["1440x3168", "1080x2376"],
  };
  assert.equal(
    resolveSelectedResolution(qhdMeta, {
      isNativeBridge: true,
      simSessionRes: "",
      simDemoRes: "1080x2376",
    }),
    "1440x3168"
  );

  const layout90 = computeSurfaceGridLayout(ctx2d, 1440, 3168, {
    columns: 90,
    column_layout: "auto",
  });
  assert.equal(layout90.cols, 90);
  assert.equal(layout90.compactCols, true);

  const layout93 = computeSurfaceGridLayout(ctx2d, 1440, 3168, {
    columns: 93,
    column_layout: "auto",
  });
  assert.equal(layout93.cols, 90);
  assert.equal(layout93.compactCols, true);

  const layout94 = computeSurfaceGridLayout(ctx2d, 1440, 3168, {
    columns: 94,
    column_layout: "auto",
  });
  assert.equal(layout94.cols, 97);
  assert.equal(layout94.compactCols, false);

  // 2. Native device running at FHD+ override (1080x2376) with 1440x3168 native tag.
  const fhdMeta = {
    display_resolution: "1080x2376 (原生 1440x3168)",
    display_modes: ["1080x2376", "1440x3168"],
  };
  assert.equal(
    resolveSelectedResolution(fhdMeta, {
      isNativeBridge: true,
      simSessionRes: "",
      simDemoRes: "1440x3168",
    }),
    "1080x2376"
  );
  assert.equal(
    resolveSelectedResolution(fhdMeta, {
      isNativeBridge: true,
      simSessionRes: "1440x3168",
      simDemoRes: "1080x2376",
    }),
    "1440x3168"
  );
  const fhdLayout90 = computeSurfaceGridLayout(ctx2d, 1080, 2376, {
    columns: 90,
    column_layout: "auto",
  });
  assert.equal(fhdLayout90.cols, 92);
  assert.equal(fhdLayout90.compactCols, false);

  // 3. Browser demo mode (isNativeBridge = false) honors persisted simDemoRes.
  const demoCtx = createWebUiContext({
    initialLocalStorage: {
      bootvine_webui_prefs_v2: JSON.stringify({ simDemoRes: "2560x1600" }),
    },
  });
  assert.equal(
    demoCtx.__testExports.tuiSim.resolveSelectedResolution(
      {
        display_resolution: "1080x2376 (1440x3168)",
        display_modes: ["1080x2376", "1440x3168", "2560x1600"],
      },
      {
        isNativeBridge: false,
        simDemoRes: demoCtx.__testExports.appStore.uiPrefsSignal.peek().simDemoRes,
      }
    ),
    "2560x1600"
  );
});

test("tui-layout.ts & tui-scene.ts formatUnitKindTag and computeTreeColumnLayout match Rust leaf icons and stage heading rules", () => {
  const ctx = createWebUiContext();
  const { formatUnitKindTag, computeTreeColumnLayout, resolveSceneGlyphs, inferUnitKind, truncateChars } =
    ctx.__testExports.tuiSim;

  assert.equal(formatUnitKindTag("service", true), "\uf013 Service");
  assert.equal(formatUnitKindTag("service", false), "Service");
  assert.equal(formatUnitKindTag("target", true), "\uf140 Target");
  assert.equal(formatUnitKindTag("target", false), "Target");
  assert.equal(formatUnitKindTag("target", true, "reached_stage"), "");
  assert.equal(formatUnitKindTag("target", true, "current_stage"), "");
  assert.equal(formatUnitKindTag("target", true, "upcoming_stage"), "");
  assert.equal(formatUnitKindTag("scope", true), "\uf1b2 Scope");
  assert.equal(formatUnitKindTag("scope", false), "Scope");
  assert.equal(formatUnitKindTag("slice", true), "\uf0e8 Slice");
  assert.equal(formatUnitKindTag("module", true), "\uf0e8 Slice");
  assert.equal(formatUnitKindTag("socket", true), "\uf1e6 Socket");
  assert.equal(formatUnitKindTag("mount", true), "\uf07b Mount");
  assert.equal(formatUnitKindTag("automount", true), "\uf07c Automount");
  assert.equal(formatUnitKindTag("device", true), "\uf0a0 Device");
  assert.equal(formatUnitKindTag("timer", true), "\uf017 Timer");
  assert.equal(formatUnitKindTag("path", true), "\uf15b Path");
  assert.equal(inferUnitKind("data.swap", false), "swap");
  assert.equal(formatUnitKindTag("swap", true), "\u{f04e1} Swap");
  assert.equal(truncateChars(formatUnitKindTag("swap", true), 6), "\u{f04e1} Swap");
  assert.equal(truncateChars(formatUnitKindTag("swap", true), 2), "\u{f04e1}…");
  assert.equal(formatUnitKindTag("other", true), "");

  const kmsconGlyphs = resolveSceneGlyphs({ style: "kmscon", nerd_icons: "auto" });
  const consoleGlyphs = resolveSceneGlyphs({ style: "console", nerd_icons: "auto" });
  const noNerdGlyphs = resolveSceneGlyphs({ style: "kmscon", nerd_icons: "never" });

  assert.equal(kmsconGlyphs.nerd, true);
  assert.equal(consoleGlyphs.nerd, false);
  assert.equal(noNerdGlyphs.nerd, false);

  const leafRows = {
    nerd: kmsconGlyphs.nerd,
    treeRows: [{ role: "done_unit", kind: "service", desc: "Android daemon" }],
  };
  const kmsconCols = computeTreeColumnLayout(92, false, leafRows);
  assert.equal(kmsconCols.kindColWidth, 11);
  assert.equal(kmsconCols.showsAnnotations, true);

  const consoleCols = computeTreeColumnLayout(92, false, {
    ...leafRows,
    nerd: consoleGlyphs.nerd,
  });
  assert.equal(consoleCols.kindColWidth, 9);
  assert.equal(consoleCols.showsAnnotations, true);

  const stageOnlyCols = computeTreeColumnLayout(92, false, {
    nerd: true,
    treeRows: [{ role: "current_stage", kind: "target", desc: "" }],
  });
  assert.equal(stageOnlyCols.showsAnnotations, false);
});

test("screen glyph tiers match bootvine v0.5.0 and the Android console preset", () => {
  const { tuiSim, theme } = createWebUiContext().__testExports;
  const { resolveSceneGlyphs, formatTreeMarker } = tuiSim;
  const palette = theme.THEME_PALETTES["tokyo-night"];
  const marker = (g, role, kind) => formatTreeMarker(g, role, palette, kind).text;
  const rich = resolveSceneGlyphs({ style: "kmscon", nerd_icons: "auto" });
  const unicode = resolveSceneGlyphs({ style: "kmscon", nerd_icons: "never" });
  const consoleStyle = resolveSceneGlyphs({ style: "console", nerd_icons: "always" });
  const marks = (g) => [
    g.done, g.failed, g.runningMark, g.stageCur, g.stageUp, g.stageDoneMark,
    g.sep, g.lastBranch, g.ruleCorner, g.sumMark, g.ellipsis,
  ];
  assert.deepEqual(marks(rich), [
    "\uf00c", "\uf00d", "\uf04b", "\uf111", "\uf10c", "\uf00c",
    " \ue0b1 ", "╰─ ", "╭─", "∑ ", "…",
  ]);
  assert.deepEqual(marks(unicode), [
    "√", "×", "→", "●", "○", "√", " │ ", "╰─ ", "╭─", "∑ ", "…",
  ]);
  assert.deepEqual(marks(consoleStyle), [
    "√", "×", "►", "◆", "○", "■", " │ ", "└─ ", "─", "", "…",
  ]);
  assert.equal(marker(rich, "waiting_unit"), "\uf04c ");
  assert.equal(marker(rich, "done_unit"), "\uf00c ");
  assert.equal(marker(rich, "failed_unit"), "\uf00d ");
  assert.equal(marker(rich, "running_unit", "target"), "");
  assert.equal(marker(rich, "current_stage", "target"), "\uf111 ");
  assert.equal(marker(rich, "upcoming_stage", "target"), "\uf10c ");
  assert.equal(marker(rich, "reached_stage", "target"), "\uf00c ");
  for (const glyphs of [unicode, consoleStyle]) {
    assert.equal(marker(glyphs, "waiting_unit"), "[ ] ");
    assert.equal(marker(glyphs, "running_unit"), "[|] ");
    assert.equal(marker(glyphs, "done_unit"), "[√] ");
    assert.equal(marker(glyphs, "failed_unit"), "[×] ");
  }
  for (const [cfg, frames] of [
    [{ nerd_icons: "always" }, "\uee06\uee07\uee08\uee09\uee0a\uee0b"],
    [{ nerd_icons: "never" }, "|/-\\"],
    [{ style: "console" }, "|/-\\"],
  ]) {
    for (let i = 0; i <= frames.length; i += 1) {
      assert.equal(resolveSceneGlyphs(cfg, i * 100).spinner, frames[i % frames.length]);
      assert.equal(resolveSceneGlyphs(cfg, i * 100 + 99).spinner, frames[i % frames.length]);
    }
  }
});

test("Canvas keeps origin icons, stage counts and failure totals readable with or without a Nerd Font", () => {
  const { tuiSim, theme, constants } = createWebUiContext().__testExports;
  const pal = theme.THEME_PALETTES["tokyo-night"];
  const layout = { originX: 0, originY: 0, cols: 68, cellW: 10, cellH: 20, textSize: 16 };
  const lines = [];
  const ctx = {
    measureText: (text) => ({ width: Array.from(text).length * layout.cellW }),
    fillText: (text) => lines.push(text),
    fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {},
    save() {}, restore() {}, arc() {},
  };
  const draw = (scene) => {
    lines.length = 0;
    tuiSim.drawPowerlineHeader(ctx, layout, pal, scene, "mono");
    tuiSim.drawStagesSummary(ctx, layout, pal, scene, 1, "mono");
    tuiSim.renderFooter(ctx, layout, pal, scene, 10, "mono");
    return lines.join("");
  };
  const cfg = { ...constants.DEFAULT_CONFIG, custom_host: "Device", custom_system: "Android" };
  const rich = tuiSim.buildSimulatedScene(cfg, {}, "full", true);
  rich.stage1.failedCount = 1;
  const richText = draw(rich);
  assert.match(richText, /\uf108 Device .*?\uf17c Android .*?\uf31a Linux/);
  assert.ok(richText.includes("\uf00c done in 9.4s \ue0b1 28 units \ue0b1 \uf00d 1 failed"));
  assert.ok(richText.endsWith("∑ \uf04b 2 running \ue0b1 \uf00c 38 done \ue0b1 \uf04c 4 waiting \ue0b1 \uf00d 2 failed"));

  assert.equal(rich.stage1.label, "Initrd");
  layout.cols = 48;
  assert.ok(draw(rich).includes("\uf00c 9.4s \ue0b1 28 units \ue0b1 \uf00d 1 failed"));
  layout.cols = 68;

  const noFont = tuiSim.buildSimulatedScene(cfg, {}, "full", false);
  draw(noFont);
  const tag = tuiSim.formatUnitKindTag("service", noFont.nerd);
  tuiSim.drawUnitKindCell(ctx, tag, 0, 0, 10, 16, pal.fg, noFont.nerdFontLoaded);
  assert.equal(lines.at(-1), "Service");
  assert.doesNotMatch(lines.join(""), /[\ue000-\uf8ff]/u);
  const plain = tuiSim.buildSimulatedScene({ ...cfg, nerd_icons: "never" });
  assert.ok(draw(plain).endsWith("∑ → 2 running │ √ 38 done │ 4 waiting │ × 2 failed"));
  const classic = tuiSim.buildSimulatedScene({ ...cfg, style: "console" });
  assert.ok(draw(classic).endsWith("√ 38 done  2 running  4 waiting  × 2 failed"));
  const hiddenFailures = tuiSim.buildSimulatedScene({ ...cfg, show_failures: false });
  assert.equal(hiddenFailures.failures.length, 0);
  assert.equal(hiddenFailures.footerCounts.failed, 2);

  layout.cols = 44;
  for (const scene of [rich, noFont, plain, classic]) {
    scene.footerCounts = { running: 123, waiting: 234, done: 3456, failed: 78 };
    assert.ok(draw(scene).endsWith(scene.failed + " 78 failed"));
  }
});

test("tui-layout.ts classifyJournalLine and single-line failure panel parity", () => {
  const ctx = createWebUiContext();
  const {
    classifyJournalLine,
    selectFailureTelling,
    computeFailurePanelHeight,
    computeFailureColumnWidths,
    buildFailureLines,
    computeHeightsShare,
  } = ctx.__testExports.tuiSim;

  assert.deepEqual(
    { ...classifyJournalLine("ERROR! Failed to get system power limits") },
    { severity: "error", text: "Failed to get system power limits" }
  );
  assert.deepEqual(
    { ...classifyJournalLine("[WARN] disk almost full") },
    { severity: "warning", text: "disk almost full" }
  );
  assert.deepEqual(
    { ...classifyJournalLine("<CRIT> watchdog tripped") },
    { severity: "error", text: "watchdog tripped" }
  );
  assert.deepEqual(
    { ...classifyJournalLine("error: missing key") },
    { severity: "error", text: "missing key" }
  );
  assert.deepEqual(
    { ...classifyJournalLine("WARN retrying in 5s") },
    { severity: "warning", text: "retrying in 5s" }
  );
  assert.deepEqual(
    { ...classifyJournalLine("error reading /data/foo") },
    { severity: "other", text: "error reading /data/foo" }
  );
  assert.deepEqual(
    { ...classifyJournalLine("Errors were found") },
    { severity: "other", text: "Errors were found" }
  );
  assert.deepEqual(
    { ...classifyJournalLine("WARNINGS: none") },
    { severity: "other", text: "WARNINGS: none" }
  );
  assert.deepEqual(
    { ...classifyJournalLine("WARN: lost uplink", "error") },
    { severity: "error", text: "lost uplink" }
  );

  assert.equal(computeFailurePanelHeight([]), 0);
  assert.equal(
    computeFailurePanelHeight([
      { name: "a", reason: "status 1", logs: ["l1", "l2", "l3"] },
      { name: "b", reason: "status 2", logs: [] },
    ]),
    3
  );

  const pal = { err: "#f7768e", warn: "#ff9e64", soft: "#a9b1d6", muted: "#565f89" };
  const scene = { failed: "×", ellipsis: "…" };

  const failures = [
    {
      name: "nvidia-powerd",
      reason: "exited with status 1",
      logs: [
        "ERROR! Failed to get system power limits",
        "[WARN] retrying later",
        "shutting down",
      ],
    },
    {
      name: "cache",
      reason: "status 2",
      logs: ["[WARN] port in use", "exiting"],
    },
    {
      name: "tailscaled",
      reason: "timed out",
      logs: [],
    },
    {
      name: "unreadable",
      reason: "status 3",
      journalUnreadable: true,
      logs: [],
    },
  ];

  assert.equal(selectFailureTelling(failures[0]).text, "Failed to get system power limits");
  assert.equal(selectFailureTelling(failures[1]).text, "port in use");
  assert.equal(selectFailureTelling(failures[2]).text, "timed out");
  assert.equal(selectFailureTelling(failures[2]).reason, "");
  assert.equal(selectFailureTelling(failures[3]).text, "the journal of this unit could not be read");

  const wideLines = buildFailureLines(failures, 4, 110, scene, pal);
  assert.equal(wideLines.length, 4);
  assert.equal(wideLines[0].tellingText, "Failed to get system power limits");
  assert.equal(wideLines[0].tellingColor, pal.err);
  assert.equal(wideLines[0].reasonText, "exited with status 1");
  assert.equal(wideLines[1].tellingText, "port in use");
  assert.equal(wideLines[1].tellingColor, pal.warn);
  assert.equal(wideLines[2].tellingText, "timed out");
  assert.equal(wideLines[2].tellingColor, pal.soft);
  assert.equal(wideLines[2].reasonText, "");

  // Narrow width hides suffix reason first while keeping >= 16 columns for telling line.
  const tightWidths = computeFailureColumnWidths(
    [{ label: "nvidia-powerd", telling: selectFailureTelling(failures[0]) }],
    52,
    1
  );
  assert.equal(tightWidths.reason, 0);
  assert.equal(tightWidths.telling, 36);

  const narrowLines = buildFailureLines([failures[0]], 1, 30, scene, pal);
  assert.equal(narrowLines[0].reasonText, "");
  assert.equal(narrowLines[0].tellingText, "Failed to get…");

  // Overflow count accuracy & pin_timeline coordination.
  const overflowLines = buildFailureLines(failures, 3, 80, scene, pal);
  assert.equal(overflowLines.length, 3);
  assert.equal(overflowLines[0].kind, "failure");
  assert.equal(overflowLines[1].kind, "failure");
  assert.deepEqual({ ...overflowLines[2] }, { kind: "overflow", text: "… 2 more failed" });

  const oneRowOverflow = buildFailureLines(failures, 1, 80, scene, pal);
  assert.deepEqual(
    oneRowOverflow.map((l) => ({ ...l })),
    [{ kind: "overflow", text: "… 4 more failed" }]
  );

  const shared = computeHeightsShare(20, 30, computeFailurePanelHeight(failures), 6, true);
  assert.deepEqual({ ...shared }, { tree: 10, failures: 4, timeline: 6 });
});

test("navigation previews only on its axis, commits once on release and preserves native clicks", () => {
  for (const rail of [false, true]) {
    const ctx = createWebUiContext();
    const listeners = new Map();
    ctx.addEventListener = (name, fn) => listeners.set(name, fn);
    ctx.removeEventListener = (name) => listeners.delete(name);
    ctx.Element = class {
      dataset = {};
      constructor(i) { this.i = i; }
      closest() { return this; }
      setPointerCapture(id) { assert.equal(id, 7); }
      getBoundingClientRect() {
        return rail ? { top: this.i * 60, left: 0 } : { top: 0, left: this.i * 60 };
      }
      focus() {}
    };
    const buttons = Array.from({ length: 5 }, (_, i) => new ctx.Element(i));
    const style = new Map();
    const nav = {
      dataset: {},
      style: { setProperty: (k, v) => style.set(k, v), removeProperty: (k) => style.delete(k) },
      addEventListener: ctx.addEventListener,
      removeEventListener: ctx.removeEventListener,
      querySelectorAll: () => buttons,
      toggleAttribute(name, force) { this[name] = force; },
      hasAttribute(name) { return this[name]; },
    };
    const selected = [];
    const dispose = ctx.__testExports.bindNavDrag(nav, i => selected.push(i));
    const send = (type, along = 0, cross = 0, pointerId = 7) => listeners.get(type)({
      button: 0, isPrimary: true, pointerId, target: buttons[1],
      clientX: rail ? cross : along, clientY: rail ? along : cross,
    });
    const clickBlocked = (detail) => {
      let blocked = false;
      listeners.get("click")({ detail, preventDefault() {}, stopPropagation() { blocked = true; } });
      return blocked;
    };
    send("pointerdown");
    send("pointerup", 4);
    assert.equal(clickBlocked(1), false);
    send("pointerdown");
    let suppressedFling = false;
    const touchMove = () => listeners.get("touchmove")({
      touches: [{}], cancelable: true, preventDefault() { suppressedFling = true; },
    });
    touchMove();
    assert.equal(suppressedFling, false);
    send("pointermove", 105);
    touchMove();
    assert.equal(suppressedFling, true);
    assert.equal(style.get("--nav-position"), "2.75");
    assert.equal(buttons[3].dataset.preview, "");
    send("pointerup", 105, 0, 8);
    assert.deepEqual(selected, []);
    send("pointerup", 105);
    assert.deepEqual(selected, [3]);
    assert.equal(clickBlocked(1), true);
    assert.equal(clickBlocked(0), false);
    for (const cancel of ["pointercancel", "lostpointercapture", "blur", "resize"]) {
      send("pointerdown");
      send("pointermove", -400);
      assert.equal(style.get("--nav-position"), "0");
      send(cancel);
      send("pointerup", -400);
      assert.equal(style.size, 0);
      assert.equal(buttons[0].dataset.preview, undefined);
    }
    send("pointerdown");
    send("pointermove", 5, 40);
    send("pointerup", 90);
    assert.equal(clickBlocked(1), true);
    nav.scrollHeight = 400;
    nav.clientHeight = 280;
    send("resize");
    send("pointerdown");
    send("pointerup", 180);
    assert.deepEqual(selected, [3]);
    assert.equal(clickBlocked(1), false);
    dispose();
    assert.equal(listeners.size, 0);
  }
});

test("reset messages only offer Undo for a new actionable reset", () => {
  const { configStore, constants } = createWebUiContext().__testExports;
  const { updateConfigField, resetSection, undoConfig, isDirtyComputed } = configStore;
  updateConfigField("fps", 30);
  assert.equal(resetSection(constants.DISPLAY_SECTION_FIELDS), "toast_already_default");
  updateConfigField("columns", 100);
  assert.equal(resetSection(constants.DISPLAY_SECTION_FIELDS), "toast_reset_section_undo");
  assert.equal(undoConfig(), true);
  assert.equal(configStore.draftConfigSignal.value.columns, 100);
  assert.equal(resetSection(), "toast_reset_clean");
  assert.equal(isDirtyComputed.value, false);
  assert.equal(undoConfig(), false);
});

test("selection controls track the initiating pointer without starting an action ripple", () => {
  const ctx = createWebUiContext();
  const listeners = new Map();
  ctx.addEventListener = ctx.document.addEventListener = (type, fn) => listeners.set(type, fn);
  ctx.removeEventListener = ctx.document.removeEventListener = (type) => listeners.delete(type);
  let rippleMeasurements = 0;
  ctx.Element = class {
    dataset = {};
    constructor(...classes) { this.classes = classes; }
    matches(selector) { return selector.split(", ").some((s) => this.classes.includes(s)); }
    closest(selector) { return this.matches(selector) ? this : null; }
    animate() {}
    getBoundingClientRect() {
      rippleMeasurements += 1;
      return { width: 0, height: 0 };
    }
  };
  const controls = [
    new ctx.Element(".md-nav-item"),
    new ctx.Element(".md-filter-chip"),
    new ctx.Element(".seg-btn"),
    new ctx.Element(".tui-scene-btn", ".tui-sim-btn"),
  ];
  const press = (button) => listeners.get("pointerdown")({
    target: button, button: 0, isPrimary: true, pointerId: 7,
  });
  const unbind = ctx.__testExports.overlayHistory.bindPressFeedback();
  for (const style of ["md3", "miuix"]) {
    ctx.document.documentElement = { getAttribute: () => style };
    for (const button of controls) {
      for (const end of ["pointerup", "pointercancel", "blur"]) {
        press(button);
        listeners.get("pointerup")({ pointerId: 8 });
        assert.equal(button.dataset.pressed, "");
        listeners.get(end)({ pointerId: 7 });
        assert.equal(button.dataset.pressed, undefined);
      }
    }
  }
  assert.equal(rippleMeasurements, 0);
  ctx.document.documentElement = { getAttribute: () => "md3" };
  press(new ctx.Element(".tui-sim-btn"));
  assert.equal(rippleMeasurements, 1);
  press(controls[0]);
  press(controls[1]);
  assert.equal(controls[0].dataset.pressed, undefined);
  assert.equal(controls[1].dataset.pressed, "");
  unbind();
  assert.equal(controls[1].dataset.pressed, undefined);
  assert.equal(listeners.size, 0);
});

test("overlay-history.ts manages spring curves, LIFO overlay stack, dismiss vs pop, and back-button dirty guard", async () => {
  const ctx = createWebUiContext();
  const winListeners = new Map();
  let historyPushes = 0;
  let historyGoes = 0;
  ctx.addEventListener = (type, fn) => {
    if (!winListeners.has(type)) winListeners.set(type, new Set());
    winListeners.get(type).add(fn);
  };
  ctx.removeEventListener = (type, fn) => {
    winListeners.get(type)?.delete(fn);
  };
  ctx.history = {
    pushState: () => {
      historyPushes += 1;
    },
    go: (steps) => {
      historyGoes += steps;
      queueMicrotask(() => {
        for (const fn of winListeners.get("popstate") || []) fn({});
      });
    },
  };

  const { overlayHistory } = ctx.__testExports;
  const { updateConfigField } = ctx.__testExports.configStore;
  const { toastSignal } = ctx.__testExports.appStore;

  overlayHistory.resetOverlayHistoryForTests();
  const unbind = overlayHistory.bindOverlayHistoryListeners();

  const spring = overlayHistory.buildSpringLinear(290, 1.0, 0.38, 12);
  assert.match(spring, /^linear\(0,/);
  assert.match(spring, /, 1\)$/);

  const closedLog = [];
  overlayHistory.pushOverlay("nodeDetailModal", (opts) => {
    closedLog.push(["nodeDetailModal", Boolean(opts?.fromOverlayStack)]);
  });
  overlayHistory.pushOverlay("md3-select:lang", (opts) => {
    closedLog.push(["md3-select:lang", Boolean(opts?.fromOverlayStack)]);
  });
  assert.equal(overlayHistory.hasOpenOverlay(), true);

  await Promise.resolve();
  assert.equal(historyPushes, 2);

  // Back button closes top overlay first
  for (const fn of winListeners.get("popstate") || []) fn({});
  assert.deepEqual(closedLog, [["md3-select:lang", true]]);

  // Direct dismiss removes overlay without invoking close callback again
  assert.equal(overlayHistory.dismissOverlay("nodeDetailModal", false), true);
  assert.equal(overlayHistory.hasOpenOverlay(), false);
  assert.equal(closedLog.length, 1);

  await Promise.resolve();
  assert.equal(historyGoes, -1);

  // Dirty guard intercepts one Back press with warning toast
  updateConfigField("columns", 72, "cols");
  overlayHistory.syncDirtyHistoryGuard(true);
  await Promise.resolve();
  for (const fn of winListeners.get("popstate") || []) fn({});
  assert.equal(overlayHistory.dirtyGuardActiveSignal.value, false);
  assert.equal(toastSignal.value.visible, true);

  unbind();
});

test("keyboard avoidance keeps the portrait baseline when adjustResize changes the aspect ratio", () => {
  const ctx = createWebUiContext();
  const listeners = new Map();
  const flags = new Map();
  ctx.addEventListener = ctx.document.addEventListener = (name, fn) => listeners.set(name, fn);
  ctx.removeEventListener = ctx.document.removeEventListener = (name) => listeners.delete(name);
  ctx.document.body = { classList: { toggle: (name, state) => flags.set(name, state) } };
  ctx.document.contains = () => true;
  ctx.innerWidth = 390;
  ctx.innerHeight = 740;
  ctx.screen = { width: 390, height: 780, orientation: { type: "portrait-primary" } };
  let scrolls = 0;
  ctx.HTMLInputElement = class {
    type = "text";
    scrollIntoView() { scrolls++; }
  };
  const unbind = ctx.__testExports.overlayHistory.bindKeyboardAvoidance();
  listeners.get("focusin")({ target: new ctx.HTMLInputElement() });
  ctx.innerHeight = 330;
  listeners.get("resize")();
  assert.equal(flags.get("is-keyboard-open"), true);
  assert.equal(flags.get("is-keyboard-cramped"), true);
  ctx.innerHeight = 380;
  listeners.get("resize")();
  assert.equal(flags.get("is-keyboard-open"), true);
  assert.equal(flags.get("is-keyboard-cramped"), false);
  assert.equal(scrolls, 1);
  ctx.screen.orientation.type = "landscape-primary";
  ctx.innerWidth = 740;
  ctx.innerHeight = 390;
  listeners.get("resize")();
  assert.equal(flags.get("is-keyboard-open"), false);
  unbind();
  assert.equal(listeners.size, 0);
});

test("Back and Escape stop the native preview without consuming the draft guard", async () => {
  const ctx = createWebUiContext();
  const { overlayHistory, appStore } = ctx.__testExports;
  const listeners = new Map();
  ctx.addEventListener = ctx.document.addEventListener = (name, fn) => listeners.set(name, fn);
  ctx.removeEventListener = ctx.document.removeEventListener = (name) => listeners.delete(name);
  let depth = 0;
  ctx.history = {
    pushState: () => { depth++; },
    go: (steps) => { depth += steps; listeners.get("popstate")(); },
  };
  let stops = 0;
  const unbind = overlayHistory.bindOverlayHistoryListeners(() => { stops++; });
  overlayHistory.syncDirtyHistoryGuard(true);
  appStore.previewRunningSignal.value = true;
  await Promise.resolve();
  assert.equal(depth, 2);
  ctx.history.go(-1);
  await Promise.resolve();
  assert.equal(stops, 1);
  assert.equal(depth, 2, "retain the preview slot while stopping");
  listeners.get("keydown")({ key: "Escape", preventDefault() {} });
  assert.equal(stops, 2);
  appStore.previewRunningSignal.value = false;
  await Promise.resolve();
  assert.equal(depth, 1);
  assert.equal(overlayHistory.dirtyGuardActiveSignal.value, true);
  ctx.history.go(-1);
  assert.equal(overlayHistory.dirtyGuardActiveSignal.value, false);
  unbind();
});

test("cancelling while the preview draft is being written cleans up without starting or stopping a process", async () => {
  const ctx = createWebUiContext();
  const { appStore, configStore, livePreview } = ctx.__testExports;
  appStore.isNativeBridgeSignal.value = true;
  configStore.updateConfigField("columns", 72);
  const commands = [];
  ctx.ksu = { exec(cmd) { commands.push(cmd); return ""; } };
  const running = livePreview.triggerLivePreview();
  livePreview.abortLivePreview();
  await running;
  assert.equal(commands.length, 2);
  assert.match(commands[0], /base64 -d/);
  assert.match(commands[1], /^rm -f "\/dev\/bootvine-preview-\d+\.toml"/);
  assert.equal(appStore.previewRunningSignal.value, false);
  assert.equal(configStore.isDirtyComputed.value, true);
});

test("preview stop waits for a live PID and requires a verifiable launcher", async () => {
  for (const launcher of ["4123", "", "1", "4123; exit 1"]) {
    const ctx = createWebUiContext();
    const { appStore, livePreview } = ctx.__testExports;
    appStore.isNativeBridgeSignal.value = true;
    ctx.setTimeout = (fn, ms) => setTimeout(fn, ms === 400 ? 0 : ms);
    const polls = [];
    const canStop = [];
    ctx.ksu = { exec(cmd) {
      if (cmd.includes("nohup ")) return launcher;
      if (!cmd.startsWith("alive=0;")) return "";
      polls.push(cmd);
      canStop.push(livePreview.previewCanStopSignal.peek());
      return ["LOCK", "ALIVE", "GONE"][polls.length - 1];
    } };
    const running = livePreview.triggerLivePreview();
    livePreview.abortLivePreview();
    await running;
    assert.equal(polls.length, 3);
    assert.equal(livePreview.previewCanStopSignal.peek(), true);
    assert.equal(canStop[0], launcher === "4123");
    if (launcher === "4123") {
      assert.match(polls[1], /\[ "\$pid" = "4123" \] \|\| grep -Eq '\^PPid:/);
      assert.match(polls[1], /kill -TERM "\$pid"/);
    } else {
      assert.doesNotMatch(polls[1], /kill -TERM|4123; exit 1/);
    }
    assert.doesNotMatch(polls[2], /kill -TERM/);
  }
});

test("Md3Select splitOptionLabel and chip-utils normalize/deduplicate service tokens", () => {
  const ctx = createWebUiContext();
  const { splitOptionLabel, chipUtils } = ctx.__testExports;

  assert.deepEqual(
    { ...splitOptionLabel("Auto Adaptive (Recommended)") },
    { main: "Auto Adaptive", sub: "Recommended" }
  );
  assert.deepEqual(
    { ...splitOptionLabel("跟随真机（手机默认竖屏 / 平板默认横屏）") },
    { main: "跟随真机", sub: "手机默认竖屏 / 平板默认横屏" }
  );
  assert.deepEqual(
    { ...splitOptionLabel("English") },
    { main: "English", sub: "" }
  );

  assert.equal(chipUtils.normalizeExtraDaemonToken(" vendor.composer.service "), "vendor.composer");
  assert.equal(chipUtils.normalizeIgnoredFailureToken(" s2-fail-wifisar.service "), "wifisar");
  assert.equal(chipUtils.normalizeIgnoredFailureToken("fail-zygote64.service"), "zygote64");

  const parsed = chipUtils.tokenizeAndNormalizeChips(
    "fail-foo.service， s2-fail-bar.service; foo\nbaz",
    chipUtils.normalizeIgnoredFailureToken
  );
  assert.deepEqual([...parsed], ["foo", "bar", "baz"]);

  const merged = chipUtils.mergeUniqueChips(["foo", "bar"], ["bar", "qux"]);
  assert.deepEqual([...merged], ["foo", "bar", "qux"]);
});

test("boot-report-service.ts formats deltas, sorts/filters nodes, and toggles ignored failures cleanly", () => {
  const ctx = createWebUiContext();
  const { bootReportSvc } = ctx.__testExports;
  const { draftConfigSignal } = ctx.__testExports.configStore;
  ctx.__testExports.appStore.updateUiPrefs({ lang: "en" });

  assert.equal(bootReportSvc.formatMsDuration(850), "850ms");
  assert.equal(bootReportSvc.formatMsDuration(12450), "12.45s");
  assert.deepEqual({ ...bootReportSvc.computeDeltaBadge(4000, 5200) }, { text: "-1.20s ↓", variant: "is-faster" });
  assert.deepEqual({ ...bootReportSvc.computeDeltaBadge(5500, 5000) }, { text: "+500ms ↑", variant: "is-slower" });
  assert.deepEqual({ ...bootReportSvc.computeDeltaBadge(5010, 5000) }, { text: "±0ms", variant: "is-same" });

  const sampleNodes = [
    {
      unit: "init.zygote",
      label: "zygote",
      stage: "stage1",
      parent: "init",
      is_root_module: false,
      failed: false,
      started_ms: 100,
      finished_ms: 900,
      duration_ms: 800,
      source: "kmsg",
      confidence: "exact",
      failure_reason: null,
      evidence: "kmsg line",
    },
    {
      unit: "s2-fail-vendor.wifi.service",
      label: "vendor.wifi",
      stage: "stage2",
      parent: "system_server",
      is_root_module: false,
      failed: true,
      started_ms: 1500,
      finished_ms: 4500,
      duration_ms: 3000,
      source: "logcat",
      confidence: "inferred",
      failure_reason: "exit 1",
      evidence: "logcat err",
    },
    {
      unit: "mod_alpha",
      label: "Alpha Module",
      stage: "stage1",
      parent: "ksud",
      is_root_module: true,
      failed: false,
      started_ms: 300,
      finished_ms: 700,
      duration_ms: 400,
      source: "ksud-kmsg",
      confidence: "shared-window",
      failure_reason: null,
      evidence: "shared",
    },
  ];

  const byDur = bootReportSvc.filterAndSortBootNodes(sampleNodes, "all", "duration", "");
  assert.deepEqual(
    byDur.map((n) => n.unit),
    ["s2-fail-vendor.wifi.service", "init.zygote", "mod_alpha"]
  );
  const modsOnly = bootReportSvc.filterAndSortBootNodes(sampleNodes, "module", "order", "");
  assert.deepEqual(
    modsOnly.map((n) => n.unit),
    ["mod_alpha"]
  );
  const failedSearch = bootReportSvc.filterAndSortBootNodes(sampleNodes, "failed", "order", "wifi");
  assert.equal(failedSearch.length, 1);

  assert.equal(bootReportSvc.toggleIgnoredFailureForNode(sampleNodes[1]), true);
  assert.ok(draftConfigSignal.value.ignored_failures.includes("vendor.wifi"));
  assert.equal(bootReportSvc.isNodeFailureIgnored(sampleNodes[1], draftConfigSignal.value.ignored_failures), true);

  // Clicking again removes it from ignored_failures
  assert.equal(bootReportSvc.toggleIgnoredFailureForNode(sampleNodes[1]), false);
  assert.equal(draftConfigSignal.value.ignored_failures.includes("vendor.wifi"), false);
});

test("compat-helpers.ts and logs-service.ts handle tier downgrades, log severity lines, and export path sanitization", () => {
  const ctx = createWebUiContext();
  const { compatHelpers, logsSvc } = ctx.__testExports;
  ctx.__testExports.appStore.updateUiPrefs({ lang: "en" });

  assert.equal(
    compatHelpers.computeEffectiveTierForConfig("full", {
      edition_mode: "auto",
      enable_kmsg: true,
      enable_logcat: true,
      enable_vendor_probe: true,
    }),
    "full"
  );
  assert.equal(
    compatHelpers.computeEffectiveTierForConfig("full", {
      edition_mode: "auto",
      enable_kmsg: true,
      enable_logcat: true,
      enable_vendor_probe: false,
    }),
    "advanced"
  );
  assert.equal(
    compatHelpers.computeEffectiveTierForConfig("full", {
      edition_mode: "auto",
      enable_kmsg: false,
      enable_logcat: false,
      enable_vendor_probe: true,
    }),
    "basic"
  );
  assert.equal(
    compatHelpers.computeEffectiveTierForConfig("unsupported", { edition_mode: "full" }),
    "unsupported"
  );

  const sorted = compatHelpers.sortCategoryChecks(
    [
      { id: "a", category: "system", supported: true, required: true, detail: "ok" },
      { id: "b", category: "system", supported: false, required: false, detail: "opt" },
      { id: "c", category: "system", supported: false, required: true, detail: "req" },
    ],
    "system"
  );
  assert.deepEqual(
    sorted.items.map((x) => x.id),
    ["c", "b", "a"]
  );
  assert.equal(sorted.supportedCount, 1);
  assert.equal(sorted.allSupported, false);

  const parsedLogs = logsSvc.parseLogLines(
    [
      "[bootvine] Surface ready in 120ms",
      "[1.45s] warning: kmsg fallback",
      "! error: errno=2 missing binary",
    ].join("\n")
  );
  assert.equal(parsedLogs.length, 3);
  assert.equal(parsedLogs[0].level, "is-ok");
  assert.equal(parsedLogs[0].ts, "[bootvine]");
  assert.equal(parsedLogs[1].level, "is-warn");
  assert.equal(parsedLogs[2].level, "is-err");

  assert.equal(logsSvc.normalizeSaveDir("/storage/emulated/0/Documents/"), "/sdcard/Documents");
  assert.equal(logsSvc.normalizeSaveDir("/data/local/tmp"), "/sdcard/Download");
  assert.equal(logsSvc.normalizeSaveDir("/sdcard/../etc"), "/sdcard/Download");
  assert.equal(logsSvc.sanitizeExportFileName("..bad/name:1?.log", "fallback.log"), "bad_name_1_.log");
});

test("configStore continuous edits coalesce, undo stack caps at 50, rollbackCancelledDrag reverts cleanly, and runtime reset preserves [colors]", () => {
  const ctx = createWebUiContext();
  const { configStore, constants } = ctx.__testExports;
  const {
    draftConfigSignal,
    preservedColorsTomlSignal,
    undoStackSignal,
    isDirtyComputed,
    tomlPreviewComputed,
    updateConfigField,
    undoConfig,
    rollbackCancelledDrag,
    resetSection,
  } = configStore;

  const customColors = '[colors]\nbg = "#101218"\nfg = "#c0caf5"';
  preservedColorsTomlSignal.value = customColors;

  // Continuous drag edits sharing the same sessionKey coalesce into 1 undo entry.
  updateConfigField("columns", 72, "ctrl:cfgColumns", true);
  updateConfigField("columns", 76, "ctrl:cfgColumns", true);
  updateConfigField("columns", 80, "ctrl:cfgColumns", false);
  assert.equal(draftConfigSignal.value.columns, 80);
  assert.equal(undoStackSignal.value.length, 1);

  // Cancelling a second drag rolls back to 80 and pops its transient undo snapshot.
  updateConfigField("fps", 90, "ctrl:cfgFps", true);
  updateConfigField("fps", 110, "ctrl:cfgFps", true);
  assert.equal(undoStackSignal.value.length, 2);
  rollbackCancelledDrag({ ...draftConfigSignal.peek(), fps: 60 });
  assert.equal(draftConfigSignal.value.fps, 60);
  assert.equal(undoStackSignal.value.length, 1);

  // Undoing restores columns back to default 68 and clears dirty flag.
  assert.equal(undoConfig(), true);
  assert.equal(draftConfigSignal.value.columns, constants.DEFAULT_CONFIG.columns);
  assert.equal(isDirtyComputed.value, false);

  // Undo stack stays capped at 50 snapshots.
  for (let i = 0; i < 60; i += 1) {
    updateConfigField("columns", 44 + (i % 40) * 2, `step:${i}`, false);
  }
  assert.ok(undoStackSignal.value.length <= 50, `undo stack grew to ${undoStackSignal.value.length}`);

  // Resetting runtime section restores wait_dm_ms while keeping display fields & [colors] TOML.
  updateConfigField("columns", 86, "keep-cols", false);
  updateConfigField("wait_dm_ms", 9500, "change-dm", false);
  resetSection(constants.RUNTIME_SECTION_FIELDS, "reset:runtime");
  assert.equal(draftConfigSignal.value.wait_dm_ms, constants.DEFAULT_CONFIG.wait_dm_ms);
  assert.equal(draftConfigSignal.value.columns, 86);
  assert.ok(tomlPreviewComputed.value.endsWith(`${customColors}\n`));
});

test("tui-layout & tui-scene scale aspect-ratio columns, compute heights, curate mini rows, and filter snapshot scenes", () => {
  const ctx = createWebUiContext();
  const { tuiSim, constants } = ctx.__testExports;
  const {
    computeEffectiveColumns,
    computeHeightsShare,
    buildSimulatedScene,
    buildSnapshotScene,
    selectMiniTreeRows,
  } = tuiSim;

  // Portrait phones keep targetCols exact; wider tablets scale up smoothly and cap at 168.
  assert.equal(computeEffectiveColumns(1080, 2376, 68), 68);
  const tabletCols = computeEffectiveColumns(2560, 1600, 68);
  assert.ok(tabletCols > 68 && tabletCols <= 168);
  assert.equal(computeEffectiveColumns(3200, 1440, 128), 168);

  // Heights allocation under pinned vs unpinned timeline & tight space.
  assert.deepEqual({ ...computeHeightsShare(12, 10, 4, 6, false) }, { tree: 8, failures: 4, timeline: 0 });
  assert.deepEqual({ ...computeHeightsShare(12, 10, 4, 6, true) }, { tree: 4, failures: 4, timeline: 4 });
  assert.deepEqual({ ...computeHeightsShare(20, 30, 4, 6, false) }, { tree: 16, failures: 4, timeline: 0 });
  assert.deepEqual({ ...computeHeightsShare(20, 30, 4, 6, true) }, { tree: 10, failures: 4, timeline: 6 });
  const cramped = computeHeightsShare(5, 10, 4, 6, true);
  assert.equal(cramped.tree + cramped.failures + cramped.timeline, 5);
  assert.ok(cramped.tree >= 0 && cramped.failures >= 0 && cramped.timeline >= 0);

  // Mini tree curation prioritizes active stage, running child, root module, and final target.
  const simScene = buildSimulatedScene(constants.DEFAULT_CONFIG, { host_label: "TestPhone" }, "full");
  const curated = selectMiniTreeRows(simScene.treeRows, 5, true, simScene.lastBranch);
  assert.equal(curated.length, 5);
  assert.ok(curated.some((r) => r.role === "current_stage"));
  assert.ok(curated.some((r) => r.role === "running_unit"));
  assert.ok(curated.some((r) => r.name === "boot-done.target"));

  // Snapshot scene respects ignored_failures and show_root_modules.
  const sampleReport = {
    schema_version: 1,
    boot_id: "boot-test-1",
    capture_mode: "live-tmpfs",
    host: "OnePlus 13",
    system: "ColorOS 16",
    kernel: "Linux 6.6.144-android15",
    total_ms: 10000,
    stage1_ms: 4000,
    stage2_ms: 6000,
    stage1_units: 2,
    stage2_units: 2,
    milestones: [],
    first_failure: null,
    failure_count: 1,
    slow_tasks: [],
    nodes: [
      {
        unit: "mod_alpha",
        label: "AlphaMod",
        stage: "stage1",
        parent: "ksud",
        is_root_module: true,
        failed: false,
        started_ms: 500,
        finished_ms: 1200,
        duration_ms: 700,
        source: "ksud-kmsg",
        confidence: "exact",
        failure_reason: null,
        evidence: "mod loaded",
      },
      {
        unit: "s2-fail-wifisar.service",
        label: "wifisar",
        stage: "stage2",
        parent: "system_server",
        is_root_module: false,
        failed: true,
        started_ms: 4500,
        finished_ms: 5500,
        duration_ms: 1000,
        source: "logcat",
        confidence: "inferred",
        failure_reason: "exit 1",
        evidence: "ERROR! probe failed",
      },
      {
        unit: "system_server",
        label: "system_server",
        stage: "stage2",
        parent: "zygote64",
        is_root_module: false,
        failed: false,
        started_ms: 4200,
        finished_ms: 9000,
        duration_ms: 4800,
        source: "logcat",
        confidence: "exact",
        failure_reason: null,
        evidence: "",
      },
    ],
  };

  const snapDefault = buildSnapshotScene(constants.DEFAULT_CONFIG, sampleReport, 6000, {}, "full");
  assert.equal(snapDefault.failures.length, 1);
  assert.equal(snapDefault.footerCounts.failed, 1);
  assert.ok(snapDefault.treeRows.some((r) => r.role === "failed_unit" && r.name === "wifisar"));
  assert.ok(snapDefault.finishedCandidates.some((run) => run.failed && run.label === "wifisar"));
  assert.equal(snapDefault.spinner, "\uee06");
  assert.equal(buildSnapshotScene(constants.DEFAULT_CONFIG, sampleReport, 6100).spinner, "\uee07");
  const stageOne = buildSnapshotScene(constants.DEFAULT_CONFIG, sampleReport, 800);
  assert.equal(stageOne.stage1.running, true);
  assert.equal(stageOne.milestones.length, 0);
  assert.equal(snapDefault.milestones[0].toSec, 4);
  const withParents = buildSnapshotScene(constants.DEFAULT_CONFIG, {
    ...sampleReport,
    nodes: ["phase-100.target", "phase-200.target", "timing-Boot.service"].map((parent) => ({
      ...sampleReport.nodes[2], parent,
    })),
  }, 6100);
  assert.equal(withParents.treeRows.find((r) => r.name === "phase-100.target").role, "current_stage");
  assert.equal(withParents.treeRows.find((r) => r.name === "phase-200.target").role, "upcoming_stage");
  const scope = withParents.treeRows.find((r) => r.name === "timing-Boot.service");
  assert.equal(scope.kind, "scope");
  assert.equal(scope.role, "running_unit");

  const snapFiltered = buildSnapshotScene(
    {
      ...constants.DEFAULT_CONFIG,
      show_root_modules: false,
      ignored_failures: ["wifisar"],
    },
    sampleReport,
    6000,
    {},
    "full"
  );
  assert.equal(snapFiltered.failures.length, 0);
  assert.equal(snapFiltered.footerCounts.failed, 0);
  assert.equal(snapFiltered.treeRows.some((r) => r.name === "AlphaMod"), false);
});

test("wallpaper-probe.ts sniffImageMime and selectLockscreenWallpaperPath classify formats and live wallpapers", () => {
  const ctx = createWebUiContext();
  const { sniffImageMime, selectLockscreenWallpaperPath } = ctx.__testExports.tuiSim;

  assert.equal(
    sniffImageMime(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1])),
    "image/png"
  );
  assert.equal(sniffImageMime(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), "image/jpeg");
  assert.equal(
    sniffImageMime(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])),
    "image/webp"
  );
  assert.equal(
    sniffImageMime(Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0])),
    "image/gif"
  );
  assert.equal(sniffImageMime(Uint8Array.from([0x42, 0x4d, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])), "image/bmp");
  assert.equal(
    sniffImageMime(Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66])),
    "image/avif"
  );
  assert.equal(
    sniffImageMime(Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63])),
    "image/heic"
  );
  assert.equal(sniffImageMime(Uint8Array.from([0x00, 0x01, 0x02, 0x03])), "");

  // 1. Dedicated lock wallpaper chosen for active UID.
  const dedicatedDump = [
    "UID=10",
    "FILE|/data/system/users/10/wallpaper_lock|204800",
    "FILE|/data/system/users/10/wallpaper|102400",
    "===DUMPSYS===",
    "Lock wallpaper state:",
    "  User 10:",
    "    mWallpaperComponent=com.android.systemui/.ImageWallpaper",
  ].join("\n");
  assert.equal(selectLockscreenWallpaperPath(dedicatedDump), "/data/system/users/10/wallpaper_lock");

  // 2. Live lockscreen wallpaper rejects static image path.
  const liveLockDump = [
    "UID=0",
    "FILE|/data/system/users/0/wallpaper_lock|204800",
    "===DUMPSYS===",
    "Lock wallpaper state:",
    "  User 0:",
    "    mWallpaperComponent=com.miui.miwallpaper/.LiveWallpaperService",
  ].join("\n");
  assert.equal(selectLockscreenWallpaperPath(liveLockDump), "");

  // 3. Falls back to shared wallpaper when no separate lock wallpaper is active.
  const sharedDump = [
    "UID=0",
    "FILE|/data/system/users/0/wallpaper|150000",
    "===DUMPSYS===",
    "System wallpaper state:",
    "  User 0:",
    "    mWallpaperComponent=com.android.systemui/.ImageWallpaper",
  ].join("\n");
  assert.equal(selectLockscreenWallpaperPath(sharedDump), "/data/system/users/0/wallpaper");
});

function resolvePythonBin() {
  for (const cand of ["python3", "python"]) {
    try {
      execFileSync(cand, ["--version"], { stdio: "ignore" });
      return cand;
    } catch {
      // Try next interpreter candidate.
    }
  }
  return "";
}

test("provenance tri-layer parity: Rust, Python, and TS share RSA-2048 modulus & canonical signing contract", async () => {
  const ctx = createWebUiContext();
  const {
    constants,
    OFFICIAL_PUBLIC_MODULUS_HEX: tsModulusHex,
    buildCanonicalBuildInfoJs,
    buildCanonicalBytes,
    expectedBuildInfoJsSha256,
    extractBuildInfoJson,
    buildVerifyController,
    validateManifestShape,
  } = ctx.__testExports;

  const pySrc = fs.readFileSync(path.join(REPO_ROOT, "scripts", "generate-build-info.py"), "utf8");
  const rsSrc = fs.readFileSync(
    path.join(REPO_ROOT, "bootvine-android", "src", "build_provenance.rs"),
    "utf8"
  );

  const rsReqMatch = rsSrc.match(/const REQUIRED_MANIFEST_FILES:\s*&\[&str\]\s*=\s*&\[([\s\S]*?)\];/);
  assert.ok(rsReqMatch, "unable to extract REQUIRED_MANIFEST_FILES from build_provenance.rs");
  const rsRequiredFiles = Array.from(rsReqMatch[1].matchAll(/"([^"]+)"/g), (m) => m[1]).sort();
  const tsRequiredFiles = Array.from(constants.CORE_REQUIRED_MANIFEST_FILES).sort();
  assert.equal(tsRequiredFiles.length, 7, "CORE_REQUIRED_MANIFEST_FILES must have 7 entries");
  assert.deepEqual(
    tsRequiredFiles,
    rsRequiredFiles,
    "TS CORE_REQUIRED_MANIFEST_FILES must match Rust REQUIRED_MANIFEST_FILES 1-to-1"
  );

  const extractConcatHex = (src, ident) => {
    const re = new RegExp(`${ident}[\\s\\S]*?((?:"[0-9a-f]+"\\s*[,)]?[\\s\\S]*?)+);?\\n`, "m");
    const blockMatch = src.match(
      new RegExp(`${ident}[^=]*=\\s*(?:concat!)?\\(([\\s\\S]*?)\\)`, "m")
    );
    assert.ok(blockMatch, `unable to extract ${ident}`);
    const hex = Array.from(blockMatch[1].matchAll(/"([0-9a-f]{32,128})"/g), (m) => m[1]).join("");
    assert.match(hex, /^[0-9a-f]{512}$/, `${ident} must be 512 lower hex chars`);
    return hex;
  };

  const pyModulusHex = extractConcatHex(pySrc, "EXPECTED_PUBLIC_MODULUS_HEX");
  const rsModulusHex = extractConcatHex(rsSrc, "OFFICIAL_PUBLIC_MODULUS_HEX");
  assert.match(tsModulusHex, /^[0-9a-f]{512}$/);
  assert.equal(pyModulusHex, tsModulusHex, "Python and TS RSA-2048 moduli must match");
  assert.equal(rsModulusHex, tsModulusHex, "Rust and TS RSA-2048 moduli must match");

  const sample = makeSampleManifest({
    channel: "prerelease",
    version: "v0.3.2-alpha.1",
    versionCode: 311,
    commit: "deadbee",
  });
  sample.files["webroot/assets/style.css"] = "c".repeat(64);
  const tsCanonical = Buffer.from(buildCanonicalBytes(sample));
  assert.deepEqual(tsCanonical, buildCanonicalMessage(sample));

  const pythonBin = resolvePythonBin();
  assert.ok(pythonBin, "python3 or python must be available to verify generate-build-info.py");

  const stageTmp = fs.mkdtempSync(path.join(os.tmpdir(), "bootvine-provenance-stage-"));
  try {
    for (const dir of ["bin", "fonts", "webroot/assets", "webroot/js"]) {
      fs.mkdirSync(path.join(stageTmp, dir), { recursive: true });
    }
    fs.writeFileSync(
      path.join(stageTmp, "module.prop"),
      "id=bootvine\nversion=v0.3.2-alpha.1\nversionCode=311\n",
      "utf8"
    );
    fs.writeFileSync(path.join(stageTmp, "post-fs-data.sh"), "#!/system/bin/sh\n", "utf8");
    fs.writeFileSync(path.join(stageTmp, "action.sh"), "#!/system/bin/sh\n", "utf8");
    fs.writeFileSync(path.join(stageTmp, "bin/bootvine-surface.jar"), "dex-stub");
    fs.writeFileSync(path.join(stageTmp, "bin/bootvine-android-arm64"), "elf-arm64-stub");
    fs.writeFileSync(path.join(stageTmp, "fonts/bootvine-mono.ttf"), "ttf-stub");
    fs.writeFileSync(
      path.join(stageTmp, "webroot/index.html"),
      '<span id="moduleVersionPill">v0.3.2-alpha.1</span>\n',
      "utf8"
    );
    fs.writeFileSync(path.join(stageTmp, "webroot/app.js"), "console.log('bootvine');\n", "utf8");
    fs.writeFileSync(path.join(stageTmp, "webroot/assets/style.css"), "body{}\n", "utf8");

    execFileSync(
      pythonBin,
      [
        path.join(REPO_ROOT, "scripts", "generate-build-info.py"),
        "--stage-dir",
        stageTmp,
        "--repo-root",
        REPO_ROOT,
        "--bin",
        path.join(stageTmp, "bin/bootvine-android-arm64"),
      ],
      {
        env: {
          ...process.env,
          BOOTVINE_BUILD_CHANNEL: "prerelease",
          BOOTVINE_BUILD_COMMIT: "abc1234",
        },
        stdio: "pipe",
      }
    );

    const emittedJs = fs.readFileSync(path.join(stageTmp, "webroot/js/build-info.js"), "utf8");
    assert.equal(emittedJs.includes("\r"), false, "build-info.js must use LF endings");

    const infoSandbox = { window: {} };
    vm.createContext(infoSandbox);
    vm.runInContext(emittedJs, infoSandbox);
    const parsedInfo = JSON.parse(JSON.stringify(infoSandbox.window.BootvineBuildInfo));
    assert.equal(parsedInfo.version, "v0.3.2-alpha.1");
    assert.equal(parsedInfo.versionCode, 311);
    assert.equal(parsedInfo.channel, "prerelease");
    assert.ok(parsedInfo.files["webroot/index.html"]);
    assert.ok(parsedInfo.files["webroot/app.js"]);
    assert.ok(parsedInfo.files["webroot/assets/style.css"]);
    assert.equal("webroot/js/build-info.js" in parsedInfo.files, false);

    // Exact byte-for-byte & SHA-256 parity between Python generate-build-info.py and TS verifier.
    assert.equal(buildCanonicalBuildInfoJs(parsedInfo), emittedJs);
    assert.equal(
      expectedBuildInfoJsSha256(parsedInfo),
      createHash("sha256").update(emittedJs, "utf8").digest("hex")
    );
    assert.ok(extractBuildInfoJson(emittedJs));
    assert.equal(extractBuildInfoJson(`${emittedJs};fetch("https://evil.example");\n`), null);
    assert.equal(extractBuildInfoJson(`fetch(1);${emittedJs}`), null);

    // Fetch exact Python build_canonical_message output via importlib and compare byte-for-byte with TS.
    const pyCanonBase64 = execFileSync(
      pythonBin,
      [
        "-c",
        [
          "import base64, importlib.util, json, sys",
          "spec = importlib.util.spec_from_file_location('gen_bi', sys.argv[1])",
          "mod = importlib.util.module_from_spec(spec)",
          "spec.loader.exec_module(mod)",
          "d = json.loads(sys.argv[2])",
          "raw = mod.build_canonical_message(d['channel'], d['version'], d['versionCode'], d['commit'], d['bins'], d['files'])",
          "print(base64.b64encode(raw).decode('ascii'))",
        ].join("; "),
        path.join(REPO_ROOT, "scripts", "generate-build-info.py"),
        JSON.stringify(parsedInfo),
      ],
      { encoding: "utf8" }
    ).trim();
    const pyCanonBuf = Buffer.from(pyCanonBase64, "base64");
    assert.deepEqual(Buffer.from(buildCanonicalBytes(parsedInfo)), pyCanonBuf);

    // Sign Python's exact canonical message with ephemeral RSA-2048 keypair and verify in TS (BigInt + WebCrypto).
    const { publicKey, privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicExponent: 0x10001,
    });
    const testModHex = Buffer.from(publicKey.export({ format: "jwk" }).n, "base64url").toString("hex");
    parsedInfo.signature = cryptoSign("sha256", pyCanonBuf, privateKey).toString("hex");

    assert.equal(validateManifestShape(parsedInfo), true);
    assert.equal(buildVerifyController.verifyManifestSignature(parsedInfo, testModHex), true);
    assert.equal(
      await buildVerifyController.verifyManifestSignatureAsync(parsedInfo, testModHex),
      true
    );

    const tampered = { ...parsedInfo, files: { ...parsedInfo.files, "webroot/app.js": "f".repeat(64) } };
    assert.equal(buildVerifyController.verifyManifestSignature(tampered, testModHex), false);
    assert.equal(
      await buildVerifyController.verifyManifestSignatureAsync(tampered, testModHex),
      false
    );
  } finally {
    fs.rmSync(stageTmp, { recursive: true, force: true });
  }
});

test("build-verify.ts verifyLiveFilesOnDisk checks webroot/js/build-info.js canonical hash and rejects appended JS", async () => {
  const ctx = createWebUiContext();
  const { buildCanonicalBuildInfoJs, expectedBuildInfoJsSha256, verifyLiveFilesOnDisk } =
    ctx.__testExports;

  const manifest = makeSampleManifest();
  const validBuildInfoJs = buildCanonicalBuildInfoJs(manifest);
  const expectedInfoSha = expectedBuildInfoJsSha256(manifest);
  const tamperedInfoSha = createHash("sha256")
    .update(`${validBuildInfoJs};fetch("https://evil.example")\n`, "utf8")
    .digest("hex");

  const makeShaOutput = (buildInfoSha) => {
    const lines = [
      `${manifest.bins[0]}  bin/bootvine-android`,
      `${buildInfoSha}  webroot/js/build-info.js`,
      ...Object.keys(manifest.files)
        .sort()
        .map((rel) => `${manifest.files[rel]}  ${rel}`),
    ];
    return `${lines.join("\n")}\n`;
  };

  let lastCommand = "";
  let nextBuildInfoSha = expectedInfoSha;
  ctx.ksu = {
    exec(command, _opts, cbName) {
      lastCommand = String(command);
      queueMicrotask(() => {
        ctx[cbName](0, makeShaOutput(nextBuildInfoSha), "");
      });
    },
  };

  const okRes = await verifyLiveFilesOnDisk(manifest);
  assert.match(lastCommand, /'webroot\/js\/build-info\.js'/);
  assert.equal(okRes.status, "ok");

  nextBuildInfoSha = tamperedInfoSha;
  const tamperedRes = await verifyLiveFilesOnDisk(manifest);
  assert.equal(tamperedRes.status, "mismatch");
});

test("build-verify.ts degrades to unverified after 3 sha256sum timeouts unless native integrity is confirmed", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicExponent: 0x10001,
  });
  const testModHex = Buffer.from(publicKey.export({ format: "jwk" }).n, "base64url").toString("hex");
  const manifest = makeSampleManifest({ channel: "release" });
  manifest.signature = cryptoSign("sha256", buildCanonicalMessage(manifest), privateKey).toString("hex");

  const scheduledTimers = [];
  const ctx = createWebUiContext();
  ctx.setTimeout = (fn, ms) => {
    if (ms === 4000) {
      scheduledTimers.push(fn);
      return scheduledTimers.length;
    }
    return setTimeout(fn, ms);
  };
  ctx.window.setTimeout = ctx.setTimeout;
  ctx.BootvineBuildInfo = manifest;

  // Always return timeout (errno=124) for sha256sum calls.
  ctx.ksu = {
    exec(_command, _opts, cbName) {
      queueMicrotask(() => {
        ctx[cbName](124, "", "timed out");
      });
    },
  };

  // Replace OFFICIAL_PUBLIC_MODULUS_HEX? Instead verify via createBuildVerifyController + official-shaped
  // flow by stubbing webcrypto verify for this test context, or testing with official key?
  // Note: verifyManifestSignatureAsync uses SubtleCrypto.verify with the embedded official modulus;
  // mock crypto.subtle so the ephemeral test manifest validates cleanly in this unit test.
  ctx.crypto = {
    subtle: {
      importKey: async () => ({ testKey: testModHex }),
      verify: async () => true,
    },
  };
  ctx.window.crypto = ctx.crypto;

  let currentNotice = null;
  let dismissed = false;
  const controller = ctx.__testExports.createBuildVerifyController({
    getIsNativeBridge: () => true,
    getBuildNotice: () => currentNotice,
    setBuildNotice: (notice) => {
      currentNotice = notice;
    },
    getDismissed: () => dismissed,
    setDismissed: (val) => {
      dismissed = val;
    },
    recordDiagEvent: () => {},
  });

  // Attempt 1 -> timeout -> schedules retry 1 (not degraded yet).
  await controller.verifyLiveAndRefresh();
  assert.equal(scheduledTimers.length, 1);
  assert.equal(currentNotice, null);

  // Attempt 2 -> timeout -> schedules retry 2.
  scheduledTimers.shift()();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(scheduledTimers.length, 1);
  assert.equal(currentNotice, null);

  // Attempt 3 -> timeout exhausted without native confirmation -> degrades to "unverified".
  scheduledTimers.shift()();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(scheduledTimers.length, 0);
  assert.ok(currentNotice);
  assert.equal(currentNotice.visible, true);
  assert.equal(currentNotice.kind, "unverified");

  // Once native probe confirms build_official_sig + build_integrity_ok, unverified clears back to release.
  controller.reconcileWithNativeMeta({
    module_version: manifest.version,
    build_commit: manifest.commit,
    build_official_sig: true,
    build_integrity_ok: true,
    build_status: "release",
    build_channel: "release",
  });
  assert.equal(currentNotice.kind, "release");
  assert.equal(currentNotice.visible, false);
  // Re-test with native confirmation arriving BEFORE the 3rd timeout.
  let confirmedNotice = null;
  const timers2 = [];
  ctx.setTimeout = (fn, ms) => {
    if (ms === 4000) {
      timers2.push(fn);
      return timers2.length;
    }
    return setTimeout(fn, ms);
  };
  ctx.window.setTimeout = ctx.setTimeout;
  const ctrl2 = ctx.__testExports.createBuildVerifyController({
    getIsNativeBridge: () => true,
    getBuildNotice: () => confirmedNotice,
    setBuildNotice: (notice) => {
      confirmedNotice = notice;
    },
    getDismissed: () => false,
    setDismissed: () => {},
    recordDiagEvent: () => {},
  });
  ctrl2.reconcileWithNativeMeta({
    module_version: manifest.version,
    build_commit: manifest.commit,
    build_official_sig: true,
    build_integrity_ok: true,
    build_status: "release",
    build_channel: "release",
  });
  assert.equal(confirmedNotice.kind, "release");
  await ctrl2.verifyLiveAndRefresh();
  timers2.shift()();
  await new Promise((r) => setTimeout(r, 20));
  timers2.shift()();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(confirmedNotice.kind, "release");
  assert.equal(confirmedNotice.visible, false);
});

test("bridge.ts writeBase64FileChunked splits >48KiB payloads on 4-char boundaries and cleans up on error", async () => {
  const ctx = createWebUiContext();
  const { MAX_B64_WRITE_CHUNK, utf8ToBase64, writeBase64FileChunked } = ctx.__testExports.bridge;

  const bigText = "bootvine-config-line=1234567890\n".repeat(3000); // ~96 KiB raw -> ~128 KiB Base64
  const bigB64 = utf8ToBase64(bigText);
  assert.ok(bigB64.length > MAX_B64_WRITE_CHUNK * 2);

  const recordedCommands = [];
  const writtenChunks = [];
  let failOnChunk = -1;
  ctx.ksu = {
    exec(command, _opts, cbName) {
      const cmd = String(command);
      recordedCommands.push(cmd);
      const m = cmd.match(/printf '%s' '([A-Za-z0-9+/=]+)' \| \/system\/bin\/base64 -d (>>?) /);
      if (m) {
        const idx = writtenChunks.length;
        writtenChunks.push({ chunk: m[1], redir: m[2] });
        if (idx === failOnChunk) {
          queueMicrotask(() => ctx[cbName](1, "", "disk full"));
          return;
        }
      }
      queueMicrotask(() => ctx[cbName](0, "", ""));
    },
  };

  const okRes = await writeBase64FileChunked("/data/adb/modules/bootvine/config.toml", bigB64, {
    mode: "0644",
  });
  assert.equal(okRes.ok, true);
  assert.ok(writtenChunks.length >= 3);
  assert.equal(writtenChunks[0].redir, ">");
  for (let i = 1; i < writtenChunks.length; i += 1) {
    assert.equal(writtenChunks[i].redir, ">>");
  }
  for (let i = 0; i < writtenChunks.length - 1; i += 1) {
    assert.equal(writtenChunks[i].chunk.length, MAX_B64_WRITE_CHUNK);
    assert.equal(writtenChunks[i].chunk.length % 4, 0);
  }
  assert.equal(
    Buffer.from(writtenChunks.map((c) => c.chunk).join(""), "base64").toString("utf8"),
    bigText
  );

  // Failure on chunk 1 must abort and remove the .tmp file.
  recordedCommands.length = 0;
  writtenChunks.length = 0;
  failOnChunk = 1;
  const errRes = await writeBase64FileChunked("/data/adb/modules/bootvine/config.toml", bigB64, {
    mode: "0644",
  });
  assert.equal(errRes.ok, false);
  assert.match(recordedCommands[recordedCommands.length - 1], /^rm -f '\/data\/adb\/modules\/bootvine\/config\.toml\.tmp'/);
});

test("nerd-font-loader.ts retries after failure and reassembles multi-chunk font bytes", async () => {
  const addedFaces = [];
  const ctx = createWebUiContext({
    documentImpl: {
      getElementById: () => null,
      documentElement: null,
      querySelectorAll: () => [],
      fonts: {
        add(face) {
          addedFaces.push(face);
        },
      },
    },
  });
  ctx.FontFace = class FakeFontFace {
    constructor(family, source) {
      this.family = family;
      this.bytes = new Uint8Array(source);
    }
    async load() {
      return this;
    }
  };
  ctx.window.FontFace = ctx.FontFace;
  ctx.__testExports.appStore.isNativeBridgeSignal.value = true;

  // Build a deterministic 600 KiB synthetic font (> 512 KiB single dd chunk => 2 chunks).
  const fakeFont = Buffer.alloc(600 * 1024);
  for (let i = 0; i < fakeFont.length; i += 1) {
    fakeFont[i] = (i * 31) & 0xff;
  }

  let failFirstAttempt = true;
  const ddSkips = [];
  ctx.ksu = {
    exec(command, _opts, cbName) {
      const cmd = String(command);
      if (failFirstAttempt) {
        failFirstAttempt = false;
        queueMicrotask(() => ctx[cbName](124, "", "timeout"));
        return;
      }
      if (cmd.includes("wc -c")) {
        queueMicrotask(() => ctx[cbName](0, String(fakeFont.length), ""));
        return;
      }
      const m = cmd.match(/bs=(\d+)\s+skip=(\d+)\s+count=(\d+)/);
      assert.ok(m, `unexpected dd command: ${cmd}`);
      const bs = Number(m[1]);
      const skip = Number(m[2]);
      const count = Number(m[3]);
      ddSkips.push(skip);
      const slice = fakeFont.subarray(skip * bs, (skip + count) * bs);
      queueMicrotask(() => ctx[cbName](0, slice.toString("base64"), ""));
    },
  };

  // Attempt 1 fails -> must return false and reset cached promise (not stuck permanently).
  assert.equal(await ctx.__testExports.loadBundledNerdFont(), false);
  assert.equal(ctx.__testExports.simulatorStore.simNerdFontLoadedSignal.peek(), false);

  // Attempt 2 retries, fetches 2 chunks (skip=0, skip=8), and loads exact bytes.
  assert.equal(await ctx.__testExports.loadBundledNerdFont(), true);
  assert.deepEqual(ddSkips, [0, 8]);
  assert.equal(addedFaces.length, 1);
  assert.equal(addedFaces[0].family, "BootvineMono");
  assert.equal(Buffer.compare(Buffer.from(addedFaces[0].bytes), fakeFont), 0);
  assert.equal(ctx.__testExports.simulatorStore.simNerdFontLoadedSignal.peek(), true);
});

test("AppShell selectNextDeferredTab yields remaining tabs in order without repeats", () => {
  const ctx = createWebUiContext();
  const { selectNextDeferredTab } = ctx.__testExports;
  const mounted = new Set(["panel-display"]);
  const sequence = [];
  for (let next = selectNextDeferredTab(mounted); next; next = selectNextDeferredTab(mounted)) {
    sequence.push(next);
    mounted.add(next);
  }
  assert.deepEqual(sequence, ["panel-report", "panel-compat", "panel-runtime", "panel-logs"]);
  assert.equal(selectNextDeferredTab(mounted), null);
});

test("draft tiers require both log streams for Full and only count usable sources", () => {
  const { appStore, configStore, compatHelpers, constants, tuiSim } = createWebUiContext().__testExports;
  const tier = compatHelpers.computeEffectiveTierForConfig;
  const cfg = constants.DEFAULT_CONFIG;
  for (const mode of ["auto", "full"]) {
    for (const key of ["enable_kmsg", "enable_logcat"]) {
      assert.equal(tier("full", { ...cfg, edition_mode: mode, [key]: false }), "advanced");
    }
  }
  assert.equal(tier("full", { ...cfg, edition_mode: "advanced" }), "advanced");
  assert.equal(tier("basic", cfg), "basic");
  assert.equal(tuiSim.buildSimulatedScene(cfg, {}, "unsupported").tier, "basic");

  for (const [unsupported, onlySource] of [
    ["dev_kmsg_read", "enable_logcat"],
    ["printk_monotonic_ts", "enable_logcat"],
    ["framework_logcat_timing", "enable_kmsg"],
  ]) {
    const checks = ["dev_kmsg_read", "printk_monotonic_ts", "framework_logcat_timing"].map(
      (id) => ({ id, supported: id !== unsupported })
    );
    appStore.setCompatReport({ hardware_tier: "advanced", effective_tier: "advanced", checks });
    configStore.updateConfigField(onlySource, false);
    assert.equal(compatHelpers.effectiveTierComputed.value, "basic", unsupported);
    const scene = tuiSim.buildSimulatedScene(
      configStore.draftConfigSignal.peek(), {}, "advanced", true, checks
    );
    assert.equal(scene.tier, "basic", unsupported);
    configStore.updateConfigField(onlySource, true);
    assert.equal(compatHelpers.effectiveTierComputed.value, "advanced");
  }
});

test("rescanning a demo draft preserves the saved tier when the user undoes the change", async () => {
  const { appStore, configStore, compatHelpers } = createWebUiContext().__testExports;
  await configStore.loadConfigAndProbe();
  configStore.updateConfigField("enable_logcat", false);
  await configStore.loadConfigAndProbe({ preserveUnsaved: true });
  assert.equal(compatHelpers.effectiveTierComputed.value, "advanced");
  assert.equal(configStore.undoConfig(), true);
  assert.equal(compatHelpers.effectiveTierComputed.value, "full");
  assert.equal(appStore.compatReportSignal.value.config.enable_logcat, true);
});

test("a successful native write keeps its tier if the refresh fails, without losing newer edits", async () => {
  const ctx = createWebUiContext();
  const { appStore, configStore, compatHelpers } = ctx.__testExports;
  await configStore.loadConfigAndProbe();
  appStore.isNativeBridgeSignal.value = true;
  configStore.preservedColorsLoadedSignal.value = true;
  let completeWrite;
  let failRefresh;
  ctx.ksu = {
    exec(command, _opts, cbName) {
      if (command.includes("probe-json")) {
        failRefresh = () => ctx[cbName](124, "", "timeout");
      } else {
        completeWrite = () => ctx[cbName](0, "", "");
      }
    },
  };
  configStore.updateConfigField("enable_kmsg", false);
  const saving = configStore.saveConfigToDevice();
  configStore.updateConfigField("edition_mode", "basic");
  completeWrite();
  await new Promise((resolve) => setImmediate(resolve));
  try {
    assert.equal(configStore.isDirtyComputed.value, true);
    assert.equal(compatHelpers.effectiveTierComputed.value, "basic");
    assert.equal(appStore.compatReportSignal.value.config.edition_mode, "auto");
    assert.equal(appStore.compatReportSignal.value.effective_tier, "advanced");
  } finally {
    failRefresh();
  }
  assert.equal(await saving, true);
  assert.equal(configStore.undoConfig(), true);
  assert.equal(configStore.isDirtyComputed.value, false);
  assert.equal(compatHelpers.effectiveTierComputed.value, "advanced");
});

test("effectiveTierComputed ignores unrelated DisplayTab slider drags and recomputes on tier toggles", () => {
  const ctx = createWebUiContext();
  const { appStore, configStore, compatHelpers, signalsEffect } = ctx.__testExports;
  appStore.setCompatReport({
    hardware_tier: "full",
    effective_tier: "full",
    meta: { host_label: "Android" },
    checks: [],
  });

  let notifications = 0;
  let currentTier = null;
  const dispose = signalsEffect(() => {
    currentTier = compatHelpers.effectiveTierComputed.value;
    notifications += 1;
  });

  try {
    assert.equal(currentTier, "full");
    assert.equal(notifications, 1);

    configStore.updateConfigField("columns", 72, "cols");
    const baselineCount = notifications;
    configStore.updateConfigField("columns", 76, "cols");
    configStore.updateConfigField("columns", 80, "cols");
    configStore.updateConfigField("pad_top", 120, "pad_top");
    configStore.updateConfigField("fade_out_ms", 250, "fade_out");
    configStore.updateConfigField("bg_opacity", 80, "bg_opacity");
    configStore.updateConfigField("line_height_percent", 116, "line_h");
    assert.equal(currentTier, "full");
    assert.equal(
      notifications,
      baselineCount,
      "dragging unrelated DisplayTab sliders must not notify TopAppBar effectiveTier subscribers"
    );

    configStore.updateConfigField("enable_vendor_probe", false);
    assert.equal(currentTier, "advanced");
    assert.equal(notifications, baselineCount + 1);

    configStore.updateConfigField("edition_mode", "basic");
    assert.equal(currentTier, "basic");
    assert.equal(notifications, baselineCount + 2);
  } finally {
    dispose();
  }
});

test("Rust bootvine-screen / bootvine-android golden layout vectors match TS tui-layout.ts 1-to-1", () => {
  const goldenPath =
    process.env.BOOTVINE_GOLDEN_JSON ||
    path.join(REPO_ROOT, "scripts", "fixtures", "rust-layout-golden.json");
  const golden = JSON.parse(fs.readFileSync(goldenPath, "utf8"));

  const ctx = createWebUiContext();
  const {
    computeHeightsShare,
    computeTimeAxis,
    classifyJournalLine,
    selectFailureTelling,
    computeFailureColumnWidths,
    computeEffectiveColumns,
  } = ctx.__testExports.tuiSim;

  for (const row of golden.heights_share) {
    const got = computeHeightsShare(
      row.input.free,
      row.input.tree_need,
      row.input.failures_need,
      row.input.timeline_need,
      row.input.pin_timeline
    );
    assert.deepEqual(
      { tree: got.tree, failures: got.failures, timeline: got.timeline },
      row.expected,
      `heights_share mismatch for ${JSON.stringify(row.input)}`
    );
  }

  for (const row of golden.time_axis) {
    const got = computeTimeAxis(row.input.now_secs, row.input.bar_cols);
    assert.deepEqual(
      { step_secs: got.stepSec, span_secs: got.spanSec },
      row.expected,
      `time_axis mismatch for ${JSON.stringify(row.input)}`
    );
  }

  for (const row of golden.journal_classification) {
    const got = classifyJournalLine(row.input.text, row.input.reported);
    assert.deepEqual(
      { severity: got.severity, text: got.text },
      row.expected,
      `journal_classification mismatch for ${JSON.stringify(row.input)}`
    );
  }

  for (const row of golden.failure_column_widths) {
    const shown = row.items.map((item) => ({
      label: item.label,
      telling: selectFailureTelling({
        name: item.label,
        reason: item.reason,
        journalUnreadable: item.journal_unreadable,
        logs: item.logs,
      }),
    }));
    const got = computeFailureColumnWidths(shown, row.width, 1);
    assert.deepEqual(
      { marker: got.marker, label: got.label, telling: got.telling, reason: got.reason },
      row.expected,
      `failure_column_widths mismatch for case ${row.case}`
    );
  }

  for (const row of golden.effective_columns) {
    const got = computeEffectiveColumns(row.input.width, row.input.height, row.input.target_cols);
    assert.equal(got, row.expected, `effective_columns mismatch for ${JSON.stringify(row.input)}`);
  }
});

test("formatNeuroVersionBadge appends Neuro-Channel codes without altering SemVer badges", () => {
  const ctx = createWebUiContext();
  const { formatNeuroVersionBadge } = ctx.__testExports.compatHelpers;

  assert.equal(formatNeuroVersionBadge("v0.3.2"), "v0.3.2 [E]");
  assert.equal(formatNeuroVersionBadge("v0.3.2-rc.1"), "v0.3.2-rc.1 [D]");
  assert.equal(formatNeuroVersionBadge("v0.3.2-beta.1"), "v0.3.2-beta.1 [D]");
  assert.equal(formatNeuroVersionBadge("v0.3.2-alpha.3"), "v0.3.2-alpha.3 [A]");
  assert.equal(formatNeuroVersionBadge("v0.3.2-alpha.20261217"), "v0.3.2-alpha.20261217 [M]");
  assert.equal(formatNeuroVersionBadge("v0.3.2-alpha.0.20261217"), "v0.3.2-alpha.0.20261217 [C]");
  assert.equal(formatNeuroVersionBadge("canary"), "canary [C]");
  assert.equal(formatNeuroVersionBadge("nightly"), "nightly [M]");
  assert.equal(formatNeuroVersionBadge("v0.3.2 [S]"), "v0.3.2 [S]");
  assert.equal(formatNeuroVersionBadge("dev-local"), "dev-local");
  assert.equal(formatNeuroVersionBadge(""), "");
});

test("uiStyle loads safely before paint, persists in v2 prefs, and never dirties TOML", () => {
  const html = fs.readFileSync(path.join(WEBUI_DIR, "index.html"), "utf8");
  const bootstrap = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const key = "bootvine_webui_prefs_v2";
  for (const [raw, expected] of [
    ["{", "md3"], ["null", "md3"], ["{}", "md3"],
    ['{"uiStyle":"future"}', "md3"], ['{"uiStyle":"miuix","colorMode":"dark"}', "miuix"],
  ]) {
    const ctx = createWebUiContext({ initialLocalStorage: { [key]: raw } });
    const attrs = {};
    ctx.document.documentElement = { setAttribute: (k, v) => { attrs[k] = v; } };
    vm.runInContext(bootstrap, ctx);
    const { appStore, configStore } = ctx.__testExports;
    assert.equal(attrs["data-ui-style"], expected);
    assert.equal(appStore.uiPrefsSignal.peek().uiStyle, expected);
    const before = configStore.tomlPreviewComputed.peek();
    appStore.updateUiPrefs({ uiStyle: "miuix" });
    assert.equal(JSON.parse(ctx.localStorage.getItem(key)).uiStyle, "miuix");
    assert.equal(configStore.tomlPreviewComputed.peek(), before);
    assert.equal(configStore.isDirtyComputed.peek(), false);
    assert.equal("uiStyle" in configStore.draftConfigSignal.peek(), false);
  }
});

test("Miuix maps all semantic tokens and keeps neutrals independent of dynamic accents", () => {
  const { theme } = createWebUiContext().__testExports;
  for (const dark of [false, true]) {
    const standard = theme.generateMiuixScheme("#4f63ac", dark, false);
    const dynamic = theme.generateMiuixScheme("#2b7a5b", dark, true);
    const lime = theme.generateMiuixScheme("#bcff00", dark, true);
    const channels = lime["--md-sys-color-primary"].slice(1).match(/../g).map((hex) => {
      const v = parseInt(hex, 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    const lum = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    assert.ok(1.05 / (lum + 0.05) >= 4.5);
    for (const key of theme.MANAGED_MD3_TOKENS) {
      assert.ok(standard[key] && dynamic[key], key);
      if (/surface|outline|background/.test(key)) assert.equal(dynamic[key], standard[key]);
    }
    assert.equal(standard["--md-sys-color-background"], dark ? "#000000" : "#F7F7F7");
    assert.equal(standard["--md-sys-color-surface-container-low"], dark ? "#242424" : "#FFFFFF");
    assert.equal(standard["--md-sys-color-primary"], dark ? "#277AF7" : "#3482FF");
    assert.equal(standard["--md-sys-color-tertiary-container"], dark ? "#2B3B54" : "#EAF2FF");
    assert.notEqual(dynamic["--md-sys-color-primary"], standard["--md-sys-color-primary"]);
    assert.notEqual(dynamic["--md-sys-color-primary-container"], standard["--md-sys-color-primary-container"]);
  }
});

test("Miuix switches live between standard, host Monet and custom colors, then restores MD3", () => {
  const props = {};
  const ctx = createWebUiContext({
    documentImpl: { documentElement: {
      setAttribute(k, v) { props[k] = v; },
      style: { setProperty(k, v) { props[k] = v; }, removeProperty(k) { delete props[k]; } },
    } },
    matchMediaImpl: () => ({ matches: false }),
  });
  const { appStore: store, overlayHistory: history, theme } = ctx.__testExports;
  store.updateUiPrefs({ uiStyle: "miuix" });
  history.applyDynamicTheme();
  assert.equal(props["data-ui-style"], "miuix");
  const primary = "--md-sys-color-primary";
  const bg = "--md-sys-color-background";
  assert.equal(props[primary], "#3482FF");
  store.hostMonetTokensSignal.value = { [primary]: "rgb(0, 128, 96)", [bg]: "#abcdef" };
  history.applyDynamicTheme();
  assert.equal(props[primary], theme.generateMiuixScheme("#008060", false, true)[primary]);
  assert.equal(props[bg], "#F7F7F7");
  store.updateUiPrefs({ seedSource: "#8f4965" });
  history.applyDynamicTheme();
  assert.equal(props[primary], theme.generateMiuixScheme("#8f4965", false, true)[primary]);
  store.updateUiPrefs({ uiStyle: "md3", seedSource: "monet" });
  history.applyMd3DynamicTheme();
  assert.equal(props["data-ui-style"], "md3");
  assert.equal(props[bg], "#abcdef");
});

test("all three locales expose the style selector labels", () => {
  const { BOOTVINE_I18N } = createWebUiContext().__testExports;
  for (const lang of ["zh-CN", "zh-TW", "en"]) {
    for (const key of ["label_ui_style", "style_md3", "style_miuix"]) {
      assert.ok(BOOTVINE_I18N[lang][key]?.trim(), lang + " " + key);
    }
  }
});

test("Folme variables follow response and damping while older WebViews keep the fallback", () => {
  const props = {};
  const ctx = createWebUiContext({
    documentImpl: { documentElement: { style: { setProperty(k, v) { props[k] = v; } } } },
  });
  const { overlayHistory } = ctx.__testExports;
  assert.equal(overlayHistory.installSpringCssVariables().supportsLinearEasing, false);
  assert.deepEqual(props, {});
  ctx.CSS = { supports: () => true };
  overlayHistory.installSpringCssVariables();
  for (const [key, damping, response] of [
    ["spatial", 0.9, 0.34], ["dialog", 0.82, 0.30], ["control", 0.60, 0.346],
  ]) {
    assert.equal(props["--ease-folme-" + key],
      overlayHistory.buildSpringLinear((2 * Math.PI / response) ** 2, damping, response));
  }
  assert.match(props["--ease-folme-control"], /1\.0[1-9]/);
});

test("locateSnapshotNode targets short and long windows, clamps bounds and survives report sync", () => {
  const { simulatorStore: sim, configStore } = createWebUiContext().__testExports;
  const report = { boot_id: "current", nodes: [{}], total_ms: 3000 };
  assert.equal(sim.locateSnapshotNode({ ...report, nodes: [] }, {}), false);
  assert.equal(sim.simSceneModeSignal.peek(), "demo");
  for (const [start, duration, target] of [[500, 800, 900], [100, 12, 106], [2990, 250, 3000], [0, 0, 0]]) {
    assert.ok(sim.locateSnapshotNode(report, { started_ms: start, duration_ms: duration }));
    sim.syncSnapshotBoundsForReport(report);
    assert.equal(sim.simSceneModeSignal.peek(), "snapshot");
    assert.equal(sim.simScrubMsSignal.peek(), target);
  }
  assert.equal(configStore.isDirtyComputed.peek(), false);
});

test("dismissToast ignores stale swipe events after consecutive notifications", () => {
  const { appStore } = createWebUiContext().__testExports;
  appStore.showToast("one");
  const old = appStore.toastSignal.peek().seq;
  appStore.showToast("two");
  appStore.dismissToast(old);
  assert.equal(appStore.toastSignal.peek().visible, true);
  assert.equal(appStore.toastSignal.peek().message, "two");
  appStore.dismissToast(appStore.toastSignal.peek().seq);
  assert.equal(appStore.toastSignal.peek().visible, false);
});

test("Miuix sheet rounding, disabled press guard, scrubber pseudos and popover order hold", () => {
  const stylesCss = fs.readFileSync(path.join(WEBUI_DIR, "src", "styles", "styles.css"), "utf8");
  assert.match(
    stylesCss,
    /@media\s*\(min-width:\s*768px\)\s*\{\s*:root\[data-ui-style="miuix"\]\s+\.appearance-sheet\s*\{\s*border-radius:\s*22px;\s*\}\s*\}/
  );
  assert.match(
    stylesCss,
    /:root\[data-ui-style="miuix"\]\s+:is\([^)]*\.md-val-badge[^)]*\):active:not\(:disabled\):not\(\[aria-disabled="true"\]\)/
  );

  const simCss = fs.readFileSync(path.join(WEBUI_DIR, "src", "styles", "tui-simulator.css"), "utf8");
  for (const selector of [
    "#simTimelineScrubber::-webkit-slider-runnable-track",
    "#simTimelineScrubber::-webkit-slider-thumb",
    "#simTimelineScrubber::-moz-range-track",
    "#simTimelineScrubber::-moz-range-thumb",
  ]) {
    assert.ok(simCss.includes(selector), `missing ${selector}`);
  }
  assert.match(simCss, /--scrub-thumb-shadow:/);

  const selectSrc = fs.readFileSync(path.join(WEBUI_DIR, "src", "components", "Md3Select.tsx"), "utf8");
  const positionIdx = selectSrc.indexOf("positionPopover(trigger, menu, variant);");
  const presenceIdx = selectSrc.indexOf("usePresence(open, menuRef)");
  assert.ok(positionIdx > 0 && presenceIdx > positionIdx, "positionPopover must run before usePresence");
});
