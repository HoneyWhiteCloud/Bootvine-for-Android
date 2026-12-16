import "./styles/styles.css";
import "./styles/boot-report.css";
import "./styles/tui-simulator.css";
import "./styles/demo-banner.css";

import { h, render } from "preact";
import { AppShell } from "./components/AppShell";
import { runStartupSequence } from "./core/startup";

function bootstrap(): void {
  const appRoot = document.getElementById("app") || document.body;
  appRoot.textContent = "";
  render(h(AppShell, null), appRoot);
  void runStartupSequence();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
} else {
  bootstrap();
}
