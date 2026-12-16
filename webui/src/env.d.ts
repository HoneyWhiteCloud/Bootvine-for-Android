/// <reference types="vite/client" />

declare const __ENABLE_BROWSER_DEMO__: boolean;
declare const __BOOTVINE_MODULE_VERSION__: string;

interface KsuNativeBridge {
  exec(command: string, options?: string, callbackName?: string): unknown;
  toast?(message: string): void;
  fullScreen?(enabled: boolean): void;
  enableEdgeToEdge?(enabled: boolean): void;
  enableInsets?(enabled: boolean): void;
}

interface KsuDownloadBridge {
  save?(base64Content: string, fileName: string): void;
  openExternal?(url: string): void;
}

interface Window {
  ksu?: KsuNativeBridge;
  ksu_download?: KsuDownloadBridge;
  BootvineBuildInfo?: import("./core/types").BuildInfoManifest;
  BootvineUI?: Record<string, unknown>;
  BOOTVINE_I18N?: Record<string, Record<string, string>>;
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }) => Promise<{
    createWritable(): Promise<{
      write(data: string): Promise<void>;
      close(): Promise<void>;
    }>;
  }>;
  [key: `__bootvine_cb_${string}`]:
    | ((errno?: unknown, stdout?: unknown, stderr?: unknown) => void)
    | undefined;
}
