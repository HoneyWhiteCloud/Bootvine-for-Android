import { createBuildVerifyController } from "../core/build-verify";
import {
  buildNoticeDismissedSignal,
  buildVerdictSignal,
  isNativeBridgeSignal,
  recordDiagEvent,
} from "./appStore";

export const buildVerifyController = createBuildVerifyController({
  getIsNativeBridge: () => isNativeBridgeSignal.peek(),
  getBuildNotice: () => buildVerdictSignal.peek(),
  setBuildNotice: (notice) => {
    buildVerdictSignal.value = notice;
  },
  getDismissed: () => buildNoticeDismissedSignal.peek(),
  setDismissed: (dismissed) => {
    buildNoticeDismissedSignal.value = dismissed;
  },
  recordDiagEvent,
  onSyncStickyColumns: () => {
    const win =
      typeof window !== "undefined"
        ? (window as unknown as {
            BootvineUI?: { sim?: { syncStickyColumns?: (force?: boolean) => void } };
          })
        : null;
    if (win?.BootvineUI?.sim && typeof win.BootvineUI.sim.syncStickyColumns === "function") {
      win.BootvineUI.sim.syncStickyColumns(false);
    }
  },
});
