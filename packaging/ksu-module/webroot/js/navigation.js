(() => {
  "use strict";

  const UI = (window.BootvineUI = window.BootvineUI || {});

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
          ".md-nav-item, .md-btn, .md-icon-btn, .md-filter-chip, .seg-btn, .rep-slow-btn, .rep-node-btn, .tui-sim-btn"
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

        window.addEventListener("pointerup", fadeOut, { once: true, passive: true });
        window.addEventListener("pointercancel", fadeOut, { once: true, passive: true });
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

    const syncTopBarScrolled = () => {
      const activePanel = panels[activeIndex];
      if (topBar && activePanel) {
        topBar.classList.toggle("scrolled", activePanel.scrollTop > 6);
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
      panel.addEventListener(
        "scroll",
        () => {
          if (idx === activeIndex) syncTopBarScrolled();
        },
        { passive: true }
      );
    });
    syncTopBarScrolled();

    const activateTab = (index) => {
      const reducedMotion = Boolean(reducedMotionMq && reducedMotionMq.matches);

      if (index === activeIndex) {
        const activePanel = panels[activeIndex];
        if (activePanel) {
          activePanel.scrollTo({ top: 0, behavior: reducedMotion ? "instant" : "smooth" });
        }
        return;
      }

      const prevPanel = panels[activeIndex];
      const nextPanel = panels[index];
      if (!prevPanel || !nextPanel) return;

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
      syncTopBarScrolled();
      if (nextPanel.id === "panel-display" && UI.sim) {
        requestAnimationFrame(() => UI.sim.sync());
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
            setTimeout(() => {
              if (pendingClickSeq === seq) pendingClickSeq = 0;
            }, 0);
          };
          window.addEventListener("pointerup", clearSeq, { once: true, passive: true });
          window.addEventListener("pointercancel", clearSeq, { once: true, passive: true });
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

  function setupEdgeToEdgeInsets() {
    const root = document.documentElement;
    let portraitTopFloorPx = 0;

    const syncTopFloor = () => {
      const isPortrait = window.innerHeight >= window.innerWidth;
      if (!isPortrait) {
        root.style.setProperty("--bootvine-inset-top-floor", "0px");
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
        root.style.setProperty("--bootvine-inset-top-floor", `${portraitTopFloorPx}px`);
      }
    };

    const observer = new MutationObserver(syncTopFloor);
    observer.observe(root, { attributes: true, attributeFilter: ["style"] });
    window.addEventListener("resize", syncTopFloor, { passive: true });
    syncTopFloor();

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

  UI.nav = {
    bindTabNavigation,
    setupEdgeToEdgeInsets,
    dismissStartupOverlay,
    revealStartupTimeoutPanel,
  };
})();
