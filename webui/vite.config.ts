import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const CONFIG_DIR = path.dirname(fileURLToPath(import.meta.url));
const MODULE_PROP_PATH = path.resolve(CONFIG_DIR, "../packaging/ksu-module/module.prop");

function readModuleVersion(): string {
  try {
    const raw = fs.readFileSync(MODULE_PROP_PATH, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^version=(.+)$/);
      if (m && m[1]) {
        const cleaned = m[1].replace(/\r/g, "").trim();
        if (cleaned) return cleaned;
      }
    }
  } catch {
    // Fallback when building standalone without packaging/ksu-module/module.prop
  }
  return "v0.0.0-dev";
}

const stripEnv = String(process.env.STRIP_WEBUI_DEMO ?? "").trim().toLowerCase();
const stripDemo = stripEnv === "1" || stripEnv === "true";
const enableBrowserDemo = !stripDemo;
const moduleVersion = readModuleVersion();

function finalizeHtml(html: string): string {
  let out = html.replace(
    /(<span[^>]*\bid="moduleVersionPill"[^>]*>)[^<]*(<\/span>)/,
    `$1${moduleVersion}$2`
  );

  // Strip crossorigin attributes so offline KernelSU/APatch/MMRL WebViews never reject local assets.
  out = out.replace(/\s+crossorigin(?:="[^"]*")?/gi, "");

  // Convert bundled Vite module tag to classic deferred script for file:// & custom MIME handler compatibility.
  out = out.replace(
    /<script\b[^>]*\bsrc=(["'])\.\/app\.js\1[^>]*>\s*<\/script>/gi,
    '<script defer src="./app.js"></script>'
  );

  // Ensure external runtime build-info.js is loaded immediately before the bundled entry script.
  if (!out.includes('src="./js/build-info.js"')) {
    if (out.includes('<script defer src="./app.js"></script>')) {
      out = out.replace(
        '<script defer src="./app.js"></script>',
        '<script src="./js/build-info.js"></script>\n  <script defer src="./app.js"></script>'
      );
    } else {
      out = out.replace(
        /<script\s+type="module"(?=[\s>])/,
        '<script src="./js/build-info.js"></script>\n  <script type="module"'
      );
    }
  }

  if (stripDemo) {
    out = out.replace(/<!--(?!\[if)[\s\S]*?-->/g, "");
  }
  return out;
}

function bootvineWebUiPlugin(): Plugin {
  return {
    name: "bootvine-webui-build",
    enforce: "post",
    load(id) {
      if (stripDemo && id.replace(/\\/g, "/").endsWith("/styles/demo-banner.css")) {
        return "";
      }
      return null;
    },
    transformIndexHtml: {
      order: "post",
      handler(html) {
        return finalizeHtml(html);
      },
    },
    generateBundle(_options, bundle) {
      const htmlAsset = bundle["index.html"];
      if (htmlAsset && htmlAsset.type === "asset" && typeof htmlAsset.source === "string") {
        htmlAsset.source = finalizeHtml(htmlAsset.source);
      }
    },
  };
}

export default defineConfig({
  base: "./",
  define: {
    __ENABLE_BROWSER_DEMO__: JSON.stringify(enableBrowserDemo),
    __BOOTVINE_MODULE_VERSION__: JSON.stringify(moduleVersion),
  },
  esbuild: {
    jsx: "automatic",
    jsxImportSource: "preact",
    legalComments: "none",
  },
  build: {
    target: "es2020",
    emptyOutDir: true,
    modulePreload: false,
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        format: "iife",
        name: "BootvineApp",
        entryFileNames: "app.js",
        chunkFileNames: "js/[name].js",
        assetFileNames: "assets/[name][extname]",
      },
    },
  },
  plugins: [bootvineWebUiPlugin()],
});
