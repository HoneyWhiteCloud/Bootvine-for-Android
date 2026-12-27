import { useCallback, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Md3Modal } from "../components/Md3Modal";
import { langSignal, t } from "../core/i18n";
import {
  closeSaveLogModal,
  DEFAULT_SAVE_DIR,
  listSaveSubdirectories,
  normalizeSaveDir,
  SAVE_DIR_PREF_KEY,
  saveDiagnosticLogToPath,
  saveLogBusySignal,
  saveLogModalStateSignal,
} from "../core/logs-service";

const QUICK_DIRS = [
  { dir: "/sdcard/Download", label: "Download", i18nKey: "" },
  { dir: "/sdcard/Documents", label: "Documents", i18nKey: "" },
  { dir: "/sdcard", label: "", i18nKey: "save_dir_root" },
] as const;

export function SavePathModal() {
  void langSignal.value;
  const modalState = saveLogModalStateSignal.value;
  const isBusy = saveLogBusySignal.value;

  const [currentDir, setCurrentDir] = useState(DEFAULT_SAVE_DIR);
  const [folders, setFolders] = useState<string[]>([]);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [fileName, setFileName] = useState("");
  const loadSeqRef = useRef(0);

  const loadDirectory = useCallback(async (dir: string) => {
    const normalized = normalizeSaveDir(dir);
    setCurrentDir(normalized);
    setLoadingFolders(true);
    setFolders([]);
    const seq = (loadSeqRef.current += 1);
    const entries = await listSaveSubdirectories(normalized);
    if (seq !== loadSeqRef.current) return;
    setFolders(entries);
    setLoadingFolders(false);
  }, []);

  useLayoutEffect(() => {
    if (!modalState.open) return;
    setFileName(modalState.defaultFileName);
    let initialDir = DEFAULT_SAVE_DIR;
    try {
      if (typeof localStorage !== "undefined") {
        initialDir = normalizeSaveDir(localStorage.getItem(SAVE_DIR_PREF_KEY) || DEFAULT_SAVE_DIR);
      }
    } catch {
      initialDir = DEFAULT_SAVE_DIR;
    }
    void loadDirectory(initialDir);
    return () => { loadSeqRef.current += 1; };
  }, [modalState.open, modalState.defaultFileName, loadDirectory]);

  const handleConfirm = () => {
    void saveDiagnosticLogToPath(currentDir, fileName);
  };

  return (
    <Md3Modal
      id="saveLogModal"
      open={modalState.open}
      onClose={closeSaveLogModal}
      labelledBy="saveModalTitle"
      triggerEl={modalState.triggerEl}
    >
      <div class="save-modal-head">
        <div class="save-modal-title-wrap">
          <svg
            class="md-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
          </svg>
          <h3 class="save-modal-title" id="saveModalTitle">
            {t("save_modal_title")}
          </h3>
        </div>
        <button
          type="button"
          class="md-icon-btn"
          id="btnSaveModalClose"
          aria-label={t("btn_close")}
          onClick={closeSaveLogModal}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      <div class="save-quick-dirs" id="saveQuickDirs">
        {QUICK_DIRS.map((chip) => (
          <button
            key={chip.dir}
            type="button"
            class={currentDir === chip.dir ? "save-dir-chip active" : "save-dir-chip"}
            data-dir={chip.dir}
            onClick={() => {
              void loadDirectory(chip.dir);
            }}
          >
            {chip.i18nKey ? t(chip.i18nKey) : chip.label}
          </button>
        ))}
      </div>

      <div class="save-path-bar">
        <button
          type="button"
          class="save-up-btn"
          id="btnSaveDirUp"
          disabled={currentDir === "/sdcard"}
          onClick={() => {
            if (currentDir === "/sdcard") return;
            const parent = currentDir.slice(0, currentDir.lastIndexOf("/")) || "/sdcard";
            void loadDirectory(parent);
          }}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.1"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
          <span>{t("save_dir_up")}</span>
        </button>
        <code class="save-current-path" id="saveCurrentPath">
          {currentDir}
        </code>
      </div>

      <div class="save-dir-list" id="saveDirList" role="group" tabIndex={-1} aria-busy={loadingFolders}>
        {loadingFolders ? (
          <div class="save-dir-empty">{t("save_dir_loading")}</div>
        ) : folders.length === 0 ? (
          <div class="save-dir-empty">{t("save_dir_empty")}</div>
        ) : (
          folders.map((name) => (
            <button
              key={name}
              type="button"
              class="save-dir-item"
              onClick={(e) => {
                // The current row disappears as soon as the next directory starts loading.
                e.currentTarget.parentElement?.focus({ preventScroll: true });
                void loadDirectory(`${currentDir}/${name}`);
              }}
            >
              <svg
                class="dir-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
              </svg>
              <span class="dir-name">{name}</span>
              <svg
                class="dir-chevron"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>
          ))
        )}
      </div>

      <div class="save-filename-field">
        <label htmlFor="saveFileNameInput">{t("save_label_filename")}</label>
        <input
          type="text"
          class="md-input"
          id="saveFileNameInput"
          spellcheck={false}
          autoComplete="off"
          value={fileName}
          onInput={(e) => setFileName(e.currentTarget.value)}
        />
      </div>

      <div class="save-modal-actions">
        <button
          type="button"
          class="md-btn md-btn-tonal"
          id="btnSaveModalCancel"
          onClick={closeSaveLogModal}
        >
          {t("btn_cancel")}
        </button>
        <button
          type="button"
          class="md-btn md-btn-filled"
          id="btnSaveModalConfirm"
          disabled={isBusy}
          onClick={handleConfirm}
        >
          <svg
            class="md-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.1"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M20 6 9 17l-5-5" />
          </svg>
          <span>{t("btn_save_here")}</span>
        </button>
      </div>
    </Md3Modal>
  );
}
