import "./styles/styles.css";
import "./styles/boot-report.css";
import "./styles/tui-simulator.css";
import "./styles/demo-banner.css";

import { h, render } from "preact";
import { AppShell } from "./components/AppShell";
import { runStartupSequence } from "./core/startup";
import { bindLegacyConfigTabs } from "./legacy/app.js";
import { mountCompatBridge } from "./legacy/mount-compat";
import { registerNavigation } from "./legacy/navigation.js";
import { registerTuiSimulator } from "./legacy/tui-simulator.js";

function bootstrap(): void {
  mountCompatBridge();
  registerNavigation();
  registerTuiSimulator();

  const appRoot = document.getElementById("app") || document.body;
  appRoot.textContent = "";
  render(h(AppShell, null), appRoot);

  bindLegacyConfigTabs();
  void runStartupSequence();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
} else {
  bootstrap();
}
