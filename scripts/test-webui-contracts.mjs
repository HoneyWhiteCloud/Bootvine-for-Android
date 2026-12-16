import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { generateKeyPairSync, sign as cryptoSign, webcrypto } from "node:crypto";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
const WEBROOT_DIR = path.join(REPO_ROOT, "packaging", "ksu-module", "webroot");

const BRIDGE_SRC = fs.readFileSync(path.join(WEBROOT_DIR, "js", "bridge.js"), "utf8");
const BUILD_VERIFY_SRC = fs.readFileSync(path.join(WEBROOT_DIR, "js", "build-verify.js"), "utf8");
const TUI_SIMULATOR_SRC = fs.readFileSync(path.join(WEBROOT_DIR, "js", "tui-simulator.js"), "utf8");

function createWebUiContext({
  cryptoImpl = webcrypto,
  buildVerifyOverride = BUILD_VERIFY_SRC,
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
    RegExp,
    JSON,
    Promise,
    Error,
    BigInt,
    Uint8Array,
    Uint32Array,
    DataView,
    TextEncoder,
    TextDecoder,
    btoa: (str) => Buffer.from(str, "binary").toString("base64"),
    atob: (b64) => Buffer.from(b64, "base64").toString("binary"),
    parseInt,
    setTimeout,
    clearTimeout,
    navigator: { languages: ["en-US"], language: "en-US" },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    document: documentImpl || {
      getElementById: () => null,
      documentElement: null,
    },
    BOOTVINE_I18N: {
      "zh-CN": {},
      "en": {},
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
  vm.runInContext(BRIDGE_SRC, sandbox, { filename: "bridge.js" });
  vm.runInContext(buildVerifyOverride, sandbox, { filename: "build-verify.js" });
  if (includeTuiSim) {
    vm.runInContext(TUI_SIMULATOR_SRC, sandbox, { filename: "tui-simulator.js" });
  }
  return sandbox;
}

function makeSampleManifest({ channel = "release", version = "v0.3.1", versionCode = 310, commit = "abc1234" } = {}) {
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
      "webroot/i18n.js": digestB,
      "webroot/index.html": digestB,
      "webroot/js/bridge.js": digestB,
      "webroot/js/build-verify.js": digestB,
      "webroot/js/navigation.js": digestB,
      "webroot/styles.css": digestB,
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

test("bridge.js extractColorsTomlSections preserves [colors] tables while ignoring multiline strings", () => {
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

  assert.equal(extractColorsTomlSections("[timing]\nkeep-final-frame-for = \"2s\"\n"), "");

  const quotedColors = extractColorsTomlSections('["colors".custom]\naccent = "#fff"\n[display]\nfps = 60\n');
  assert.equal(quotedColors, '["colors".custom]\naccent = "#fff"');
});

test("bridge.js serializeConfigToToml round-trips defaults, clamps bounds, escapes strings, and retains [colors]", () => {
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

test("build-verify.js rejects unsigned/forged manifests and classifies build statuses accurately", async () => {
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
    { ...classifyBuildStatus({ channel: "prerelease", version: "v1.0.0-rc.1", commit: "abc" }, true, true) },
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

test("build-verify.js WebCrypto fast path and BigInt fallback both verify valid RSA-2048 signatures and reject tampering", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicExponent: 0x10001,
  });
  const pubJwk = publicKey.export({ format: "jwk" });
  const testModulusHex = Buffer.from(pubJwk.n, "base64url").toString("hex");
  assert.equal(testModulusHex.length, 512);

  const patchedBuildVerify = BUILD_VERIFY_SRC.replace(
    /const OFFICIAL_PUBLIC_MODULUS_HEX =\s*[\s\S]*?;/,
    `const OFFICIAL_PUBLIC_MODULUS_HEX = "${testModulusHex}";`
  );
  assert.ok(patchedBuildVerify.includes(testModulusHex), "modulus patched in test VM");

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
  const webCryptoCtx = createWebUiContext({
    cryptoImpl: webcrypto,
    buildVerifyOverride: patchedBuildVerify,
  });
  assert.equal(webCryptoCtx.BootvineUI.buildVerify.verifyManifestSignature(validManifest), true);
  assert.equal(webCryptoCtx.BootvineUI.buildVerify.verifyManifestSignature(tamperedManifest), false);
  assert.equal(webCryptoCtx.BootvineUI.buildVerify.verifyManifestSignature(tamperedSig), false);
  assert.equal(await webCryptoCtx.BootvineUI.buildVerify.verifyManifestSignatureAsync(validManifest), true);
  assert.equal(await webCryptoCtx.BootvineUI.buildVerify.verifyManifestSignatureAsync(tamperedManifest), false);
  assert.equal(await webCryptoCtx.BootvineUI.buildVerify.verifyManifestSignatureAsync(tamperedSig), false);

  // 2. Fallback when crypto.subtle is unavailable (non-secure context / legacy WebView)
  const noSubtleCtx = createWebUiContext({
    cryptoImpl: {},
    buildVerifyOverride: patchedBuildVerify,
  });
  assert.equal(await noSubtleCtx.BootvineUI.buildVerify.verifyManifestSignatureAsync(validManifest), true);
  assert.equal(await noSubtleCtx.BootvineUI.buildVerify.verifyManifestSignatureAsync(tamperedManifest), false);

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
    buildVerifyOverride: patchedBuildVerify,
  });
  assert.equal(await throwingSubtleCtx.BootvineUI.buildVerify.verifyManifestSignatureAsync(validManifest), true);
  assert.equal(await throwingSubtleCtx.BootvineUI.buildVerify.verifyManifestSignatureAsync(tamperedSig), false);
});

test("build-verify.js compensates scrolled .tab-view panels when banner collapses or expands", () => {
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
    classList: makeClassList("buildNoticeBanner"),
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
