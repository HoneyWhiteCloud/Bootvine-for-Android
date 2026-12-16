import { computed, signal } from "@preact/signals";
import { EN_DICT } from "./locales/en";
import { type I18nKey, ZH_CN_DICT } from "./locales/zh-CN";
import { ZH_TW_DICT } from "./locales/zh-TW";
import type { LangCode, LangPref } from "./types";

export type { I18nKey };
export type I18nDict = Record<string, string>;
export type BootvineI18nMap = Record<LangCode, I18nDict>;

export const BOOTVINE_I18N: BootvineI18NType = {
  "zh-CN": { ...ZH_CN_DICT },
  "zh-TW": { ...ZH_TW_DICT },
  en: { ...EN_DICT },
};
type BootvineI18NType = BootvineI18nMap;

if (__ENABLE_BROWSER_DEMO__) {
  Object.assign(BOOTVINE_I18N["zh-CN"], {
    demo_banner:
      "当前为浏览器预览模式；在 KernelSU / BakaSU / APatch / MMRL 中打开将自动读取真机环境与莫奈壁纸配色。",
    toast_demo_preview: "浏览器预览模式：请在手机管理器中体验真机全屏回放",
  });
  Object.assign(BOOTVINE_I18N["zh-TW"], {
    demo_banner:
      "目前為瀏覽器預覽模式；在 KernelSU / BakaSU / APatch / MMRL 中開啟將自動讀取實機環境與莫奈桌布配色。",
    toast_demo_preview: "瀏覽器預覽模式：請在手機管理器中體驗實機全螢幕回放",
  });
  Object.assign(BOOTVINE_I18N.en, {
    demo_banner:
      "Browser preview mode; open inside KernelSU / BakaSU / APatch / MMRL to connect live root probes and Monet wallpaper colors.",
    toast_demo_preview: "Browser demo mode: run inside manager app on device for live Surface preview",
  });
}

export function mapTagToLang(tag: unknown): LangCode | null {
  const lower = String(tag || "").trim().toLowerCase();
  if (!lower) return null;
  if (
    lower.includes("hant") ||
    lower.includes("zh-tw") ||
    lower.includes("zh_tw") ||
    lower.includes("zh-hk") ||
    lower.includes("zh_hk") ||
    lower.includes("zh-mo") ||
    lower.includes("zh_mo")
  ) {
    return "zh-TW";
  }
  if (lower.startsWith("zh")) return "zh-CN";
  return "en";
}

export const langPrefSignal = signal<LangPref>("auto");
export const detectedLangSignal = signal<string>("");

export const langSignal = computed<LangCode>(() => {
  const pref = langPrefSignal.value;
  if (pref && pref !== "auto") {
    return pref;
  }
  const detected = detectedLangSignal.value;
  if (detected) {
    const fromDevice = mapTagToLang(detected);
    if (fromDevice) return fromDevice;
  }
  if (typeof navigator !== "undefined") {
    const navList = navigator.languages || [navigator.language || "zh-CN"];
    for (const entry of navList) {
      const resolved = mapTagToLang(entry);
      if (resolved) return resolved;
    }
  }
  return "zh-CN";
});

export function activeLang(): LangCode {
  return langSignal.value;
}

export function t(key: string, vars: Record<string, string | number> = {}): string {
  const lang = langSignal.value;
  const dict = BOOTVINE_I18N[lang] || BOOTVINE_I18N["zh-CN"];
  let str = dict[key] ?? BOOTVINE_I18N["zh-CN"][key] ?? key;
  for (const [k, v] of Object.entries(vars)) {
    const escapedKey = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    str = str.replace(new RegExp(`\\{${escapedKey}\\}`, "g"), () => String(v));
  }
  return str;
}
