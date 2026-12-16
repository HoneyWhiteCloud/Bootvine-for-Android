import "./styles/styles.css";
import "./styles/boot-report.css";
import "./styles/tui-simulator.css";
import "./styles/demo-banner.css";

import { registerLegacyApp } from "./legacy/app.js";
import { registerBootReport } from "./legacy/boot-report.js";
import { registerLogsExport } from "./legacy/logs-export.js";
import { mountCompatBridge } from "./legacy/mount-compat";
import { registerNavigation } from "./legacy/navigation.js";
import { registerTuiSimulator } from "./legacy/tui-simulator.js";

mountCompatBridge();
registerBootReport();
registerLogsExport();
registerNavigation();
registerTuiSimulator();
registerLegacyApp();
