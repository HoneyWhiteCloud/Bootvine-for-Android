import { CORE_REQUIRED_MANIFEST_FILES, MODULE_DIR } from "./constants";
import { execRootWithTimeout } from "./bridge";
import { t } from "./i18n";
import type {
  BuildInfoManifest,
  BuildNotice,
  BuildVerdictKind,
  CompatMeta,
} from "./types";

export const OFFICIAL_PUBLIC_MODULUS_HEX =
  "ee0474db019ba14c429b460581bb353fe49c2b9697d231a7122a7506eb560ff5" +
  "bda56ea31411ab944fa93a50f7033d2f28a13e21394ab0e6ad3e9a9012c75dd0" +
  "0d984867fd517f42098bdd11382acd240c70f1a14ee8fde23bed398168a04d42" +
  "170f2f31e7797e476d193eff17a22aad4d64b2cdd90235f79133f6b73d9fc64e" +
  "870a335d1dd21fdc3815b86173b0573e8676a2833fdfa362fe886e7d1167114c" +
  "db194c82f199667e62f72a1bf8b23f9e643459c0b397cb64d960d4b99181c74b" +
  "3ec8a17e3d049c79b3619c2c97af182036af4e717ea4ab875585d1c5228a300d" +
  "f614fafff79d1b8e38f9c093496df847621d8a527296fae1bd6503c4237d6bed";
const OFFICIAL_PUBLIC_EXP = 65537n;
const RSA_BLOCK_BYTES = 256;

// RFC 8017 Section 9.2 DER DigestInfo prefix for SHA-256 (19 bytes)
const SHA256_DER_PREFIX = new Uint8Array([
  0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01,
  0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00, 0x04, 0x20,
]);

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function sha256Bytes(msgBytes: Uint8Array): Uint8Array {
  const bitLen = msgBytes.length * 8;
  const padLen = (msgBytes.length + 9 + 63) & ~63;
  const buf = new Uint8Array(padLen);
  buf.set(msgBytes, 0);
  buf[msgBytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(padLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

export function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) {
      result = (result * b) % mod;
    }
    e >>= 1n;
    if (e > 0n) {
      b = (b * b) % mod;
    }
  }
  return result;
}

export function isHex64(val: unknown): val is string {
  return typeof val === "string" && /^[0-9a-f]{64}$/.test(val);
}

export function isSafeRelPath(rel: unknown): rel is string {
  return (
    typeof rel === "string" &&
    rel.length > 0 &&
    /^[A-Za-z0-9._/-]+$/.test(rel) &&
    !rel.startsWith("/") &&
    !rel.includes("..") &&
    !rel.includes("//")
  );
}

export function buildCanonicalBytes(info: BuildInfoManifest): Uint8Array {
  const sortedKeys = Object.keys(info.files).sort();
  const lines = [
    "bootvine-build-v1",
    `channel=${info.channel}`,
    `version=${info.version}`,
    `version_code=${info.versionCode}`,
    `commit=${info.commit}`,
    `bins=${info.bins.join(",")}`,
  ];
  for (const rel of sortedKeys) {
    lines.push(`file:${rel}=${info.files[rel]}`);
  }
  return new TextEncoder().encode(lines.join("\n"));
}

function encodeJsonAsciiString(val: string): string {
  return JSON.stringify(val).replace(
    /[\u007f-\uffff]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`
  );
}

export function buildCanonicalBuildInfoJs(info: BuildInfoManifest): string {
  const binsJson = `[${info.bins.map((h) => encodeJsonAsciiString(h)).join(",")}]`;
  const fileEntries = Object.keys(info.files)
    .sort()
    .map((rel) => `${encodeJsonAsciiString(rel)}:${encodeJsonAsciiString(info.files[rel])}`)
    .join(",");
  const payloadJson =
    `{"bins":${binsJson}` +
    `,"channel":${encodeJsonAsciiString(info.channel)}` +
    `,"commit":${encodeJsonAsciiString(info.commit)}` +
    `,"files":{${fileEntries}}` +
    `,"schema":${info.schema}` +
    `,"signature":${encodeJsonAsciiString(info.signature)}` +
    `,"version":${encodeJsonAsciiString(info.version)}` +
    `,"versionCode":${info.versionCode}}`;
  return `window.BootvineBuildInfo=${payloadJson};\n`;
}

export function expectedBuildInfoJsSha256(info: BuildInfoManifest): string {
  const bytes = sha256Bytes(new TextEncoder().encode(buildCanonicalBuildInfoJs(info)));
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export function extractBuildInfoJson(jsText: string): string | null {
  const trimmed = jsText.endsWith("\n") ? jsText.slice(0, -1) : jsText;
  let rawInner: string;
  if (trimmed.startsWith("window.BootvineBuildInfo=")) {
    const rest = trimmed.slice("window.BootvineBuildInfo=".length);
    if (!rest.endsWith(";")) return null;
    rawInner = rest.slice(0, -1);
  } else if (trimmed.startsWith("window.BootvineBuildInfo = Object.freeze(")) {
    const rest = trimmed.slice("window.BootvineBuildInfo = Object.freeze(".length);
    if (!rest.endsWith(");")) return null;
    rawInner = rest.slice(0, -2);
  } else {
    return null;
  }
  const jsonSlice = rawInner.trim();
  if (!jsonSlice.startsWith("{") || !jsonSlice.endsWith("}")) {
    return null;
  }
  return jsonSlice;
}

export function validateManifestShape(info: unknown): info is BuildInfoManifest {
  if (!info || typeof info !== "object") return false;
  const cand = info as Partial<BuildInfoManifest>;
  if (cand.schema !== 1) return false;
  if (
    typeof cand.channel !== "string" ||
    !["release", "prerelease", "ci", "local"].includes(cand.channel)
  ) {
    return false;
  }
  if (typeof cand.version !== "string" || !cand.version) return false;
  if (typeof cand.versionCode !== "number" || !Number.isInteger(cand.versionCode) || cand.versionCode <= 0) {
    return false;
  }
  if (typeof cand.commit !== "string" || !cand.commit) return false;
  if (!Array.isArray(cand.bins) || cand.bins.length === 0 || !cand.bins.every(isHex64)) {
    return false;
  }
  if (!cand.files || typeof cand.files !== "object") return false;
  const files = cand.files as Record<string, unknown>;
  const fileKeys = Object.keys(files);
  if (fileKeys.length < CORE_REQUIRED_MANIFEST_FILES.length) return false;
  for (const req of CORE_REQUIRED_MANIFEST_FILES) {
    if (!Object.prototype.hasOwnProperty.call(files, req)) {
      return false;
    }
  }
  for (const k of fileKeys) {
    if (!isSafeRelPath(k) || !isHex64(files[k])) return false;
  }
  if (typeof cand.signature !== "string" || !/^[0-9a-f]{512}$/.test(cand.signature)) {
    return false;
  }
  return true;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(hex.length / 2);
  const out = new Uint8Array(buf);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

let cachedWebCryptoSubtle: SubtleCrypto | null = null;
let cachedWebCryptoModulus = "";
let cachedWebCryptoKeyPromise: Promise<CryptoKey> | null = null;

function getWebCryptoPublicKey(subtle: SubtleCrypto, modulusHex: string): Promise<CryptoKey> {
  if (
    cachedWebCryptoSubtle === subtle &&
    cachedWebCryptoModulus === modulusHex &&
    cachedWebCryptoKeyPromise
  ) {
    return cachedWebCryptoKeyPromise;
  }
  const jwk: JsonWebKey = {
    kty: "RSA",
    n: bytesToBase64Url(hexToBytes(modulusHex)),
    e: "AQAB",
    alg: "RS256",
    ext: false,
  };
  cachedWebCryptoSubtle = subtle;
  cachedWebCryptoModulus = modulusHex;
  cachedWebCryptoKeyPromise = subtle
    .importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"])
    .catch((err) => {
      cachedWebCryptoSubtle = null;
      cachedWebCryptoModulus = "";
      cachedWebCryptoKeyPromise = null;
      throw err;
    });
  return cachedWebCryptoKeyPromise;
}

export function verifyManifestSignature(
  info: unknown,
  modulusHex: string = OFFICIAL_PUBLIC_MODULUS_HEX
): boolean {
  try {
    if (!validateManifestShape(info)) return false;

    const nBig = BigInt(`0x${modulusHex}`);
    const sBig = BigInt(`0x${info.signature}`);
    if (sBig <= 1n || sBig >= nBig) return false;

    const emBig = modPow(sBig, OFFICIAL_PUBLIC_EXP, nBig);
    const emHex = emBig.toString(16).padStart(RSA_BLOCK_BYTES * 2, "0");
    if (emHex.length !== RSA_BLOCK_BYTES * 2) return false;

    const em = new Uint8Array(RSA_BLOCK_BYTES);
    for (let i = 0; i < RSA_BLOCK_BYTES; i += 1) {
      em[i] = parseInt(emHex.slice(i * 2, i * 2 + 2), 16);
    }

    const digest = sha256Bytes(buildCanonicalBytes(info));
    const tLen = SHA256_DER_PREFIX.length + digest.length;
    const psEnd = RSA_BLOCK_BYTES - tLen - 1;
    if (psEnd < 11) return false;

    let diff = em[0] ^ 0x00;
    diff |= em[1] ^ 0x01;
    for (let i = 2; i < psEnd; i += 1) {
      diff |= em[i] ^ 0xff;
    }
    diff |= em[psEnd] ^ 0x00;
    const derStart = psEnd + 1;
    for (let i = 0; i < SHA256_DER_PREFIX.length; i += 1) {
      diff |= em[derStart + i] ^ SHA256_DER_PREFIX[i];
    }
    const hashStart = derStart + SHA256_DER_PREFIX.length;
    for (let i = 0; i < digest.length; i += 1) {
      diff |= em[hashStart + i] ^ digest[i];
    }
    return diff === 0;
  } catch {
    return false;
  }
}

export async function verifyManifestSignatureAsync(
  info: unknown,
  modulusHex: string = OFFICIAL_PUBLIC_MODULUS_HEX
): Promise<boolean> {
  if (!validateManifestShape(info)) return false;
  const cryptoObj =
    typeof globalThis !== "undefined" && globalThis.crypto
      ? globalThis.crypto
      : typeof window !== "undefined" && window.crypto
        ? window.crypto
        : null;
  const subtle = cryptoObj && cryptoObj.subtle ? cryptoObj.subtle : null;
  if (subtle && typeof subtle.importKey === "function" && typeof subtle.verify === "function") {
    try {
      const key = await getWebCryptoPublicKey(subtle, modulusHex);
      const sigBytes = hexToBytes(info.signature);
      const canonical = buildCanonicalBytes(info);
      const payload = new Uint8Array(canonical.byteLength);
      payload.set(canonical);
      return Boolean(await subtle.verify({ name: "RSASSA-PKCS1-v1_5" }, key, sigBytes, payload));
    } catch {
      return verifyManifestSignature(info, modulusHex);
    }
  }
  return verifyManifestSignature(info, modulusHex);
}

export function formatMetaLabel(info: Partial<BuildInfoManifest> | null | undefined): string {
  if (!info || typeof info !== "object") return "dev";
  const parts: string[] = [];
  const ver = typeof info.version === "string" ? info.version.trim() : "";
  const commit = typeof info.commit === "string" ? info.commit.trim() : "";
  if (ver) parts.push(ver);
  if (commit && commit !== "unknown") parts.push(commit);
  return parts.join(" · ") || "local";
}

const KIND_SEVERITY: Record<BuildVerdictKind, number> = {
  release: 0,
  prerelease: 1,
  ci: 2,
  unverified: 3,
  ci_unsigned: 4,
  local: 5,
  browser: 0,
};

export function classifyBuildStatus(
  info: Partial<BuildInfoManifest> | null | undefined,
  sigValid: boolean,
  liveOk: boolean
): BuildNotice {
  const meta = formatMetaLabel(info);
  const channel = info && typeof info.channel === "string" ? info.channel : "local";

  if (sigValid && liveOk) {
    if (channel === "release") {
      return { visible: false, kind: "release", meta };
    }
    if (channel === "prerelease") {
      return { visible: true, kind: "prerelease", meta };
    }
    if (channel === "ci") {
      return { visible: true, kind: "ci", meta };
    }
  }

  if (!sigValid && channel === "ci") {
    return { visible: true, kind: "ci_unsigned", meta };
  }
  return { visible: true, kind: "local", meta };
}

export function classifyNativeReportMeta(meta: CompatMeta | null | undefined): BuildNotice {
  if (!meta || typeof meta !== "object") {
    return { visible: true, kind: "local", meta: "local" };
  }
  const buildInfo = typeof window !== "undefined" ? window.BootvineBuildInfo : undefined;
  const label =
    [meta.module_version, meta.build_commit]
      .filter((x): x is string => typeof x === "string" && x.trim().length > 0 && x.trim() !== "unknown")
      .join(" · ") || formatMetaLabel(buildInfo);

  if (meta.build_official_sig === true && meta.build_integrity_ok === true) {
    if (meta.build_status === "release" && meta.build_channel === "release") {
      return { visible: false, kind: "release", meta: label };
    }
    if (meta.build_status === "prerelease") {
      return { visible: true, kind: "prerelease", meta: label };
    }
    if (meta.build_status === "ci") {
      return { visible: true, kind: "ci", meta: label };
    }
  }
  if (meta.build_official_sig === false && meta.build_status === "ci_unsigned") {
    return { visible: true, kind: "ci_unsigned", meta: label };
  }
  return { visible: true, kind: "local", meta: label };
}

export function pickStricterVerdict(
  a: BuildNotice | null,
  b: BuildNotice | null
): BuildNotice | null {
  if (!a) return b;
  if (!b) return a;
  const rankA = KIND_SEVERITY[a.kind] ?? 4;
  const rankB = KIND_SEVERITY[b.kind] ?? 4;
  if (rankB > rankA) {
    return {
      visible: b.visible,
      kind: b.kind,
      meta: b.meta && b.meta !== "local" ? b.meta : a.meta,
    };
  }
  return {
    visible: a.visible,
    kind: a.kind,
    meta: a.meta && a.meta !== "local" ? a.meta : b.meta,
  };
}

export async function verifyLiveFilesOnDisk(
  info: BuildInfoManifest
): Promise<{ status: "ok" | "mismatch" | "timeout" }> {
  const fileKeys = Object.keys(info.files).filter(isSafeRelPath).sort();
  const quotedTargets = [
    "'bin/bootvine-android'",
    "'webroot/js/build-info.js'",
    ...fileKeys.map((p) => `'${p}'`),
  ].join(" ");
  const cmd =
    `cd "${MODULE_DIR}" 2>/dev/null || exit 2; ` +
    `(command -v sha256sum >/dev/null 2>&1 && sha256sum -- ${quotedTargets}) || ` +
    `(/system/bin/sha256sum -- ${quotedTargets})`;

  const res = await execRootWithTimeout(cmd, 3500);
  if (res.errno === 124) {
    return { status: "timeout" };
  }
  if (res.errno === 0 && res.stdout) {
    const observed = new Map<string, string>();
    for (const rawLine of res.stdout.split(/\r?\n/)) {
      const m = rawLine.trim().match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
      if (m) {
        observed.set(m[2].trim().replace(/^\.\//, ""), m[1].toLowerCase());
      }
    }
    const liveBinHash = observed.get("bin/bootvine-android");
    const liveBuildInfoHash = observed.get("webroot/js/build-info.js");
    if (
      liveBinHash &&
      info.bins.includes(liveBinHash) &&
      liveBuildInfoHash === expectedBuildInfoJsSha256(info)
    ) {
      const allMatch = fileKeys.every((rel) => observed.get(rel) === info.files[rel]);
      if (allMatch) return { status: "ok" };
    }
  }
  return { status: "mismatch" };
}

export interface BuildVerifyControllerDeps {
  getIsNativeBridge: () => boolean;
  getBuildNotice: () => BuildNotice | null;
  setBuildNotice: (notice: BuildNotice | null) => void;
  getDismissed: () => boolean;
  setDismissed: (dismissed: boolean) => void;
  recordDiagEvent: (msg: string) => void;
  onSyncStickyColumns?: () => void;
}

export interface BuildVerifyController {
  verifyManifestSignature: (info: unknown, modulusHex?: string) => boolean;
  verifyManifestSignatureAsync: (info: unknown, modulusHex?: string) => Promise<boolean>;
  classifyBuildStatus: typeof classifyBuildStatus;
  classifyNativeReportMeta: typeof classifyNativeReportMeta;
  evaluateInitialSync: () => void;
  verifyLiveAndRefresh: () => Promise<void>;
  reconcileWithNativeMeta: (meta: CompatMeta | null | undefined) => void;
  renderBanner: () => void;
  dismissBanner: () => void;
  syncBannerOffset: () => number;
}

export function createBuildVerifyController(
  deps: BuildVerifyControllerDeps
): BuildVerifyController {
  let jsVerdict: BuildNotice | null = null;
  let nativeVerdict: BuildNotice | null = null;

  let bannerResizeObserver: ResizeObserver | null = null;
  let lastBannerOffsetPx = -1;
  let bannerTransitionRestoreHandle = 0;
  let bannerTransitionRestoreUsesRaf = false;
  let bannerTransitionLockedPanels: HTMLElement[] = [];
  let bannerCloseTimer = 0;
  let bannerCloseTransitionHandler: ((event: TransitionEvent) => void) | null = null;

  let liveVerifyDone = false;
  let liveVerifyInFlight = false;
  let liveVerifyTimeouts = 0;
  let jsSignatureVerified = false;
  let nativeIntegrityConfirmed = false;
  let timedOutExhausted = false;
  const LIVE_VERIFY_MAX_TIMEOUT_RETRIES = 3;
  const LIVE_VERIFY_RETRY_DELAY_MS = 4000;

  function clearBannerTransitionLock() {
    if (bannerTransitionRestoreHandle) {
      if (bannerTransitionRestoreUsesRaf && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(bannerTransitionRestoreHandle);
      } else {
        clearTimeout(bannerTransitionRestoreHandle);
      }
      bannerTransitionRestoreHandle = 0;
      bannerTransitionRestoreUsesRaf = false;
    }
    for (let i = 0; i < bannerTransitionLockedPanels.length; i += 1) {
      bannerTransitionLockedPanels[i].classList.remove("no-banner-offset-transition");
    }
    bannerTransitionLockedPanels = [];
  }

  function scheduleBannerTransitionRestore(panels: HTMLElement[]) {
    bannerTransitionLockedPanels = panels.slice();
    const restore = () => {
      bannerTransitionRestoreHandle = 0;
      bannerTransitionRestoreUsesRaf = false;
      for (let i = 0; i < bannerTransitionLockedPanels.length; i += 1) {
        bannerTransitionLockedPanels[i].classList.remove("no-banner-offset-transition");
      }
      bannerTransitionLockedPanels = [];
    };
    if (typeof window.requestAnimationFrame === "function") {
      bannerTransitionRestoreUsesRaf = true;
      bannerTransitionRestoreHandle = window.requestAnimationFrame(restore);
    } else {
      bannerTransitionRestoreUsesRaf = false;
      bannerTransitionRestoreHandle = window.setTimeout(restore, 0);
    }
  }

  function ensureBannerObserver() {
    if (bannerResizeObserver || typeof ResizeObserver !== "function") return;
    const stack = document.getElementById("topBannerStack");
    if (!stack) return;
    bannerResizeObserver = new ResizeObserver(() => {
      syncBannerOffset();
    });
    bannerResizeObserver.observe(stack);
  }

  function cancelPendingBannerClose(banner: HTMLElement | null) {
    if (bannerCloseTimer) {
      clearTimeout(bannerCloseTimer);
      bannerCloseTimer = 0;
    }
    if (banner && bannerCloseTransitionHandler) {
      banner.removeEventListener("transitionend", bannerCloseTransitionHandler);
      bannerCloseTransitionHandler = null;
    }
    if (banner) {
      banner.classList.remove("is-closing");
    }
  }

  function syncBannerOffset(): number {
    if (typeof document === "undefined") return 0;
    const stack = document.getElementById("topBannerStack");
    if (!stack) return 0;
    ensureBannerObserver();

    let hasVisible = false;
    for (const child of stack.children) {
      if (!child.classList.contains("hidden")) {
        hasVisible = true;
        break;
      }
    }
    stack.classList.toggle("is-empty", !hasVisible);

    const rectH = hasVisible ? Math.ceil(stack.getBoundingClientRect().height) : 0;
    const nextPx = hasVisible ? rectH : 0;
    if (nextPx !== lastBannerOffsetPx) {
      const prevPx = lastBannerOffsetPx;
      lastBannerOffsetPx = nextPx;
      const delta = prevPx >= 0 ? nextPx - prevPx : 0;
      const compensated: Array<{ panel: HTMLElement; targetScrollTop: number }> = [];

      if (delta !== 0 && typeof document.querySelectorAll === "function") {
        clearBannerTransitionLock();
        const panels = document.querySelectorAll(".tab-view");
        for (let i = 0; i < panels.length; i += 1) {
          const panel = panels[i] as HTMLElement | null;
          if (panel && typeof panel.scrollTop === "number" && panel.scrollTop > 0) {
            const targetScrollTop = Math.max(0, panel.scrollTop + delta);
            if (panel.classList && typeof panel.classList.add === "function") {
              panel.classList.add("no-banner-offset-transition");
            }
            compensated.push({ panel, targetScrollTop });
          }
        }
      }

      if (document.documentElement && document.documentElement.style) {
        document.documentElement.style.setProperty("--banner-offset", `${nextPx}px`);
      }

      if (compensated.length > 0) {
        const locked: HTMLElement[] = [];
        for (let i = 0; i < compensated.length; i += 1) {
          const item = compensated[i];
          // Flush style/layout before writing scrollTop so padding-top updates in the same frame.
          void item.panel.offsetTop;
          item.panel.scrollTop = item.targetScrollTop;
          locked.push(item.panel);
        }
        scheduleBannerTransitionRestore(locked);
      }

      if (deps.onSyncStickyColumns) {
        deps.onSyncStickyColumns();
      }
    }
    return nextPx;
  }

  function renderBanner(): void {
    if (typeof document === "undefined") return;
    const banner = document.getElementById("buildNoticeBanner");
    const textEl = document.getElementById("buildNoticeText");
    if (!banner || !textEl) return;

    const closeBtn = document.getElementById("btnBuildNoticeClose");
    if (closeBtn) {
      const closeLabel = t("build_notice_close");
      closeBtn.setAttribute("aria-label", closeLabel);
      closeBtn.title = closeLabel;
    }

    const notice = deps.getBuildNotice();
    const dismissed = deps.getDismissed();
    if (!notice || !notice.visible || dismissed) {
      if (!notice || !notice.visible) {
        banner.removeAttribute("data-kind");
      }
      if (banner.classList.contains("is-closing") && dismissed) {
        return;
      }
      cancelPendingBannerClose(banner);
      banner.classList.add("hidden");
      syncBannerOffset();
      return;
    }

    let i18nKey = "build_notice_local";
    if (notice.kind === "ci") i18nKey = "build_notice_ci";
    else if (notice.kind === "ci_unsigned") i18nKey = "build_notice_ci_unsigned";
    else if (notice.kind === "prerelease") i18nKey = "build_notice_prerelease";
    else if (notice.kind === "unverified") i18nKey = "build_notice_unverified";

    cancelPendingBannerClose(banner);
    banner.dataset.kind = notice.kind;
    textEl.textContent = t(i18nKey, { meta: notice.meta || "local" });
    banner.classList.remove("hidden");
    syncBannerOffset();
  }

  function dismissBanner(): void {
    deps.setDismissed(true);
    if (typeof document === "undefined") return;
    const banner = document.getElementById("buildNoticeBanner");
    if (!banner || banner.classList.contains("hidden")) {
      renderBanner();
      return;
    }
    if (banner.classList.contains("is-closing")) return;

    const prefersReducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) {
      cancelPendingBannerClose(banner);
      banner.classList.add("hidden");
      syncBannerOffset();
      return;
    }

    const finishClose = () => {
      cancelPendingBannerClose(banner);
      banner.classList.add("hidden");
      syncBannerOffset();
    };

    bannerCloseTransitionHandler = (event: TransitionEvent) => {
      if (event.target !== banner) return;
      if (event.propertyName !== "opacity" && event.propertyName !== "transform") return;
      finishClose();
    };
    banner.addEventListener("transitionend", bannerCloseTransitionHandler);
    bannerCloseTimer = window.setTimeout(finishClose, 260);
    banner.classList.add("is-closing");
  }

  function syncCombinedVerdict() {
    if (!deps.getIsNativeBridge()) return;
    deps.setBuildNotice(pickStricterVerdict(jsVerdict, nativeVerdict));
    renderBanner();
  }

  function evaluateInitialSync(): void {
    if (__ENABLE_BROWSER_DEMO__) {
      const search =
        typeof window !== "undefined" && window.location ? window.location.search : "";
      const demoPreviewKind = new URLSearchParams(search).get("preview_build_banner");
      if (
        demoPreviewKind &&
        (demoPreviewKind === "ci" ||
          demoPreviewKind === "ci_unsigned" ||
          demoPreviewKind === "prerelease" ||
          demoPreviewKind === "local")
      ) {
        deps.setBuildNotice({
          visible: true,
          kind: demoPreviewKind,
          meta: formatMetaLabel(typeof window !== "undefined" ? window.BootvineBuildInfo : undefined),
        });
        renderBanner();
        return;
      }
    }

    if (!deps.getIsNativeBridge()) {
      deps.setBuildNotice({ visible: false, kind: "browser", meta: "" });
      renderBanner();
      return;
    }

    const info = (typeof window !== "undefined" ? window.BootvineBuildInfo : undefined) || null;
    const sigValid = verifyManifestSignature(info);
    jsVerdict = classifyBuildStatus(info, sigValid, true);
    syncCombinedVerdict();
  }

  async function runLiveVerify(): Promise<void> {
    const info = (typeof window !== "undefined" ? window.BootvineBuildInfo : undefined) || null;
    const sigValid = await verifyManifestSignatureAsync(info);
    jsSignatureVerified = sigValid;
    if (!sigValid || !validateManifestShape(info)) {
      liveVerifyDone = true;
      jsVerdict = classifyBuildStatus(info, false, false);
      syncCombinedVerdict();
      deps.recordDiagEvent(`build provenance: unofficial/local (channel=${info?.channel || "none"})`);
      return;
    }

    const diskRes = await verifyLiveFilesOnDisk(info);
    if (diskRes.status === "timeout") {
      // Transient startup contention (slow flash / busy root shell): retry up to
      // LIVE_VERIFY_MAX_TIMEOUT_RETRIES times, and if all retries time out without
      // native Rust confirmation of live integrity, explicitly degrade to "unverified"
      // rather than silently keeping an unconfirmed "release" status.
      liveVerifyTimeouts += 1;
      deps.recordDiagEvent(`build provenance: sha256sum timed out (attempt ${liveVerifyTimeouts})`);
      if (liveVerifyTimeouts < LIVE_VERIFY_MAX_TIMEOUT_RETRIES) {
        window.setTimeout(() => {
          void verifyLiveAndRefresh();
        }, LIVE_VERIFY_RETRY_DELAY_MS);
      } else {
        liveVerifyTimeouts = 0;
        timedOutExhausted = true;
        if (!nativeIntegrityConfirmed) {
          jsVerdict = {
            visible: true,
            kind: "unverified",
            meta: formatMetaLabel(info),
          };
          syncCombinedVerdict();
          deps.recordDiagEvent(
            "build provenance: sha256sum exhausted retries without native confirmation; showing unverified notice"
          );
        }
      }
      return;
    }
    liveVerifyDone = true;
    liveVerifyTimeouts = 0;
    timedOutExhausted = false;
    const liveOk = diskRes.status === "ok";

    jsVerdict = classifyBuildStatus(info, sigValid, liveOk);
    syncCombinedVerdict();
    deps.recordDiagEvent(`build provenance: channel=${info.channel}, sig=ok, liveIntegrity=${liveOk}`);
  }

  async function verifyLiveAndRefresh(): Promise<void> {
    if (!deps.getIsNativeBridge() || liveVerifyDone || liveVerifyInFlight) return;
    liveVerifyInFlight = true;
    try {
      await runLiveVerify();
    } finally {
      liveVerifyInFlight = false;
    }
  }

  function reconcileWithNativeMeta(meta: CompatMeta | null | undefined): void {
    if (!deps.getIsNativeBridge()) return;
    nativeIntegrityConfirmed = Boolean(
      meta && meta.build_official_sig === true && meta.build_integrity_ok === true
    );
    nativeVerdict = classifyNativeReportMeta(meta);
    if (timedOutExhausted && nativeIntegrityConfirmed && jsVerdict?.kind === "unverified") {
      const info = (typeof window !== "undefined" ? window.BootvineBuildInfo : undefined) || null;
      jsVerdict = classifyBuildStatus(
        info,
        jsSignatureVerified || verifyManifestSignature(info),
        true
      );
    }
    syncCombinedVerdict();
  }

  return {
    verifyManifestSignature: (info, modulusHex) => verifyManifestSignature(info, modulusHex),
    verifyManifestSignatureAsync: (info, modulusHex) =>
      verifyManifestSignatureAsync(info, modulusHex),
    classifyBuildStatus,
    classifyNativeReportMeta,
    evaluateInitialSync,
    verifyLiveAndRefresh,
    reconcileWithNativeMeta,
    renderBanner,
    dismissBanner,
    syncBannerOffset,
  };
}
