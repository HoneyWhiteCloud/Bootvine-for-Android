export function registerNavigation() {


  const UI = (window.BootvineUI = window.BootvineUI || {});

  const overlayStack = [];
  const suppressPopTimers = [];
  let suppressPopCount = 0;
  let dirtyGuardActive = false;
  let historyDepth = 0;
  let historyReconcileQueued = false;

  function restoreOverlayFocus(triggerEl) {
    if (
      triggerEl &&
      triggerEl instanceof HTMLElement &&
      document.contains(triggerEl) &&
      typeof triggerEl.focus === "function"
    ) {
      try {
        triggerEl.focus({ preventScroll: true });
      } catch (_) {}
    }
  }

  function popHistorySilently(steps = 1) {
    const count = Math.max(1, Math.trunc(steps));
    suppressPopCount += 1;
    let timerId = null;
    timerId = setTimeout(() => {
      const idx = suppressPopTimers.indexOf(timerId);
      if (idx !== -1) {
        suppressPopTimers.splice(idx, 1);
        suppressPopCount = Math.max(0, suppressPopCount - 1);
      }
    }, 300);
    suppressPopTimers.push(timerId);
    try {
      window.history.go(-count);
    } catch (_) {
      const idx = suppressPopTimers.indexOf(timerId);
      if (idx !== -1) {
        suppressPopTimers.splice(idx, 1);
        clearTimeout(timerId);
        suppressPopCount = Math.max(0, suppressPopCount - 1);
      }
    }
  }

  function getDesiredHistoryDepth() {
    return (dirtyGuardActive ? 1 : 0) + overlayStack.length;
  }

  function flushHistoryReconcile() {
    historyReconcileQueued = false;
    const desired = getDesiredHistoryDepth();
    const delta = desired - historyDepth;
    if (delta > 0) {
      for (let i = 0; i < delta; i += 1) {
        historyDepth += 1;
        try {
          window.history.pushState({ bootvineHistory: true, depth: historyDepth }, "");
        } catch (_) {
          historyDepth -= 1;
          break;
        }
      }
    } else if (delta < 0) {
      const steps = -delta;
      historyDepth = desired;
      popHistorySilently(steps);
    }
  }

  function scheduleHistoryReconcile() {
    if (historyReconcileQueued) return;
    historyReconcileQueued = true;
    queueMicrotask(flushHistoryReconcile);
  }

  function pushOverlay(id, closeFn, triggerEl = document.activeElement) {
    const existing = overlayStack.find((entry) => entry.id === id);
    if (existing) {
      existing.closeFn = closeFn;
      return;
    }
    overlayStack.push({
      id,
      closeFn,
      triggerEl: triggerEl instanceof HTMLElement ? triggerEl : null,
    });
    if (UI.stores && UI.stores.app && UI.stores.app.overlayStackSignal) {
      UI.stores.app.overlayStackSignal.value = overlayStack.slice();
    }
    scheduleHistoryReconcile();
  }

  function popOverlay(id) {
    const idx = overlayStack.findIndex((entry) => entry.id === id);
    if (idx === -1) return false;
    const [entry] = overlayStack.splice(idx, 1);
    if (UI.stores && UI.stores.app && UI.stores.app.overlayStackSignal) {
      UI.stores.app.overlayStackSignal.value = overlayStack.slice();
    }
    if (typeof entry.closeFn === "function") {
      try {
        entry.closeFn({ fromOverlayStack: true });
      } catch (_) {}
    }
    restoreOverlayFocus(entry.triggerEl);
    scheduleHistoryReconcile();
    return true;
  }

  function closeTopOverlay() {
    if (overlayStack.length === 0) return false;
    const top = overlayStack[overlayStack.length - 1];
    return Boolean(top && popOverlay(top.id));
  }

  function hasOpenOverlay() {
    return overlayStack.length > 0;
  }

  function syncDirtyHistoryGuard(isDirty) {
    const dirty = Boolean(isDirty);
    if (dirty && !dirtyGuardActive) {
      dirtyGuardActive = true;
      scheduleHistoryReconcile();
    } else if (!dirty && dirtyGuardActive) {
      dirtyGuardActive = false;
      scheduleHistoryReconcile();
    }
  }

  window.addEventListener("popstate", () => {
    if (suppressPopCount > 0) {
      suppressPopCount -= 1;
      const timerId = suppressPopTimers.shift();
      if (timerId !== undefined) clearTimeout(timerId);
      return;
    }
    historyDepth = Math.max(0, historyDepth - 1);
    if (overlayStack.length > 0) {
      const top = overlayStack.pop();
      if (UI.stores && UI.stores.app && UI.stores.app.overlayStackSignal) {
        UI.stores.app.overlayStackSignal.value = overlayStack.slice();
      }
      if (top && typeof top.closeFn === "function") {
        try {
          top.closeFn({ fromOverlayStack: true });
        } catch (_) {}
      }
      restoreOverlayFocus(top ? top.triggerEl : null);
      scheduleHistoryReconcile();
      return;
    }
    if (dirtyGuardActive) {
      dirtyGuardActive = false;
      if (UI.state && UI.state.isDirty && UI.bridge && typeof UI.bridge.showToast === "function") {
        UI.bridge.showToast(UI.bridge.t("toast_unsaved_back_guard"));
      }
      scheduleHistoryReconcile();
    }
  });

  window.addEventListener("beforeunload", (e) => {
    if (UI.state && UI.state.isDirty) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  const NON_TEXT_INPUT_TYPES = new Set([
    "checkbox",
    "radio",
    "range",
    "color",
    "button",
    "hidden",
  ]);
  let keyboardAvoidanceBound = false;

  function isTextEntryTarget(el) {
    if (el instanceof HTMLTextAreaElement) return !el.disabled && !el.readOnly;
    if (el instanceof HTMLInputElement) {
      return !el.disabled && !el.readOnly && !NON_TEXT_INPUT_TYPES.has(el.type);
    }
    return false;
  }

  function bindKeyboardAvoidance() {
    if (keyboardAvoidanceBound) return;
    keyboardAvoidanceBound = true;

    let focusedEntry = null;
    let sawViewportShrink = false;
    let blurTimer = null;
    const baselineByOrient = {
      portrait: 0,
      landscape: 0,
    };

    const getViewportHeight = () =>
      (window.visualViewport && Number.isFinite(window.visualViewport.height)
        ? window.visualViewport.height
        : window.innerHeight) || 0;

    const getOrientationKey = () =>
      window.innerHeight >= window.innerWidth ? "portrait" : "landscape";

    const updateBaselineIfIdle = () => {
      if (focusedEntry) return;
      const key = getOrientationKey();
      const curH = getViewportHeight();
      if (curH > 0) {
        baselineByOrient[key] = curH;
      }
    };

    const getBaselineHeight = () => {
      const key = getOrientationKey();
      return baselineByOrient[key] || window.innerHeight || getViewportHeight();
    };

    const SHRINK_OPEN_PX = 80;
    const SHRINK_CLOSE_PX = 36;
    const CRAMPED_VIEWPORT_H = 340;

    const applyKeyboardState = (isOpen, curH) => {
      if (!document.body) return;
      document.body.classList.toggle("is-keyboard-open", isOpen);
      document.body.classList.toggle(
        "is-keyboard-cramped",
        Boolean(isOpen && curH > 0 && curH < CRAMPED_VIEWPORT_H)
      );
    };

    updateBaselineIfIdle();

    document.addEventListener("focusin", (e) => {
      const target = e.target;
      if (!isTextEntryTarget(target)) return;
      if (blurTimer !== null) {
        clearTimeout(blurTimer);
        blurTimer = null;
      }
      updateBaselineIfIdle();
      focusedEntry = target;
      const curH = getViewportHeight();
      const shrunk = getBaselineHeight() - curH > SHRINK_OPEN_PX;
      sawViewportShrink = shrunk;
      applyKeyboardState(shrunk, curH);
    });

    document.addEventListener("focusout", () => {
      if (blurTimer !== null) {
        clearTimeout(blurTimer);
      }
      blurTimer = setTimeout(() => {
        blurTimer = null;
        if (!isTextEntryTarget(document.activeElement)) {
          focusedEntry = null;
          sawViewportShrink = false;
          applyKeyboardState(false, 0);
          updateBaselineIfIdle();
        }
      }, 75);
    });

    const onViewportResize = () => {
      if (!focusedEntry) {
        if (sawViewportShrink) {
          sawViewportShrink = false;
          applyKeyboardState(false, 0);
        }
        updateBaselineIfIdle();
        return;
      }
      const baselineH = getBaselineHeight();
      const curH = getViewportHeight();
      const shrink = baselineH - curH;
      if (shrink > SHRINK_OPEN_PX) {
        const wasOpen = sawViewportShrink;
        sawViewportShrink = true;
        applyKeyboardState(true, curH);
        if (!wasOpen && document.contains(focusedEntry)) {
          try {
            focusedEntry.scrollIntoView({ block: "nearest" });
          } catch (_) {}
        }
      } else if (sawViewportShrink && shrink < SHRINK_CLOSE_PX) {
        sawViewportShrink = false;
        applyKeyboardState(false, curH);
      }
    };

    window.addEventListener("resize", onViewportResize, { passive: true });
    if (window.visualViewport && typeof window.visualViewport.addEventListener === "function") {
      window.visualViewport.addEventListener("resize", onViewportResize, { passive: true });
    }
  }

  function buildSpringLinear(stiffness, dampingRatio, durationSec, samples = 40) {
    const wn = Math.sqrt(stiffness);
    const zeta = dampingRatio;
    const sampleAt = (t) => {
      if (t <= 0) return 0;
      if (zeta >= 1) {
        return 1 - (1 + wn * t) * Math.exp(-wn * t);
      }
      const wd = wn * Math.sqrt(1 - zeta * zeta);
      return (
        1 -
        Math.exp(-zeta * wn * t) *
          (Math.cos(wd * t) + ((zeta * wn) / wd) * Math.sin(wd * t))
      );
    };
    const endVal = sampleAt(durationSec) || 1;
    const stops = ["0"];
    for (let i = 1; i < samples; i += 1) {
      const normalized = sampleAt((i / samples) * durationSec) / endVal;
      stops.push(normalized.toFixed(4));
    }
    stops.push("1");
    return `linear(${stops.join(", ")})`;
  }

  function readTransformState(panel) {
    const raw = getComputedStyle(panel).transform;
    if (!raw || raw === "none") return { x: 0, y: 0, scale: 1 };
    try {
      const mat = new DOMMatrixReadOnly(raw);
      return {
        x: mat.m41 || 0,
        y: mat.m42 || 0,
        scale: mat.m11 > 0 ? mat.m11 : 1,
      };
    } catch (_) {
      const match = raw.match(/matrix(?:3d)?\(([^)]+)\)/);
      if (!match) return { x: 0, y: 0, scale: 1 };
      const values = match[1].split(",").map(Number);
      if (raw.startsWith("matrix3d(")) {
        return {
          x: values[12] || 0,
          y: values[13] || 0,
          scale: values[0] > 0 ? values[0] : 1,
        };
      }
      return {
        x: values[4] || 0,
        y: values[5] || 0,
        scale: values[0] > 0 ? values[0] : 1,
      };
    }
  }

  function readOpacity(panel) {
    const val = Number.parseFloat(getComputedStyle(panel).opacity);
    return Number.isFinite(val) ? val : 1;
  }

  function bindMd3Ripples(reducedMotionMq) {
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        if (reducedMotionMq && reducedMotionMq.matches) return;
        if (!(e.target instanceof Element)) return;

        const control = e.target.closest(
          ".md-nav-item, .md-btn, .md-icon-btn, .md-filter-chip, .seg-btn, .rep-slow-btn, .rep-node-btn, .tui-sim-btn, .md-select-trigger, .md-menu-option"
        );
        if (!control || control.disabled) return;
        if (typeof control.animate !== "function") return;

        const rect = control.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        const localX = e.clientX - rect.left;
        const localY = e.clientY - rect.top;
        const maxDx = Math.max(localX, rect.width - localX);
        const maxDy = Math.max(localY, rect.height - localY);
        const diameter = Math.ceil(Math.hypot(maxDx, maxDy) * 2.15);

        const ripple = document.createElement("span");
        ripple.className = "md-ripple";
        ripple.style.width = `${diameter}px`;
        ripple.style.height = `${diameter}px`;
        ripple.style.left = `${localX - diameter / 2}px`;
        ripple.style.top = `${localY - diameter / 2}px`;
        control.appendChild(ripple);

        const peakAlpha = control.classList.contains("md-nav-item") ? 0.16 : 0.13;
        const startedAt = performance.now();
        const expandAnim = ripple.animate(
          [
            { transform: "scale(0.18)", opacity: peakAlpha * 0.55 },
            { transform: "scale(1)", opacity: peakAlpha },
          ],
          {
            duration: 280,
            easing: "cubic-bezier(0.2, 0, 0, 1)",
            fill: "forwards",
          }
        );

        let released = false;
        const fadeOut = () => {
          window.removeEventListener("pointerup", fadeOut);
          window.removeEventListener("pointercancel", fadeOut);
          if (released) return;
          released = true;
          const elapsed = performance.now() - startedAt;
          const waitMs = Math.max(0, 140 - elapsed);
          setTimeout(() => {
            const fadeAnim = ripple.animate(
              [{ opacity: peakAlpha }, { opacity: 0 }],
              { duration: 200, easing: "linear", fill: "forwards" }
            );
            fadeAnim.onfinish = () => {
              expandAnim.cancel();
              fadeAnim.cancel();
              ripple.remove();
            };
          }, waitMs);
        };

        window.addEventListener("pointerup", fadeOut, { passive: true });
        window.addEventListener("pointercancel", fadeOut, { passive: true });
      },
      { passive: true }
    );
  }

  function bindTabNavigation() {
    const topBar = document.getElementById("topAppBar");
    const mainEl = document.querySelector(".md-main");
    const buttons = Array.from(document.querySelectorAll(".md-nav-item"));
    const panels = buttons.map((button) => document.getElementById(button.dataset.target));
    const reducedMotionMq = window.matchMedia
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;

    const supportsLinearEasing =
      typeof CSS !== "undefined" &&
      typeof CSS.supports === "function" &&
      CSS.supports("animation-timing-function", "linear(0, 0.5, 1)");

    const spatialSpringEasing = supportsLinearEasing
      ? buildSpringLinear(290, 1.0, 0.38, 40)
      : "cubic-bezier(0.2, 0, 0, 1)";
    const pillSpringEasing = supportsLinearEasing
      ? buildSpringLinear(420, 0.8, 0.36, 36)
      : "cubic-bezier(0.2, 0, 0, 1)";

    if (supportsLinearEasing) {
      document.documentElement.style.setProperty("--ease-m3-spring", spatialSpringEasing);
      document.documentElement.style.setProperty("--ease-m3-pill-spring", pillSpringEasing);
    }

    bindMd3Ripples(reducedMotionMq);
    bindKeyboardAvoidance();

    let cachedWindowWidth = window.innerWidth || 390;
    let cachedViewportWidth = mainEl ? mainEl.clientWidth : cachedWindowWidth;
    let cachedViewportHeight = mainEl ? mainEl.clientHeight : window.innerHeight || 780;
    window.addEventListener(
      "resize",
      () => {
        cachedWindowWidth = window.innerWidth || 390;
        cachedViewportWidth = mainEl ? mainEl.clientWidth : cachedWindowWidth;
        cachedViewportHeight = mainEl ? mainEl.clientHeight : window.innerHeight || 780;
      },
      { passive: true }
    );

    let activeIndex = Math.max(
      0,
      buttons.findIndex((button) => button.classList.contains("active"))
    );
    let latestTxId = 0;
    let currentTransition = null;

    const getInnerScrollPanes = (panel) =>
      panel ? Array.from(panel.querySelectorAll(".md-sticky-pane, .md-col-stack")) : [];

    const syncTopBarScrolled = () => {
      const activePanel = panels[activeIndex];
      if (topBar && activePanel) {
        const isScrolled =
          activePanel.scrollTop > 6 ||
          getInnerScrollPanes(activePanel).some((pane) => pane.scrollTop > 6);
        topBar.classList.toggle("scrolled", isScrolled);
      }
    };

    buttons.forEach((btn, idx) => {
      if (idx === activeIndex) {
        btn.setAttribute("aria-current", "page");
      } else {
        btn.removeAttribute("aria-current");
      }
    });

    panels.forEach((panel, idx) => {
      if (!panel) return;
      const onPaneScroll = () => {
        if (idx === activeIndex) syncTopBarScrolled();
      };
      panel.addEventListener("scroll", onPaneScroll, { passive: true });
      getInnerScrollPanes(panel).forEach((pane) => {
        pane.addEventListener("scroll", onPaneScroll, { passive: true });
      });
    });
    syncTopBarScrolled();

    const activateTab = (index) => {
      const reducedMotion = Boolean(reducedMotionMq && reducedMotionMq.matches);

      if (index === activeIndex) {
        const activePanel = panels[activeIndex];
        if (activePanel) {
          const scrollOpts = { top: 0, behavior: reducedMotion ? "instant" : "smooth" };
          activePanel.scrollTo(scrollOpts);
          getInnerScrollPanes(activePanel).forEach((pane) => {
            if (pane.scrollTop > 0) pane.scrollTo(scrollOpts);
          });
        }
        return;
      }

      const prevPanel = panels[activeIndex];
      const nextPanel = panels[index];
      if (!prevPanel || !nextPanel) return;

      closeAllMd3Menus(false);

      const canAnimate = typeof nextPanel.animate === "function";

      let visualOutgoing = prevPanel;
      let outgoingIndex = activeIndex;
      let outgoingStartX = 0;
      let outgoingStartY = 0;
      let outgoingStartScale = 1;
      let outgoingStartOpacity = 1;
      let incomingStartX = null;
      let incomingStartY = null;
      let incomingStartScale = null;
      let incomingStartOpacity = 0;

      if (canAnimate && currentTransition) {
        const prevLiveOpacity = readOpacity(prevPanel);
        const prevLiveTf = readTransformState(prevPanel);
        const oldOut = currentTransition.outgoing;
        const oldOutOpacity = oldOut ? readOpacity(oldOut) : 0;
        const oldOutTf = oldOut ? readTransformState(oldOut) : { x: 0, y: 0, scale: 1 };

        if (nextPanel === oldOut && prevLiveOpacity < 0.06 && oldOutOpacity > 0.08) {
          visualOutgoing = null;
          incomingStartX = oldOutTf.x;
          incomingStartY = oldOutTf.y;
          incomingStartScale = oldOutTf.scale;
          incomingStartOpacity = oldOutOpacity;
        } else if (prevLiveOpacity < 0.08 && oldOut && oldOutOpacity > prevLiveOpacity) {
          visualOutgoing = oldOut;
          outgoingIndex = currentTransition.outgoingIndex;
          outgoingStartX = oldOutTf.x;
          outgoingStartY = oldOutTf.y;
          outgoingStartScale = oldOutTf.scale;
          outgoingStartOpacity = oldOutOpacity;
        } else {
          visualOutgoing = prevPanel;
          outgoingIndex = activeIndex;
          outgoingStartX = prevLiveTf.x;
          outgoingStartY = prevLiveTf.y;
          outgoingStartScale = prevLiveTf.scale;
          outgoingStartOpacity = prevLiveOpacity;
          if (nextPanel === oldOut && oldOutOpacity > 0.08) {
            incomingStartX = oldOutTf.x;
            incomingStartY = oldOutTf.y;
            incomingStartScale = oldOutTf.scale;
            incomingStartOpacity = oldOutOpacity;
          }
        }
      }

      const direction = index > outgoingIndex ? 1 : -1;
      const stepSpan = Math.max(1, Math.abs(index - outgoingIndex));

      if (
        visualOutgoing &&
        document.activeElement &&
        visualOutgoing.contains(document.activeElement) &&
        typeof document.activeElement.blur === "function"
      ) {
        document.activeElement.blur();
      }

      latestTxId += 1;
      const txId = latestTxId;

      if (currentTransition) {
        currentTransition.anims.forEach((anim) => anim.cancel());
        currentTransition = null;
      }

      buttons.forEach((btn, idx) => {
        const isTarget = idx === index;
        btn.classList.toggle("active", isTarget);
        if (isTarget) {
          btn.setAttribute("aria-current", "page");
        } else {
          btn.removeAttribute("aria-current");
        }
      });

      panels.forEach((panel, idx) => {
        if (!panel) return;
        const isTarget = idx === index;
        const isOutgoing = canAnimate && panel === visualOutgoing && !isTarget;
        panel.classList.toggle("active", isTarget);
        panel.classList.toggle("leaving", isOutgoing);
        panel.classList.toggle("animating", canAnimate && isTarget);
      });

      activeIndex = index;
      if (UI.stores && UI.stores.app && typeof UI.stores.app.setActiveTab === "function") {
        UI.stores.app.setActiveTab(nextPanel.id);
      }
      syncTopBarScrolled();
      if (nextPanel.id === "panel-display" && UI.sim) {
        UI.sim.sync(true);
      }

      if (!canAnimate) return;

      const anims = [];
      let exitDone = !visualOutgoing;
      let enterDone = false;
      const maybeClearTransition = () => {
        if (exitDone && enterDone && currentTransition && currentTransition.id === txId) {
          currentTransition = null;
        }
      };

      if (reducedMotion) {
        const reducedOpts = { duration: 150, easing: "cubic-bezier(0, 0, 0.2, 1)" };

        if (visualOutgoing) {
          const exitOpacity = visualOutgoing.animate(
            [{ opacity: outgoingStartOpacity }, { opacity: 0 }],
            { ...reducedOpts, fill: "forwards" }
          );
          anims.push(exitOpacity);
          exitOpacity.onfinish = () => {
            if (txId !== latestTxId) return;
            visualOutgoing.classList.remove("leaving", "animating");
            exitOpacity.cancel();
            if (currentTransition && currentTransition.id === txId) {
              currentTransition.outgoing = null;
            }
            exitDone = true;
            maybeClearTransition();
          };
        }

        const enterOpacity = nextPanel.animate(
          [{ opacity: incomingStartOpacity }, { opacity: 1 }],
          reducedOpts
        );
        anims.push(enterOpacity);
        enterOpacity.onfinish = () => {
          if (txId !== latestTxId) return;
          nextPanel.classList.remove("animating");
          enterDone = true;
          maybeClearTransition();
        };
      } else {
        const isRailAxisY = cachedWindowWidth >= 768;
        const spatialDuration = 380;
        const baseScale = isRailAxisY ? 0.988 : 0.985;

        let slideDist = 0;
        let exitEndX = 0;
        let exitEndY = 0;
        if (isRailAxisY) {
          slideDist = Math.round(
            Math.min(88, Math.max(54, cachedViewportHeight * 0.09)) + (stepSpan - 1) * 10
          );
          const exitDistY = Math.round(slideDist * 0.76);
          exitEndY =
            direction > 0
              ? Math.min(-exitDistY, outgoingStartY - 18)
              : Math.max(exitDistY, outgoingStartY + 18);
        } else {
          const contentWidth = Math.min(692, Math.max(280, cachedViewportWidth - 28));
          slideDist = Math.round(
            Math.min(136, Math.max(84, contentWidth * 0.19)) + (stepSpan - 1) * 14
          );
          const exitDistX = Math.round(slideDist * 0.76);
          exitEndX =
            direction > 0
              ? Math.min(-exitDistX, outgoingStartX - 24)
              : Math.max(exitDistX, outgoingStartX + 24);
        }

        if (visualOutgoing) {
          const exitFadeMs = Math.max(
            75,
            Math.round(140 * Math.min(1, outgoingStartOpacity))
          );

          const exitTransform = visualOutgoing.animate(
            [
              {
                transform: `translate3d(${outgoingStartX}px, ${outgoingStartY}px, 0) scale(${outgoingStartScale})`,
              },
              { transform: `translate3d(${exitEndX}px, ${exitEndY}px, 0) scale(${baseScale})` },
            ],
            {
              duration: spatialDuration,
              easing: spatialSpringEasing,
              fill: "forwards",
            }
          );
          const exitOpacity = visualOutgoing.animate(
            [{ opacity: outgoingStartOpacity }, { opacity: 0 }],
            {
              duration: exitFadeMs,
              easing: "cubic-bezier(0.3, 0, 0.8, 0.25)",
              fill: "forwards",
            }
          );
          anims.push(exitTransform, exitOpacity);
          exitOpacity.onfinish = () => {
            if (txId !== latestTxId) return;
            visualOutgoing.classList.remove("leaving", "animating");
            exitTransform.cancel();
            exitOpacity.cancel();
            if (currentTransition && currentTransition.id === txId) {
              currentTransition.outgoing = null;
            }
            exitDone = true;
            maybeClearTransition();
          };
        }

        const enterFadeMs = visualOutgoing ? 255 : 185;
        const enterStartX = incomingStartX ?? (isRailAxisY ? 0 : direction * slideDist);
        const enterStartY = incomingStartY ?? (isRailAxisY ? direction * slideDist : 0);
        const enterStartScale = incomingStartScale ?? baseScale;
        const handoffOpacity = incomingStartOpacity + (1 - incomingStartOpacity) * 0.18;
        const directFade = !visualOutgoing || incomingStartOpacity > 0.12;
        const enterOpacityFrames = directFade
          ? [{ opacity: incomingStartOpacity }, { opacity: 1 }]
          : [
              {
                opacity: incomingStartOpacity,
                offset: 0,
                easing: "cubic-bezier(0.2, 0, 0.6, 1)",
              },
              {
                opacity: handoffOpacity,
                offset: 0.16,
                easing: "cubic-bezier(0, 0, 0.2, 1)",
              },
              { opacity: 1, offset: 1 },
            ];

        const enterTransform = nextPanel.animate(
          [
            {
              transform: `translate3d(${enterStartX}px, ${enterStartY}px, 0) scale(${enterStartScale})`,
            },
            { transform: "translate3d(0, 0, 0) scale(1)" },
          ],
          {
            duration: spatialDuration,
            easing: spatialSpringEasing,
          }
        );
        const enterOpacity = nextPanel.animate(enterOpacityFrames, {
          duration: enterFadeMs,
          easing: directFade ? "cubic-bezier(0, 0, 0.2, 1)" : "linear",
        });
        anims.push(enterTransform, enterOpacity);
        enterTransform.onfinish = () => {
          if (txId !== latestTxId) return;
          nextPanel.classList.remove("animating");
          enterDone = true;
          maybeClearTransition();
        };
      }

      currentTransition = {
        id: txId,
        outgoing: visualOutgoing,
        outgoingIndex,
        incoming: nextPanel,
        anims,
      };
    };

    buttons.forEach((button, index) => {
      let pointerSeq = 0;
      let pendingClickSeq = 0;
      button.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        if (e.pointerType === "mouse" || e.pointerType === "pen") {
          pointerSeq += 1;
          const seq = pointerSeq;
          pendingClickSeq = seq;
          const clearSeq = () => {
            window.removeEventListener("pointerup", clearSeq);
            window.removeEventListener("pointercancel", clearSeq);
            setTimeout(() => {
              if (pendingClickSeq === seq) pendingClickSeq = 0;
            }, 0);
          };
          window.addEventListener("pointerup", clearSeq, { passive: true });
          window.addEventListener("pointercancel", clearSeq, { passive: true });
          activateTab(index);
        }
      });
      button.addEventListener("click", (e) => {
        if (pendingClickSeq !== 0 && e.detail !== 0) {
          pendingClickSeq = 0;
          return;
        }
        activateTab(index);
      });
    });
  }

  let edgeToEdgeListenersBound = false;

  function setupEdgeToEdgeInsets() {
    if (!edgeToEdgeListenersBound) {
      edgeToEdgeListenersBound = true;
      const root = document.documentElement;
      let portraitTopFloorPx = 0;
      let lastAppliedFloor = "";
      let updatingFloor = false;

      const syncTopFloor = () => {
        if (updatingFloor) return;
        const isPortrait = window.innerHeight >= window.innerWidth;
        if (!isPortrait) {
          if (lastAppliedFloor !== "0px") {
            updatingFloor = true;
            lastAppliedFloor = "0px";
            root.style.setProperty("--bootvine-inset-top-floor", "0px");
            updatingFloor = false;
          }
          return;
        }
        const rawTop =
          root.style.getPropertyValue("--safe-area-inset-top") ||
          getComputedStyle(root).getPropertyValue("--window-inset-top");
        const parsed = parseFloat(rawTop);
        if (Number.isFinite(parsed) && parsed > portraitTopFloorPx) {
          portraitTopFloorPx = parsed;
        }
        if (portraitTopFloorPx > 0) {
          const nextFloor = `${portraitTopFloorPx}px`;
          if (lastAppliedFloor !== nextFloor) {
            updatingFloor = true;
            lastAppliedFloor = nextFloor;
            root.style.setProperty("--bootvine-inset-top-floor", nextFloor);
            updatingFloor = false;
          }
        }
      };

      const observer = new MutationObserver(syncTopFloor);
      observer.observe(root, { attributes: true, attributeFilter: ["style"] });
      window.addEventListener("resize", syncTopFloor, { passive: true });
      syncTopFloor();
    }

    if (typeof window.ksu === "undefined") return;
    try {
      if (typeof window.ksu.enableEdgeToEdge === "function") {
        window.ksu.enableEdgeToEdge(true);
      } else if (typeof window.ksu.enableInsets === "function") {
        window.ksu.enableInsets(true);
      } else if (typeof window.ksu.fullScreen === "function") {
        window.ksu.fullScreen(true);
      }
    } catch (_) {}
  }

  function dismissStartupOverlay() {
    const overlay = document.getElementById("startupOverlay");
    if (!overlay || overlay.classList.contains("hidden")) return;
    overlay.classList.add("dismissing");
    setTimeout(() => {
      overlay.classList.add("hidden");
      overlay.classList.remove("dismissing");
    }, 230);
  }

  function revealStartupTimeoutPanel() {
    const panel = document.getElementById("startupTimeoutPanel");
    if (panel) {
      panel.classList.remove("hidden");
    }
  }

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

  function closeAllMd3Menus(keepResMenu = false, restoreFocusRecord = null) {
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
    if (!keepResMenu && UI.sim && typeof UI.sim.closeResMenu === "function") {
      if (UI.sim.closeResMenu()) {
        closedAny = true;
      }
    }
    return closedAny;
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
    closeAllMd3Menus(false);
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
    document.querySelectorAll("select.md-select").forEach((select) => {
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
      if (select.closest("#appearanceSheet")) {
        menuEl.dataset.ownerSheet = "appearanceSheet";
      }
      document.body.appendChild(menuEl);

      const rec = { select, wrap, trigger, valueEl, menuEl, lastSig: "" };
      md3SelectRecords.push(rec);

      trigger.addEventListener("click", (e) => {
        e.stopPropagation();
        if (menuEl.hidden) {
          openMd3SelectMenu(rec);
        } else {
          closeAllMd3Menus(false);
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
          closeAllMd3Menus(false, rec);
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
        closeAllMd3Menus(false, rec);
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
          closeAllMd3Menus(false, rec);
        } else if (e.key === "Tab") {
          closeAllMd3Menus(false);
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
          closeAllMd3Menus(true);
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
            closeAllMd3Menus(false);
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
    document.querySelectorAll("input.md-slider").forEach((input) => {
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

  UI.nav = {
    bindTabNavigation,
    setupEdgeToEdgeInsets,
    dismissStartupOverlay,
    revealStartupTimeoutPanel,
    bindMd3Selects,
    syncMd3Selects,
    bindMd3Sliders,
    syncMd3Sliders,
    closeAllMd3Menus,
    pushOverlay,
    popOverlay,
    closeTopOverlay,
    hasOpenOverlay,
    syncDirtyHistoryGuard,
    bindKeyboardAvoidance,
  };
}
