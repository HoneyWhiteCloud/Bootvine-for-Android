export function registerNavigation() {
  const UI = (window.BootvineUI = window.BootvineUI || {});
  const navApi = (UI.nav = UI.nav || {});

  const md3SelectRecords = [];
  let md3SelectGlobalsBound = false;

  function splitOptionLabel(rawText) {
    const text = String(rawText || "").trim();
    const match = text.match(/^(.+?)\s*[（(]([^（）()]+)[）)]\s*$/);
    if (!match) {
      return { main: text, sub: "" };
    }
    return { main: match[1].trim(), sub: match[2].trim() };
  }

  function createSelectChevronSvg() {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("class", "md-select-chevron");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    const poly = document.createElementNS(svgNS, "polyline");
    poly.setAttribute("points", "6 9 12 15 18 9");
    svg.appendChild(poly);
    return svg;
  }

  function positionSelectMenu(trigger, menu) {
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth || 390;
    const vh = window.innerHeight || 780;
    const width = Math.min(vw - 24, Math.max(rect.width, 180));
    const left = Math.max(12, Math.min(rect.left, vw - width - 12));

    menu.style.width = `${Math.round(width)}px`;
    menu.style.left = `${Math.round(left)}px`;
    menu.style.maxHeight = "";

    const gap = 6;
    const edgePad = 12;
    const spaceBelow = Math.max(0, vh - rect.bottom - gap - edgePad);
    const spaceAbove = Math.max(0, rect.top - gap - edgePad);
    const naturalH = Math.min(340, menu.scrollHeight || 240);

    if (spaceBelow < naturalH && spaceAbove > spaceBelow) {
      const maxH = Math.max(48, Math.min(340, spaceAbove));
      const renderedH = Math.min(naturalH, maxH);
      const top = Math.max(edgePad, rect.top - renderedH - gap);
      menu.setAttribute("data-placement", "top");
      menu.style.maxHeight = `${Math.round(maxH)}px`;
      menu.style.top = `${Math.round(top)}px`;
    } else {
      const maxH = Math.max(48, Math.min(340, spaceBelow));
      const renderedH = Math.min(naturalH, maxH);
      const top = Math.max(edgePad, Math.min(vh - edgePad - renderedH, rect.bottom + gap));
      menu.setAttribute("data-placement", "bottom");
      menu.style.maxHeight = `${Math.round(maxH)}px`;
      menu.style.top = `${Math.round(top)}px`;
    }
  }

  function closeLegacyMd3Menus(restoreFocusRecord = null) {
    let closedAny = false;
    for (const rec of md3SelectRecords) {
      if (!rec.menuEl.hidden) {
        closedAny = true;
        rec.menuEl.hidden = true;
        rec.trigger.setAttribute("aria-expanded", "false");
        if (restoreFocusRecord === rec) {
          rec.trigger.focus({ preventScroll: true });
        }
      }
    }
    return closedAny;
  }

  function closeAllMenus(keepResMenu = false, restoreFocusRecord = null) {
    const closedLegacy = closeLegacyMd3Menus(restoreFocusRecord);
    if (!keepResMenu && UI.sim && typeof UI.sim.closeResMenu === "function") {
      if (UI.sim.closeResMenu()) {
        return true;
      }
    }
    return closedLegacy;
  }

  if (typeof navApi.registerMenuCloser === "function") {
    navApi.registerMenuCloser(() => closeLegacyMd3Menus(null));
  }

  function syncOneMd3Select(rec) {
    const { select, trigger, valueEl, menuEl } = rec;
    const isDisabled = Boolean(select.disabled);
    trigger.disabled = isDisabled;
    if (isDisabled && !menuEl.hidden) {
      menuEl.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
    }

    const opts = Array.from(select.options);
    const selectedOpt = opts[select.selectedIndex] || opts[0];
    const selectedLabel = splitOptionLabel(selectedOpt ? selectedOpt.textContent : "");
    valueEl.replaceChildren();

    const mainNode = document.createElement("span");
    mainNode.textContent = selectedLabel.main || "--";
    valueEl.appendChild(mainNode);
    if (selectedLabel.sub) {
      const subNode = document.createElement("span");
      subNode.className = "md-select-value-sub";
      subNode.textContent = `(${selectedLabel.sub})`;
      valueEl.appendChild(subNode);
    }

    const sig = opts
      .map((opt) => `${opt.value}:${opt.textContent}:${opt.selected}`)
      .join("|");
    if (sig === rec.lastSig) return;
    rec.lastSig = sig;

    menuEl.replaceChildren();
    for (const opt of opts) {
      const { main, sub } = splitOptionLabel(opt.textContent);
      const item = document.createElement("button");
      item.type = "button";
      item.className = "md-menu-option";
      item.setAttribute("role", "option");
      item.setAttribute("data-value", opt.value);
      item.setAttribute("aria-selected", String(opt.selected || opt.value === select.value));
      item.appendChild(UI.bridge.createMenuCheckSvg());

      const body = document.createElement("span");
      body.className = "md-menu-item-body";
      const mainSpan = document.createElement("span");
      mainSpan.className = "md-menu-item-main";
      mainSpan.textContent = main || opt.value;
      body.appendChild(mainSpan);
      if (sub) {
        const subSpan = document.createElement("span");
        subSpan.className = "md-menu-item-sub";
        subSpan.textContent = sub;
        body.appendChild(subSpan);
      }
      item.appendChild(body);
      menuEl.appendChild(item);
    }
  }

  function openMd3SelectMenu(rec) {
    if (rec.select.disabled) return;
    if (typeof navApi.closeAllMd3Menus === "function") {
      navApi.closeAllMd3Menus(false);
    } else {
      closeAllMenus(false);
    }
    syncOneMd3Select(rec);
    rec.menuEl.hidden = false;
    rec.trigger.setAttribute("aria-expanded", "true");
    positionSelectMenu(rec.trigger, rec.menuEl);
    const activeOpt =
      rec.menuEl.querySelector('.md-menu-option[aria-selected="true"]') ||
      rec.menuEl.querySelector(".md-menu-option");
    if (activeOpt) activeOpt.focus();
  }

  function syncMd3Selects() {
    for (const rec of md3SelectRecords) {
      syncOneMd3Select(rec);
    }
  }

  function bindMd3Selects() {
    document
      .querySelectorAll("#panel-display select.md-select, #panel-runtime select.md-select")
      .forEach((select) => {
        if (select.dataset.md3Bound === "1") return;
        select.dataset.md3Bound = "1";

        const wrap = document.createElement("div");
        wrap.className = select.classList.contains("md-select-sm")
          ? "md-select-wrap md-select-wrap-sm"
          : "md-select-wrap";
        select.parentNode.insertBefore(wrap, select);
        wrap.appendChild(select);
        select.classList.add("md-select-native-hidden");
        select.tabIndex = -1;
        select.setAttribute("aria-hidden", "true");

        const trigger = document.createElement("button");
        trigger.type = "button";
        trigger.className = "md-select-trigger";
        if (select.id) trigger.id = `${select.id}Trigger`;
        trigger.setAttribute("aria-haspopup", "listbox");
        trigger.setAttribute("aria-expanded", "false");

        const valueEl = document.createElement("span");
        valueEl.className = "md-select-value";
        trigger.appendChild(valueEl);
        trigger.appendChild(createSelectChevronSvg());
        wrap.appendChild(trigger);

        const rec = { select, wrap, trigger, valueEl, menuEl: null, lastSig: "" };

        if (select.id) {
          const label = document.querySelector(`label[for="${select.id}"]`);
          if (label) {
            if (!label.id) label.id = `${select.id}Label`;
            trigger.setAttribute("aria-labelledby", `${label.id} ${trigger.id}`);
            label.addEventListener("click", (e) => {
              e.preventDefault();
              if (!trigger.disabled) {
                trigger.focus({ preventScroll: true });
                openMd3SelectMenu(rec);
              }
            });
          }
        }

        const menuEl = document.createElement("div");
        menuEl.className = "md-menu-popover md-select-popover";
        menuEl.setAttribute("role", "listbox");
        menuEl.tabIndex = -1;
        menuEl.hidden = true;
        document.body.appendChild(menuEl);

        rec.menuEl = menuEl;
        md3SelectRecords.push(rec);

        trigger.addEventListener("click", (e) => {
          e.stopPropagation();
          if (menuEl.hidden) {
            openMd3SelectMenu(rec);
          } else {
            closeAllMenus(false);
          }
        });

        trigger.addEventListener("keydown", (e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
            if (menuEl.hidden) {
              e.preventDefault();
              openMd3SelectMenu(rec);
            }
          } else if (e.key === "Escape" && !menuEl.hidden) {
            e.preventDefault();
            e.stopPropagation();
            closeAllMenus(false, rec);
          }
        });

        menuEl.addEventListener("click", (e) => {
          const opt = e.target instanceof Element ? e.target.closest(".md-menu-option") : null;
          if (!opt) return;
          const val = opt.getAttribute("data-value");
          if (val === null) return;
          const changed = select.value !== val;
          select.value = val;
          syncOneMd3Select(rec);
          closeAllMenus(false, rec);
          if (changed) {
            select.dispatchEvent(new Event("change", { bubbles: true }));
          }
        });

        menuEl.addEventListener("keydown", (e) => {
          const opts = Array.from(menuEl.querySelectorAll(".md-menu-option"));
          if (!opts.length) return;
          const idx = opts.indexOf(document.activeElement);
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            closeAllMenus(false, rec);
          } else if (e.key === "Tab") {
            closeAllMenus(false);
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            opts[(idx + 1) % opts.length].focus();
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            opts[idx <= 0 ? opts.length - 1 : idx - 1].focus();
          } else if (e.key === "Home") {
            e.preventDefault();
            opts[0].focus();
          } else if (e.key === "End") {
            e.preventDefault();
            opts[opts.length - 1].focus();
          }
        });

        select.addEventListener("change", () => syncOneMd3Select(rec));
      });

    if (!md3SelectGlobalsBound) {
      md3SelectGlobalsBound = true;
      document.addEventListener("pointerdown", (e) => {
        const target = e.target;
        const insideOpen = md3SelectRecords.some(
          (rec) =>
            !rec.menuEl.hidden &&
            target instanceof Node &&
            (rec.menuEl.contains(target) || rec.trigger.contains(target))
        );
        if (!insideOpen) {
          closeAllMenus(true);
        }
      });

      document.addEventListener(
        "scroll",
        (e) => {
          if (e.target instanceof Element && e.target.closest(".md-menu-popover")) {
            return;
          }
          const simMenu = document.getElementById("simResMenu");
          const simMenuOpen = Boolean(simMenu && !simMenu.hidden);
          if (simMenuOpen || md3SelectRecords.some((rec) => !rec.menuEl.hidden)) {
            closeAllMenus(false);
          }
        },
        { capture: true, passive: true }
      );

      window.addEventListener(
        "resize",
        () => {
          for (const rec of md3SelectRecords) {
            if (!rec.menuEl.hidden) {
              positionSelectMenu(rec.trigger, rec.menuEl);
            }
          }
        },
        { passive: true }
      );
    }

    syncMd3Selects();
  }

  const SLIDER_DEFAULT_KEYS = {
    cfgColumns: "columns",
    cfgLineHeight: "line_height_percent",
    cfgBgOpacity: "bg_opacity",
    cfgFadeMs: "fade_out_ms",
    cfgFps: "fps",
    cfgPreviewSpeed: "preview_speed",
    cfgKeepFinished: "keep_finished_ms",
    cfgHideShorter: "hide_shorter_ms",
    cfgKeepFinal: "keep_final_ms",
    cfgMaxTimelineRuns: "max_timeline_runs",
  };
  const md3SliderRecords = [];
  let sliderLangObserverBound = false;

  function syncOneMd3Slider(rec) {
    const { input, wrap, minusBtn, plusBtn, badgeEl } = rec;
    const min = Number(input.min);
    const max = Number(input.max);
    const val = Number(input.value);
    const lo = Number.isFinite(min) ? min : 0;
    const hi = Number.isFinite(max) ? max : 100;
    const cur = Number.isFinite(val) ? val : lo;
    const ratio = hi > lo ? Math.max(0, Math.min(1, (cur - lo) / (hi - lo))) : 0;
    const isDisabled = Boolean(input.disabled);
    wrap.style.setProperty("--slider-pct", `${(ratio * 100).toFixed(3)}%`);
    wrap.classList.toggle("disabled", isDisabled);

    const t = UI.bridge && typeof UI.bridge.t === "function" ? UI.bridge.t : (key) => key;
    if (minusBtn) {
      minusBtn.disabled = isDisabled || cur <= lo + 1e-9;
      minusBtn.setAttribute("aria-label", t("slider_step_dec"));
    }
    if (plusBtn) {
      plusBtn.disabled = isDisabled || cur >= hi - 1e-9;
      plusBtn.setAttribute("aria-label", t("slider_step_inc"));
    }
    if (badgeEl) {
      badgeEl.title = t("slider_reset_hint");
    }
  }

  function syncMd3Sliders() {
    for (const rec of md3SliderRecords) {
      syncOneMd3Slider(rec);
    }
  }

  function snapSliderValue(input, ratio) {
    const minVal = Number(input.min);
    const maxVal = Number(input.max);
    const lo = Number.isFinite(minVal) ? minVal : 0;
    const hi = Number.isFinite(maxVal) ? maxVal : 100;
    const clampedRatio = Math.max(0, Math.min(1, ratio));
    const raw = lo + clampedRatio * (hi - lo);
    const stepAttr = input.getAttribute("step");
    if (stepAttr === "any") {
      return Math.max(lo, Math.min(hi, raw));
    }
    const stepStr = stepAttr || "1";
    const step = Number(stepStr);
    const decimals = stepStr.includes(".") ? stepStr.split(".")[1].length : 0;
    const stepped = Number.isFinite(step) && step > 0 ? lo + Math.round((raw - lo) / step) * step : raw;
    return Math.max(lo, Math.min(hi, Number(stepped.toFixed(decimals))));
  }

  function bindMd3Sliders() {
    document
      .querySelectorAll("#panel-display input.md-slider, #panel-runtime input.md-slider")
      .forEach((input) => {
        if (input.dataset.md3SliderBound === "1") return;
        input.dataset.md3SliderBound = "1";

        const row = document.createElement("div");
        row.className = "md-slider-row";

        const minusBtn = document.createElement("button");
        minusBtn.type = "button";
        minusBtn.className = "md-slider-step";
        minusBtn.dataset.dir = "-1";
        minusBtn.textContent = "\u2212";

        const wrap = document.createElement("div");
        wrap.className = "md-slider-wrap";

        const plusBtn = document.createElement("button");
        plusBtn.type = "button";
        plusBtn.className = "md-slider-step";
        plusBtn.dataset.dir = "1";
        plusBtn.textContent = "+";

        input.parentNode.insertBefore(row, input);
        row.appendChild(minusBtn);
        row.appendChild(wrap);
        row.appendChild(plusBtn);
        wrap.appendChild(input);
        input.classList.add("md-slider-native");

        const trackEl = document.createElement("div");
        trackEl.className = "md-slider-track";
        trackEl.setAttribute("aria-hidden", "true");

        const fillEl = document.createElement("div");
        fillEl.className = "md-slider-fill";

        const thumbEl = document.createElement("div");
        thumbEl.className = "md-slider-thumb";

        trackEl.appendChild(fillEl);
        trackEl.appendChild(thumbEl);
        wrap.appendChild(trackEl);

        const defaultKey =
          input.id && Object.prototype.hasOwnProperty.call(SLIDER_DEFAULT_KEYS, input.id)
            ? SLIDER_DEFAULT_KEYS[input.id]
            : null;
        const fieldEl = input.closest(".md-field");
        const badgeEl = defaultKey && fieldEl ? fieldEl.querySelector(".md-val-badge") : null;

        const rec = {
          input,
          row,
          wrap,
          trackEl,
          fillEl,
          thumbEl,
          minusBtn,
          plusBtn,
          badgeEl,
          defaultKey,
        };
        md3SliderRecords.push(rec);

        input.addEventListener("input", () => syncOneMd3Slider(rec));
        input.addEventListener("change", () => syncOneMd3Slider(rec));

        const stepSlider = (dir) => {
          if (input.disabled) return;
          const minVal = Number(input.min);
          const maxVal = Number(input.max);
          const lo = Number.isFinite(minVal) ? minVal : 0;
          const hi = Number.isFinite(maxVal) ? maxVal : 100;
          const stepAttr = input.getAttribute("step");
          const stepStr = stepAttr && stepAttr !== "any" ? stepAttr : "1";
          const stepNum = Number(stepStr);
          const step = Number.isFinite(stepNum) && stepNum > 0 ? stepNum : 1;
          const decimals = stepStr.includes(".") ? stepStr.split(".")[1].length : 0;
          const curVal = Number(input.value);
          const cur = Number.isFinite(curVal) ? curVal : lo;
          const nextVal = Math.max(lo, Math.min(hi, Number((cur + dir * step).toFixed(decimals))));
          const prev = input.value;
          input.value = String(nextVal);
          syncOneMd3Slider(rec);
          if (input.value !== prev) {
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new Event("change", { bubbles: true }));
          }
        };

        minusBtn.addEventListener("click", () => stepSlider(-1));
        plusBtn.addEventListener("click", () => stepSlider(1));

        if (badgeEl && defaultKey) {
          const resetToDefault = () => {
            if (input.disabled) return;
            const defaults = UI.constants && UI.constants.DEFAULT_CONFIG;
            if (!defaults || !Object.prototype.hasOwnProperty.call(defaults, defaultKey)) return;
            const defVal = defaults[defaultKey];
            if (defVal === undefined || defVal === null) return;
            const prevNum = Number(input.value);
            const nextNum = Number(defVal);
            const prevStr = input.value;
            input.value = String(defVal);
            syncOneMd3Slider(rec);
            const changed =
              Number.isFinite(prevNum) && Number.isFinite(nextNum)
                ? Math.abs(prevNum - nextNum) > 1e-9
                : input.value !== prevStr;
            if (changed) {
              input.dispatchEvent(new Event("input", { bubbles: true }));
              input.dispatchEvent(new Event("change", { bubbles: true }));
              if (UI.bridge && typeof UI.bridge.showToast === "function") {
                UI.bridge.showToast(UI.bridge.t("toast_field_reset"));
              }
            }
          };

          badgeEl.addEventListener("dblclick", (e) => {
            e.preventDefault();
            resetToDefault();
          });

          let lastTapAt = 0;
          let lastTapX = 0;
          let lastTapY = 0;
          badgeEl.addEventListener("pointerup", (e) => {
            if (e.pointerType === "mouse" || !e.isPrimary) return;
            const now = performance.now();
            if (
              lastTapAt > 0 &&
              now - lastTapAt < 320 &&
              Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY) < 36
            ) {
              lastTapAt = 0;
              e.preventDefault();
              resetToDefault();
            } else {
              lastTapAt = now;
              lastTapX = e.clientX;
              lastTapY = e.clientY;
            }
          });
        }

        wrap.addEventListener("pointerdown", (e) => {
          if (e.button !== 0 || !e.isPrimary || input.disabled) return;
          const trackRect = trackEl.getBoundingClientRect();
          if (trackRect.width <= 0) return;

          const minVal = Number(input.min);
          const maxVal = Number(input.max);
          const lo = Number.isFinite(minVal) ? minVal : 0;
          const hi = Number.isFinite(maxVal) ? maxVal : 100;
          const curVal = Number(input.value);
          const curRatio = hi > lo ? Math.max(0, Math.min(1, (curVal - lo) / (hi - lo))) : 0;
          const thumbCenterX = trackRect.left + curRatio * trackRect.width;
          const hitThumbEl =
            e.target === thumbEl || (e.target instanceof Node && thumbEl.contains(e.target));
          const grabRadius = e.pointerType === "mouse" ? 24 : 34;

          if (!hitThumbEl && Math.abs(e.clientX - thumbCenterX) > grabRadius) {
            const tapPointerId = e.pointerId;
            const tapStartX = e.clientX;
            const tapStartY = e.clientY;
            const tapStartedAt = performance.now();
            let scrolled = false;

            const onTapScroll = () => {
              scrolled = true;
            };

            const cleanupTap = () => {
              window.removeEventListener("pointerup", onTapUp);
              window.removeEventListener("pointercancel", onTapCancel);
              window.removeEventListener("scroll", onTapScroll, true);
            };

            const onTapCancel = (ev) => {
              if (ev.pointerId !== tapPointerId) return;
              cleanupTap();
            };

            const onTapUp = (ev) => {
              if (ev.pointerId !== tapPointerId) return;
              cleanupTap();
              if (
                scrolled ||
                input.disabled ||
                performance.now() - tapStartedAt >= 260 ||
                Math.hypot(ev.clientX - tapStartX, ev.clientY - tapStartY) >= 6
              ) {
                return;
              }
              const liveRect = trackEl.getBoundingClientRect();
              const rect = liveRect.width > 0 ? liveRect : trackRect;
              if (rect.width <= 0) return;
              const clampedX = Math.max(rect.left, Math.min(rect.right, ev.clientX));
              const nextRatio = (clampedX - rect.left) / rect.width;
              const nextVal = snapSliderValue(input, nextRatio);
              const prev = input.value;
              input.value = String(nextVal);
              syncOneMd3Slider(rec);
              if (input.value !== prev) {
                input.dispatchEvent(new Event("input", { bubbles: true }));
                input.dispatchEvent(new Event("change", { bubbles: true }));
              }
            };

            window.addEventListener("pointerup", onTapUp);
            window.addEventListener("pointercancel", onTapCancel);
            window.addEventListener("scroll", onTapScroll, { capture: true, passive: true });
            return;
          }

          if (e.pointerType === "mouse") {
            e.preventDefault();
            input.focus({ preventScroll: true });
          }

          const captureEl = hitThumbEl ? thumbEl : wrap;
          const pointerId = e.pointerId;
          const startX = e.clientX;
          const startY = e.clientY;
          const grabOffset = e.clientX - thumbCenterX;
          const initialValue = input.value;
          let dragging = false;
          let captured = false;
          let finished = false;
          let lostCaptureTimer = null;

          if (hitThumbEl) {
            try {
              captureEl.setPointerCapture(pointerId);
              captured = true;
            } catch (_) {}
          }

          const onTouchMove = (te) => {
            if (dragging && te.cancelable) {
              te.preventDefault();
            }
          };

          const cleanup = () => {
            if (lostCaptureTimer !== null) {
              clearTimeout(lostCaptureTimer);
              lostCaptureTimer = null;
            }
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onFinish);
            window.removeEventListener("pointercancel", onFinish);
            captureEl.removeEventListener("lostpointercapture", onLostCapture);
            if (!hitThumbEl && e.pointerType !== "mouse") {
              window.removeEventListener("touchmove", onTouchMove);
            }
            delete input.dataset.dragging;
            wrap.classList.remove("dragging");
            if (captured) {
              captured = false;
              try {
                if (captureEl.hasPointerCapture && captureEl.hasPointerCapture(pointerId)) {
                  captureEl.releasePointerCapture(pointerId);
                }
              } catch (_) {}
            }
          };

          const rollbackDrag = (wasDragging) => {
            input.value = initialValue;
            syncOneMd3Slider(rec);
            if (wasDragging) {
              input.dataset.dragCancelled = "1";
              input.dispatchEvent(new Event("change", { bubbles: true }));
              delete input.dataset.dragCancelled;
            }
          };

          const onMove = (ev) => {
            if (ev.pointerId !== pointerId || finished) return;
            const dx = ev.clientX - startX;
            const dy = ev.clientY - startY;

            if (!dragging) {
              if (hitThumbEl) {
                if (Math.abs(dx) < 2) {
                  return;
                }
              } else if (ev.pointerType !== "mouse") {
                if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx) * 1.25) {
                  finished = true;
                  cleanup();
                  return;
                }
                if (Math.abs(dx) < 4 || Math.abs(dx) < Math.abs(dy) * 0.8) {
                  return;
                }
              } else if (Math.abs(dx) < 2) {
                return;
              }

              dragging = true;
              input.dataset.dragging = "1";
              wrap.classList.add("dragging");
              if (!captured) {
                try {
                  captureEl.setPointerCapture(pointerId);
                  captured = true;
                } catch (_) {}
              }
            }

            const liveRect = trackEl.getBoundingClientRect();
            const rect = liveRect.width > 0 ? liveRect : trackRect;
            if (rect.width <= 0) return;
            const clampedX = Math.max(rect.left, Math.min(rect.right, ev.clientX - grabOffset));
            const nextRatio = (clampedX - rect.left) / rect.width;
            const nextVal = snapSliderValue(input, nextRatio);
            const prev = input.value;
            input.value = String(nextVal);
            if (input.value !== prev) {
              syncOneMd3Slider(rec);
              input.dispatchEvent(new Event("input", { bubbles: true }));
            }
          };

          const onFinish = (ev) => {
            if (ev.pointerId !== pointerId || finished) return;
            finished = true;
            const wasDragging = dragging;
            cleanup();
            if (ev.type === "pointercancel") {
              rollbackDrag(wasDragging);
              return;
            }
            if (wasDragging && input.value !== initialValue) {
              input.dispatchEvent(new Event("change", { bubbles: true }));
            }
          };

          const onLostCapture = (ev) => {
            if (ev.target !== captureEl || ev.pointerId !== pointerId || finished) return;
            captured = false;
            if (lostCaptureTimer !== null) return;
            lostCaptureTimer = setTimeout(() => {
              lostCaptureTimer = null;
              if (finished) return;
              finished = true;
              const wasDragging = dragging;
              cleanup();
              rollbackDrag(wasDragging);
            }, 50);
          };

          window.addEventListener("pointermove", onMove);
          window.addEventListener("pointerup", onFinish);
          window.addEventListener("pointercancel", onFinish);
          captureEl.addEventListener("lostpointercapture", onLostCapture);
          if (!hitThumbEl && e.pointerType !== "mouse") {
            window.addEventListener("touchmove", onTouchMove, { passive: false });
          }
        });
      });

    if (!sliderLangObserverBound && typeof MutationObserver === "function") {
      sliderLangObserverBound = true;
      const langObserver = new MutationObserver(() => syncMd3Sliders());
      langObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["lang"],
      });
    }

    syncMd3Sliders();
  }

  navApi.bindMd3Selects = bindMd3Selects;
  navApi.syncMd3Selects = syncMd3Selects;
  navApi.bindMd3Sliders = bindMd3Sliders;
  navApi.syncMd3Sliders = syncMd3Sliders;
}
