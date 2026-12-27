import { Fragment } from "preact";
import { useState } from "preact/hooks";
import {
  buildLocalizedSummaries,
  computeEffectiveTierForConfig,
  copyFeedbackReport,
  localizeCheckItem,
  sortCategoryChecks,
  tierLabel,
} from "../core/compat-helpers";
import { langSignal, t } from "../core/i18n";
import { rescanCompatibility } from "../core/startup";
import type { CompatCheck, CompatMeta, EditionMode } from "../core/types";
import { compatReportSignal, showToast } from "../state/appStore";
import {
  draftConfigSignal,
  isDirtyComputed,
  isProbingSignal,
  savedConfigSignal,
  updateConfigField,
} from "../state/configStore";

interface TierStepDef {
  id: string;
  edition: EditionMode;
  titleKey: string;
  descKey: string;
}

const TIER_STEPS: TierStepDef[] = [
  { id: "stepBasic", edition: "basic", titleKey: "step_basic_title", descKey: "step_basic_desc" },
  {
    id: "stepAdvanced",
    edition: "advanced",
    titleKey: "step_adv_title",
    descKey: "step_adv_desc",
  },
  { id: "stepFull", edition: "full", titleKey: "step_full_title", descKey: "step_full_desc" },
];

interface CheckCategoryCardProps {
  cardId: string;
  listId: string;
  countId: string;
  titleKey: string;
  category: "system" | "kernel" | "device";
  checks: readonly CompatCheck[];
  meta: CompatMeta;
}

function CheckCategoryCard({
  cardId,
  listId,
  countId,
  titleKey,
  category,
  checks,
  meta,
}: CheckCategoryCardProps) {
  const [userCollapsed, setUserCollapsed] = useState<boolean>(false);
  const { items, supportedCount, allSupported } = sortCategoryChecks(checks, category);
  const isCollapsed = allSupported && userCollapsed;

  const toggleCollapse = () => {
    if (!allSupported) return;
    setUserCollapsed((prev) => !prev);
  };

  const cardClass = [
    "md-card check-cat-card",
    allSupported ? "is-collapsible" : "",
    isCollapsed ? "is-collapsed" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <article class={cardClass} id={cardId}>
      <div
        class="card-header"
        role={allSupported ? "button" : undefined}
        tabIndex={allSupported ? 0 : undefined}
        aria-controls={allSupported ? listId : undefined}
        aria-expanded={allSupported ? (isCollapsed ? "false" : "true") : "true"}
        onClick={allSupported ? toggleCollapse : undefined}
        onKeyDown={
          allSupported
            ? (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  toggleCollapse();
                }
              }
            : undefined
        }
      >
        <h3 class="card-title">{t(titleKey)}</h3>
        <div class="card-header-actions">
          <span class="md-chip tabular" id={countId}>
            {t("ready_ratio", { ok: supportedCount, total: items.length })}
          </span>
          <span class="check-cat-chevron" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </span>
        </div>
      </div>

      <div class="reveal-grid" inert={isCollapsed} aria-hidden={isCollapsed}>
        <div>
          <div class="check-stack" id={listId}>
            {items.map((item) => {
              const loc = localizeCheckItem(item, meta);
              const pillCls = item.supported
                ? "status-pill ok"
                : item.required
                  ? "status-pill fail"
                  : "status-pill degraded";
              const pillText = item.supported
                ? t("pill_ok")
                : item.required
                  ? t("pill_fail")
                  : t("pill_degraded");
              return (
                <div key={item.id} class={item.supported ? "check-row" : "check-row is-unmet"}>
                  <div class="check-main">
                    <div class="check-title">
                      <span>{loc.name}</span>
                      {item.required ? <span class="req-tag">{t("pill_req")}</span> : null}
                    </div>
                    <div class="check-detail">{loc.detail}</div>
                  </div>
                  <span class={pillCls}>{pillText}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </article>
  );
}

export function CompatTab() {
  void langSignal.value;
  const report = compatReportSignal.value;
  const draft = draftConfigSignal.value;
  const saved = savedConfigSignal.value;
  const isDirty = isDirtyComputed.value;
  const isProbing = isProbingSignal.value;

  const meta = report?.meta || {};
  const hwTier = report?.hardware_tier || "full";
  const effectiveTier = report
    ? isDirty
      ? computeEffectiveTierForConfig(hwTier, draft)
      : report.effective_tier || "full"
    : "full";
  const viewReport =
    report && isDirty
      ? {
          ...report,
          effective_tier: effectiveTier,
          config: { ...draft },
        }
      : report;
  const summaries = viewReport
    ? buildLocalizedSummaries(viewReport, Boolean(saved.enabled_on_boot))
    : null;
  const cfgEdition = draft.edition_mode || "auto";

  const checks = Array.isArray(report?.checks) ? report.checks : [];
  const totalSupported = checks.filter((c) => c.supported).length;

  const selectEdition = (edition: EditionMode) => {
    updateConfigField("edition_mode", edition, "edition-stepper", false);
    showToast(t("toast_tier_switched", { tier: tierLabel(edition) }));
  };

  return (
    <Fragment>
      <article class="md-card md-hero-card" id="verdictCard" data-tier={effectiveTier}>
        <div class="hero-top">
          <div class="hero-copy">
            <span class="hero-eyebrow">{t("eyebrow_effective")}</span>
            <h2 class="hero-headline" id="effectiveTierLabel">
              {summaries ? summaries.effName : "..."}
            </h2>
            <span class="hero-subchip" id="hardwareTierChip">
              {summaries ? `${t("hw_cap_prefix")}: ${summaries.hwName}` : "--"}
            </span>
          </div>
          <div class="hero-badge-icon" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              <path d="m9 12 2 2 4-4" />
            </svg>
          </div>
        </div>

        <p class="hero-summary" id="effectiveSummaryText">
          {summaries ? summaries.effSum : "..."}
        </p>

        <div class="tier-stepper">
          {TIER_STEPS.map((step) => {
            const isActiveTier = Boolean(report) && effectiveTier === step.edition;
            const isConfigured = cfgEdition === step.edition;
            const cls = [
              "tier-item",
              isActiveTier ? "active" : "",
              isConfigured ? "is-configured" : "",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <div
                key={step.id}
                class={cls}
                id={step.id}
                data-edition={step.edition}
                role="button"
                tabIndex={0}
                aria-pressed={isConfigured ? "true" : "false"}
                onClick={() => selectEdition(step.edition)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    selectEdition(step.edition);
                  }
                }}
              >
                <span class="tier-indicator" />
                <div class="tier-text">
                  <strong>{t(step.titleKey)}</strong>
                  <span>{t(step.descKey)}</span>
                </div>
              </div>
            );
          })}
        </div>

        <div class="hero-actions">
          <button
            type="button"
            class="md-btn md-btn-filled"
            id="btnRescanCompat"
            disabled={isProbing}
            onClick={() => {
              void rescanCompatibility();
            }}
          >
            <svg
              class="md-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
              <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
              <path d="M16 16h5v5" />
            </svg>
            <span>{t("btn_rescan")}</span>
          </button>
          <button
            type="button"
            class="md-btn md-btn-outlined"
            id="btnCopyReport"
            onClick={() => {
              void copyFeedbackReport();
            }}
          >
            <svg
              class="md-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <rect x="9" y="9" width="13" height="13" rx="2" />
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </svg>
            <span>{t("btn_copy_report")}</span>
          </button>
        </div>
      </article>

      <article class="md-card">
        <div class="card-header">
          <h3 class="card-title">{t("card_env_overview")}</h3>
          <span class="md-chip tabular" id="probeSummaryTag">
            {report
              ? t("ready_ratio", { ok: totalSupported, total: checks.length })
              : "--"}
          </span>
        </div>
        <div class="info-list">
          <div class="info-row">
            <span class="info-key">{t("env_device")}</span>
            <strong class="info-val" id="metaHost">
              {meta.host_label || "--"}
            </strong>
          </div>
          <div class="info-row">
            <span class="info-key">{t("env_rom")}</span>
            <strong class="info-val" id="metaRom">
              {report
                ? `${meta.rom_label || "--"} (Android ${meta.android_release || "?"}, SDK ${meta.sdk_int || "?"})`
                : "--"}
            </strong>
          </div>
          <div class="info-row">
            <span class="info-key">{t("env_kernel")}</span>
            <strong class="info-val tabular" id="metaKernel">
              {meta.kernel_release || "--"}
            </strong>
          </div>
          <div class="info-row">
            <span class="info-key">{t("env_canvas")}</span>
            <strong class="info-val tabular" id="metaResolution">
              {meta.display_resolution || "--"}
            </strong>
          </div>
          <div class="info-row">
            <span class="info-key">{t("env_root")}</span>
            <strong class="info-val" id="metaRoot">
              {report ? `${meta.root_provider || "--"} · SELinux ${meta.selinux_mode || "--"}` : "--"}
            </strong>
          </div>
          <div class="info-row">
            <span class="info-key">{t("env_probe")}</span>
            <strong class="info-val" id="metaVendorProbe">
              {report
                ? meta.vendor_probe_id === "none"
                  ? t("probe_none")
                  : meta.vendor_probe_name || "--"
                : "--"}
            </strong>
          </div>
        </div>
      </article>

      <CheckCategoryCard
        cardId="cardCheckSystem"
        listId="checkListSystem"
        countId="countSystem"
        titleKey="card_sys_deps"
        category="system"
        checks={checks}
        meta={meta}
      />

      <CheckCategoryCard
        cardId="cardCheckKernel"
        listId="checkListKernel"
        countId="countKernel"
        titleKey="card_kernel_feats"
        category="kernel"
        checks={checks}
        meta={meta}
      />

      <CheckCategoryCard
        cardId="cardCheckDevice"
        listId="checkListDevice"
        countId="countDevice"
        titleKey="card_device_feats"
        category="device"
        checks={checks}
        meta={meta}
      />
    </Fragment>
  );
}
