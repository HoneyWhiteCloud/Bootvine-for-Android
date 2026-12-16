import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { generateKeyPairSync, sign as cryptoSign, webcrypto } from "node:crypto";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
const WEBUI_DIR = path.join(REPO_ROOT, "webui");
const LEGACY_WEBROOT_DIR = path.join(REPO_ROOT, "packaging", "ksu-module", "webroot");

const webuiRequire = createRequire(path.join(WEBUI_DIR, "package.json"));
let esbuild;
try {
  esbuild = webuiRequire("esbuild");
} catch {
  const viteEntry = webuiRequire.resolve("vite");
  const viteRequire = createRequire(viteEntry);
  esbuild = viteRequire("esbuild");
}

function buildTestBundle(includeTuiSim) {
  const entryLines = [
    'import { mountCompatBridge } from "./legacy/mount-compat";',
    'import { validateManifestShape } from "./core/build-verify";',
    'import { generateMd3SchemeFromSeed, generateMonetTuiPalette } from "./core/theme";',
    'import { BOOTVINE_I18N, langSignal, t } from "./core/i18n";',
    'import { DEFAULT_CONFIG } from "./core/constants";',
    'import * as overlayHistory from "./core/overlay-history";',
    'import * as chipUtils from "./core/chip-utils";',
    'import * as bootReportSvc from "./core/boot-report-service";',
    'import * as compatHelpers from "./core/compat-helpers";',
    'import * as logsSvc from "./core/logs-service";',
    'import { splitOptionLabel } from "./components/Md3Select";',
    includeTuiSim ? 'import { registerTuiSimulator } from "./legacy/tui-simulator.js";' : "",
    "mountCompatBridge();",
    includeTuiSim ? "registerTuiSimulator();" : "",
    "globalThis.__testExports = { validateManifestShape, generateMd3SchemeFromSeed, generateMonetTuiPalette, BOOTVINE_I18N, langSignal, t, DEFAULT_CONFIG, overlayHistory, chipUtils, bootReportSvc, compatHelpers, logsSvc, splitOptionLabel };",
  ]
    .filter(Boolean)
    .join("\n");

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

const BUNDLE_CORE = buildTestBundle(false);
const BUNDLE_CORE_WITH_SIM = buildTestBundle(true);

function createWebUiContext({
  cryptoImpl = webcrypto,
  includeTuiSim = false,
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
  vm.runInContext(includeTuiSim ? BUNDLE_CORE_WITH_SIM : BUNDLE_CORE, sandbox, {
    filename: includeTuiSim ? "webui-core-sim.iife.js" : "webui-core.iife.js",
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
  const { extractColorsTomlSections } = ctx.BootvineUI.bridge;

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
  const { DEFAULT_CONFIG } = ctx.BootvineUI.constants;
  const { extractColorsTomlSections, serializeConfigToToml } = ctx.BootvineUI.bridge;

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
  } = ctx.BootvineUI.buildVerify;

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

test("build-verify.ts validateManifestShape checks 6 core required files and >= 6 file count", () => {
  const ctx = createWebUiContext();
  const { validateManifestShape } = ctx.__testExports;

  const minimalSix = makeSampleManifest();
  delete minimalSix.files["webroot/app.js"];
  assert.equal(Object.keys(minimalSix.files).length, 6);
  assert.equal(validateManifestShape(minimalSix), true);

  const tooFew = makeSampleManifest();
  delete tooFew.files["webroot/app.js"];
  delete tooFew.files["action.sh"];
  assert.equal(Object.keys(tooFew.files).length, 5);
  assert.equal(validateManifestShape(tooFew), false);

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
    webCryptoCtx.BootvineUI.buildVerify.verifyManifestSignature(validManifest, testModulusHex),
    true
  );
  assert.equal(
    webCryptoCtx.BootvineUI.buildVerify.verifyManifestSignature(tamperedManifest, testModulusHex),
    false
  );
  assert.equal(
    webCryptoCtx.BootvineUI.buildVerify.verifyManifestSignature(tamperedSig, testModulusHex),
    false
  );
  assert.equal(
    await webCryptoCtx.BootvineUI.buildVerify.verifyManifestSignatureAsync(
      validManifest,
      testModulusHex
    ),
    true
  );
  assert.equal(
    await webCryptoCtx.BootvineUI.buildVerify.verifyManifestSignatureAsync(
      tamperedManifest,
      testModulusHex
    ),
    false
  );
  assert.equal(
    await webCryptoCtx.BootvineUI.buildVerify.verifyManifestSignatureAsync(
      tamperedSig,
      testModulusHex
    ),
    false
  );

  // 2. Fallback when crypto.subtle is unavailable (non-secure context / legacy WebView)
  const noSubtleCtx = createWebUiContext({ cryptoImpl: {} });
  assert.equal(
    await noSubtleCtx.BootvineUI.buildVerify.verifyManifestSignatureAsync(
      validManifest,
      testModulusHex
    ),
    true
  );
  assert.equal(
    await noSubtleCtx.BootvineUI.buildVerify.verifyManifestSignatureAsync(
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
    await throwingSubtleCtx.BootvineUI.buildVerify.verifyManifestSignatureAsync(
      validManifest,
      testModulusHex
    ),
    true
  );
  assert.equal(
    await throwingSubtleCtx.BootvineUI.buildVerify.verifyManifestSignatureAsync(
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

  const { syncBannerOffset, dismissBanner } = ctx.BootvineUI.buildVerify;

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

test("i18n.ts provides reactive langSignal, t() interpolation, and full parity with legacy i18n.js", () => {
  const legacySrc = fs.readFileSync(path.join(LEGACY_WEBROOT_DIR, "i18n.js"), "utf8");
  const legacySandbox = { window: {} };
  vm.createContext(legacySandbox);
  vm.runInContext(legacySrc, legacySandbox);
  const legacyDict = legacySandbox.window.BOOTVINE_I18N;

  const ctx = createWebUiContext();
  const { BOOTVINE_I18N, langSignal, t } = ctx.__testExports;
  const { updateUiPrefs, setCompatReport } = ctx.BootvineUI.stores.app;

  const phase2NewKeys = [
    "nd_btn_unignore_failure",
    "toast_failure_unignored",
    "btn_clear_log",
    "toast_log_cleared",
  ];
  const baseKeys = Object.keys(BOOTVINE_I18N["zh-CN"]).sort();
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    const legacyKeys = Object.keys(legacyDict[locale]).sort();
    const tsKeys = Object.keys(BOOTVINE_I18N[locale]).sort();
    assert.deepEqual(tsKeys, baseKeys, `locale key set mismatch between zh-CN and ${locale}`);
    for (const k of legacyKeys) {
      assert.equal(BOOTVINE_I18N[locale][k], legacyDict[locale][k]);
    }
    for (const k of phase2NewKeys) {
      assert.ok(tsKeys.includes(k), `missing Phase 2 key ${k} in ${locale}`);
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
  const configStore = ctx.BootvineUI.stores.config;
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
  const appStore = ctx.BootvineUI.stores.app;
  const { PREFS_KEY } = ctx.BootvineUI.constants;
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
  const { generateMd3SchemeFromSeed, generateMonetTuiPalette } = ctx.__testExports;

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

test("tui-simulator.js tracks real native device resolution instead of legacy simDemoRes and matches auto multi-col threshold", () => {
  const ctx2d = {
    font: "",
    measureText: () => ({ width: 28.8 }),
  };

  // 1. Native device running at QHD+ (OnePlus 13 1440x3168) with polluted simDemoRes="1080x2376" in localStorage.
  const nativeQhdCtx = createWebUiContext({
    includeTuiSim: true,
    initialLocalStorage: {
      bootvine_webui_prefs_v2: JSON.stringify({ simDemoRes: "1080x2376" }),
    },
  });
  nativeQhdCtx.BootvineUI.state.isNativeBridge = true;
  const qhdMeta = {
    display_resolution: "1440x3168",
    display_modes: ["1440x3168", "1080x2376"],
  };
  assert.equal(nativeQhdCtx.BootvineUI.sim.resolveSelectedResolution(qhdMeta), "1440x3168");

  const layout90 = nativeQhdCtx.BootvineUI.sim.computeSurfaceGridLayout(ctx2d, 1440, 3168, {
    columns: 90,
    column_layout: "auto",
  });
  assert.equal(layout90.cols, 90);
  assert.equal(layout90.compactCols, true);

  const layout93 = nativeQhdCtx.BootvineUI.sim.computeSurfaceGridLayout(ctx2d, 1440, 3168, {
    columns: 93,
    column_layout: "auto",
  });
  assert.equal(layout93.cols, 90);
  assert.equal(layout93.compactCols, true);

  const layout94 = nativeQhdCtx.BootvineUI.sim.computeSurfaceGridLayout(ctx2d, 1440, 3168, {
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
  assert.equal(nativeQhdCtx.BootvineUI.sim.resolveSelectedResolution(fhdMeta), "1080x2376");
  const fhdLayout90 = nativeQhdCtx.BootvineUI.sim.computeSurfaceGridLayout(ctx2d, 1080, 2376, {
    columns: 90,
    column_layout: "auto",
  });
  assert.equal(fhdLayout90.cols, 92);
  assert.equal(fhdLayout90.compactCols, false);

  // 3. Browser demo mode (isNativeBridge = false) still honors persisted simDemoRes.
  const demoCtx = createWebUiContext({
    includeTuiSim: true,
    initialLocalStorage: {
      bootvine_webui_prefs_v2: JSON.stringify({ simDemoRes: "2560x1600" }),
    },
  });
  demoCtx.BootvineUI.state.isNativeBridge = false;
  assert.equal(
    demoCtx.BootvineUI.sim.resolveSelectedResolution({
      display_resolution: "1080x2376 (1440x3168)",
      display_modes: ["1080x2376", "1440x3168", "2560x1600"],
    }),
    "2560x1600"
  );
});

test("tui-simulator.js formatUnitKindTag and computeTreeColumnLayout match Rust leaf icons and stage heading rules", () => {
  const ctx = createWebUiContext({ includeTuiSim: true });
  const { formatUnitKindTag, computeTreeColumnLayout, resolveSceneGlyphs } = ctx.BootvineUI.sim;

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

test("tui-simulator.js classifyJournalLine and single-line failure panel parity", () => {
  const ctx = createWebUiContext({ includeTuiSim: true });
  const {
    classifyJournalLine,
    selectFailureTelling,
    computeFailurePanelHeight,
    computeFailureColumnWidths,
    buildFailureLines,
    computeHeightsShare,
  } = ctx.BootvineUI.sim;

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
  const { updateConfigField } = ctx.BootvineUI.stores.config;
  const { toastSignal } = ctx.BootvineUI.stores.app;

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
  const { draftConfigSignal } = ctx.BootvineUI.stores.config;
  ctx.BootvineUI.stores.app.updateUiPrefs({ lang: "en" });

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
  ctx.BootvineUI.stores.app.updateUiPrefs({ lang: "en" });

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
