(() => {
  "use strict";

  const STORAGE_KEY = "adhkar_app_state_v1";
  const PREFS_KEY = "adhkar_app_prefs_v1";
  const RING_CIRCUMFERENCE = 2 * Math.PI * 61; // ~383.274
  const FONT_STEPS = [1.35, 1.55, 1.75, 2.0, 2.25];
  const arabicNum = new Intl.NumberFormat("ar-EG");

  const fmt = (n) => arabicNum.format(n);

  function getTodayKey() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function getDefaultPeriod() {
    const hour = new Date().getHours();
    return hour >= 15 || hour < 3 ? "evening" : "morning";
  }

  function createEmptyPeriodState(period) {
    const items = ADHKAR_DATA[period];
    const progress = {};
    for (const item of items) {
      progress[item.id] = { count: 0, skipped: false };
    }
    return {
      currentIndex: 0,
      showComplete: false,
      progress
    };
  }

  function loadState() {
    const today = getTodayKey();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.date === today && parsed.periods) {
          // Ensure all current IDs exist
          for (const period of ["morning", "evening"]) {
            if (!parsed.periods[period]) {
              parsed.periods[period] = createEmptyPeriodState(period);
            } else {
              for (const item of ADHKAR_DATA[period]) {
                if (!parsed.periods[period].progress[item.id]) {
                  parsed.periods[period].progress[item.id] = { count: 0, skipped: false };
                }
              }
            }
          }
          return parsed;
        }
      }
    } catch {
      // Fallback to fresh state
    }

    return {
      date: today,
      activePeriod: getDefaultPeriod(),
      periods: {
        morning: createEmptyPeriodState("morning"),
        evening: createEmptyPeriodState("evening")
      }
    };
  }

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          fontStep: typeof parsed.fontStep === "number" ? parsed.fontStep : 2,
          soundEnabled: Boolean(parsed.soundEnabled)
        };
      }
    } catch {
      // Ignore storage errors
    }
    return { fontStep: 2, soundEnabled: false };
  }

  // State
  const state = loadState();
  const prefs = loadPrefs();
  let drawerFilter = "all";
  let advanceTimer = null;
  let toastTimer = null;
  let audioCtx = null;

  // DOM References
  const htmlEl = document.documentElement;
  const metaThemeColor = document.getElementById("meta-theme-color");
  const tabMorning = document.getElementById("tab-morning");
  const tabEvening = document.getElementById("tab-evening");
  const fontDecBtns = document.querySelectorAll('[data-action="font-dec"]');
  const fontIncBtns = document.querySelectorAll('[data-action="font-inc"]');
  const soundBtns = document.querySelectorAll('[data-action="sound"]');
  const btnOpenList = document.getElementById("btn-open-list");
  const btnCloseList = document.getElementById("btn-close-list");
  const resetBtns = document.querySelectorAll('[data-action="reset"]');

  const progressLabel = document.getElementById("progress-label");
  const skippedPill = document.getElementById("skipped-pill");
  const progressPercent = document.getElementById("progress-percent");
  const progressBar = document.getElementById("session-progressbar");
  const progressFill = document.getElementById("progress-fill");

  const dhikrView = document.getElementById("dhikr-view");
  const dhikrCard = document.getElementById("dhikr-card");
  const dhikrIndexEl = document.getElementById("dhikr-index");
  const dhikrStatusBadge = document.getElementById("dhikr-status-badge");
  const dhikrTitleEl = document.getElementById("dhikr-title");
  const dhikrClickZone = document.getElementById("dhikr-click-zone");
  const dhikrPrefixEl = document.getElementById("dhikr-prefix");
  const dhikrTextEl = document.getElementById("dhikr-text");
  const dhikrVirtueEl = document.getElementById("dhikr-virtue");
  const dhikrSourceEl = document.getElementById("dhikr-source");

  const btnPrev = document.getElementById("btn-prev");
  const btnCount = document.getElementById("btn-count");
  const btnSkip = document.getElementById("btn-skip");
  const ringProgress = document.getElementById("ring-progress");
  const counterRemaining = document.getElementById("counter-remaining");
  const counterCaption = document.getElementById("counter-caption");
  const counterRipple = document.getElementById("counter-ripple");

  const completeView = document.getElementById("complete-view");
  const completeHeading = document.getElementById("complete-heading");
  const completeSummary = document.getElementById("complete-summary");
  const statDone = document.getElementById("stat-done");
  const statSkipped = document.getElementById("stat-skipped");
  const statRecitations = document.getElementById("stat-recitations");
  const btnReviewSkipped = document.getElementById("btn-review-skipped");
  const btnSwitchOtherPeriod = document.getElementById("btn-switch-other-period");
  const btnRestartSession = document.getElementById("btn-restart-session");

  const drawerBackdrop = document.getElementById("drawer-backdrop");
  const listDrawer = document.getElementById("list-drawer");
  const drawerTitle = document.getElementById("drawer-title");
  const filterChips = document.querySelectorAll(".filter-chip");
  const adhkarListEl = document.getElementById("adhkar-list");

  const resetDialog = document.getElementById("reset-dialog");
  const btnConfirmReset = document.getElementById("btn-confirm-reset");
  const btnCancelReset = document.getElementById("btn-cancel-reset");

  const toastEl = document.getElementById("toast");

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage errors
    }
  }

  function getPeriodItems(period = state.activePeriod) {
    return ADHKAR_DATA[period];
  }

  function getPeriodState(period = state.activePeriod) {
    return state.periods[period];
  }

  function getItemProgress(item, period = state.activePeriod) {
    return getPeriodState(period).progress[item.id];
  }

  function isItemDone(item, period = state.activePeriod) {
    const p = getItemProgress(item, period);
    return p.count >= item.count;
  }

  function playFeedbackSound(type = "tick") {
    if (!prefs.soundEnabled) return;
    try {
      if (!audioCtx) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return;
        audioCtx = new AudioContextClass();
      }
      if (audioCtx.state === "suspended") {
        audioCtx.resume();
      }

      const now = audioCtx.currentTime;
      if (type === "tick") {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(520, now);
        osc.frequency.exponentialRampToValueAtTime(260, now + 0.045);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.055);
      } else if (type === "complete") {
        const notes = [523.25, 659.25];
        notes.forEach((freq, idx) => {
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          const start = now + idx * 0.08;
          osc.type = "triangle";
          osc.frequency.setValueAtTime(freq, start);
          gain.gain.setValueAtTime(0.07, start);
          gain.gain.exponentialRampToValueAtTime(0.001, start + 0.2);
          osc.connect(gain);
          gain.connect(audioCtx.destination);
          osc.start(start);
          osc.stop(start + 0.22);
        });
      }
    } catch {
      // Ignore audio errors
    }
  }

  function showToast(message) {
    if (toastTimer) clearTimeout(toastTimer);
    toastEl.textContent = message;
    toastEl.hidden = false;
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 2200);
  }

  function triggerCounterAnimation() {
    counterRipple.classList.remove("is-animating");
    void counterRipple.offsetWidth;
    counterRipple.classList.add("is-animating");

    dhikrCard.classList.remove("is-pulse");
    void dhikrCard.offsetWidth;
    dhikrCard.classList.add("is-pulse");
    setTimeout(() => dhikrCard.classList.remove("is-pulse"), 130);
  }

  function findNextTargetIndex(fromIndex) {
    const items = getPeriodItems();
    const pState = getPeriodState();

    // 1. Prefer next unskipped incomplete item after fromIndex
    for (let i = fromIndex + 1; i < items.length; i++) {
      const prog = pState.progress[items[i].id];
      if (prog.count < items[i].count && !prog.skipped) {
        return i;
      }
    }
    // 2. Wrap around to check earlier unskipped incomplete items
    for (let i = 0; i < fromIndex; i++) {
      const prog = pState.progress[items[i].id];
      if (prog.count < items[i].count && !prog.skipped) {
        return i;
      }
    }
    return -1; // All items are either done or skipped
  }

  function handleCount() {
    const pState = getPeriodState();
    if (pState.showComplete) return;

    if (advanceTimer) {
      clearTimeout(advanceTimer);
      advanceTimer = null;
    }

    const items = getPeriodItems();
    const item = items[pState.currentIndex];
    const prog = pState.progress[item.id];

    // If already done, clicking moves to next pending dhikr
    if (prog.count >= item.count) {
      const nextIdx = findNextTargetIndex(pState.currentIndex);
      if (nextIdx !== -1) {
        pState.currentIndex = nextIdx;
      } else {
        pState.showComplete = true;
      }
      saveState();
      render();
      return;
    }

    prog.count += 1;
    prog.skipped = false;
    triggerCounterAnimation();

    if (prog.count >= item.count) {
      playFeedbackSound("complete");
      dhikrCard.classList.add("is-completed-flash");
      saveState();
      render();

      advanceTimer = setTimeout(() => {
        dhikrCard.classList.remove("is-completed-flash");
        const nextIdx = findNextTargetIndex(pState.currentIndex);
        if (nextIdx !== -1) {
          pState.currentIndex = nextIdx;
        } else {
          pState.showComplete = true;
        }
        saveState();
        render();
        advanceTimer = null;
      }, 320);
    } else {
      playFeedbackSound("tick");
      saveState();
      render();
    }
  }

  function handleSkip() {
    const pState = getPeriodState();
    if (pState.showComplete) return;

    if (advanceTimer) {
      clearTimeout(advanceTimer);
      advanceTimer = null;
      dhikrCard.classList.remove("is-completed-flash");
    }

    const items = getPeriodItems();
    const item = items[pState.currentIndex];
    const prog = pState.progress[item.id];

    // Only mark as skipped if not already finished
    if (prog.count < item.count) {
      prog.skipped = true;
      showToast(`تم تخطي: ${item.title}`);
    }

    // Move to next item in order if available, or next unskipped, else completion
    if (pState.currentIndex < items.length - 1) {
      const nextUnfinished = findNextTargetIndex(pState.currentIndex);
      if (nextUnfinished !== -1) {
        pState.currentIndex = nextUnfinished;
      } else {
        pState.showComplete = true;
      }
    } else {
      const earlierUnfinished = findNextTargetIndex(pState.currentIndex);
      if (earlierUnfinished !== -1) {
        pState.currentIndex = earlierUnfinished;
      } else {
        pState.showComplete = true;
      }
    }

    saveState();
    render();
  }

  function handlePrev() {
    const pState = getPeriodState();
    if (pState.showComplete) return;

    if (advanceTimer) {
      clearTimeout(advanceTimer);
      advanceTimer = null;
    }

    if (pState.currentIndex > 0) {
      pState.currentIndex -= 1;
      saveState();
      render();
    }
  }

  function switchPeriod(period) {
    if (state.activePeriod === period) return;
    if (advanceTimer) {
      clearTimeout(advanceTimer);
      advanceTimer = null;
    }
    state.activePeriod = period;
    saveState();
    render();
  }

  function jumpToDhikr(index) {
    const pState = getPeriodState();
    pState.currentIndex = index;
    pState.showComplete = false;
    saveState();
    closeDrawer();
    render();
  }

  function reviewSkipped() {
    const items = getPeriodItems();
    const pState = getPeriodState();
    const firstSkipped = items.findIndex((item) => {
      const prog = pState.progress[item.id];
      return prog.skipped && prog.count < item.count;
    });
    if (firstSkipped !== -1) {
      // Unskip skipped items so user can flow cleanly through them
      for (const item of items) {
        const prog = pState.progress[item.id];
        if (prog.skipped && prog.count < item.count) {
          prog.skipped = false;
        }
      }
      pState.currentIndex = firstSkipped;
      pState.showComplete = false;
      saveState();
      render();
    }
  }

  function resetCurrentPeriod() {
    if (advanceTimer) {
      clearTimeout(advanceTimer);
      advanceTimer = null;
    }
    state.periods[state.activePeriod] = createEmptyPeriodState(state.activePeriod);
    saveState();
    render();
    showToast("تمت إعادة الأذكار من البداية");
  }

  function applyFontScale() {
    const size = FONT_STEPS[prefs.fontStep] || 1.75;
    document.documentElement.style.setProperty("--dhikr-font-size", `${size}rem`);
    fontDecBtns.forEach((btn) => {
      btn.disabled = prefs.fontStep <= 0;
    });
    fontIncBtns.forEach((btn) => {
      btn.disabled = prefs.fontStep >= FONT_STEPS.length - 1;
    });
  }

  function applySoundPref() {
    soundBtns.forEach((btn) => {
      btn.setAttribute("aria-pressed", String(prefs.soundEnabled));
    });
  }

  function openDrawer() {
    renderDrawerList();
    drawerBackdrop.hidden = false;
    listDrawer.classList.add("is-open");
    listDrawer.setAttribute("aria-hidden", "false");
    btnCloseList.focus();
  }

  function closeDrawer() {
    listDrawer.classList.remove("is-open");
    listDrawer.setAttribute("aria-hidden", "true");
    drawerBackdrop.hidden = true;
  }

  function isModalOrDrawerOpen() {
    return resetDialog.open || listDrawer.classList.contains("is-open");
  }

  function computeStats(period = state.activePeriod) {
    const items = getPeriodItems(period);
    const pState = getPeriodState(period);
    let doneCount = 0;
    let skippedCount = 0;
    let totalRecitations = 0;

    for (const item of items) {
      const prog = pState.progress[item.id];
      totalRecitations += prog.count;
      if (prog.count >= item.count) {
        doneCount += 1;
      } else if (prog.skipped) {
        skippedCount += 1;
      }
    }

    return {
      total: items.length,
      doneCount,
      skippedCount,
      totalRecitations
    };
  }

  function renderDrawerList() {
    const items = getPeriodItems();
    const pState = getPeriodState();
    const isMorning = state.activePeriod === "morning";
    drawerTitle.textContent = isMorning ? "قائمة أذكار الصباح" : "قائمة أذكار المساء";

    adhkarListEl.innerHTML = "";
    let visibleCount = 0;

    items.forEach((item, idx) => {
      const prog = pState.progress[item.id];
      const done = prog.count >= item.count;
      const skipped = !done && prog.skipped;

      if (drawerFilter === "done" && !done) return;
      if (drawerFilter === "skipped" && !skipped) return;
      if (drawerFilter === "remaining" && (done || skipped)) return;

      visibleCount += 1;
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "list-item-btn";
      if (!pState.showComplete && idx === pState.currentIndex) {
        btn.classList.add("is-current");
      }

      const info = document.createElement("div");
      info.className = "list-item-info";

      const title = document.createElement("span");
      title.className = "list-item-title";
      title.textContent = `${fmt(idx + 1)}. ${item.title}`;

      const sub = document.createElement("span");
      sub.className = "list-item-sub";
      sub.textContent = `${fmt(prog.count)} من ${fmt(item.count)} ${item.count === 1 ? "مرة" : "مرات"}`;

      info.append(title, sub);

      const tag = document.createElement("span");
      tag.className = "list-item-tag";
      if (done) {
        tag.classList.add("is-done");
        tag.textContent = "مكتمل ✓";
      } else if (skipped) {
        tag.classList.add("is-skipped");
        tag.textContent = "متخطّى";
      } else {
        tag.classList.add("is-pending");
        tag.textContent = `متبقي ${fmt(item.count - prog.count)}`;
      }

      btn.append(info, tag);
      btn.addEventListener("click", () => jumpToDhikr(idx));
      li.appendChild(btn);
      adhkarListEl.appendChild(li);
    });

    if (visibleCount === 0) {
      const empty = document.createElement("li");
      empty.className = "list-empty";
      empty.textContent = "لا توجد أذكار في هذا التصنيف حالياً.";
      adhkarListEl.appendChild(empty);
    }
  }

  function render() {
    const period = state.activePeriod;
    const isMorning = period === "morning";
    htmlEl.setAttribute("data-period", period);
    if (metaThemeColor) {
      metaThemeColor.setAttribute("content", isMorning ? "#faf7f0" : "#f6f7fa");
    }

    // Period tabs
    tabMorning.classList.toggle("is-active", isMorning);
    tabMorning.setAttribute("aria-selected", String(isMorning));
    tabEvening.classList.toggle("is-active", !isMorning);
    tabEvening.setAttribute("aria-selected", String(!isMorning));

    // Stats & Progress Bar
    const stats = computeStats(period);
    const pct = Math.round((stats.doneCount / stats.total) * 100);
    progressLabel.textContent = `أتممت ${fmt(stats.doneCount)} من ${fmt(stats.total)} ذكراً`;
    progressPercent.textContent = `${fmt(pct)}٪`;
    progressBar.setAttribute("aria-valuenow", String(pct));
    progressFill.style.width = `${pct}%`;

    if (stats.skippedCount > 0) {
      skippedPill.hidden = false;
      skippedPill.textContent = `متخطّى: ${fmt(stats.skippedCount)}`;
    } else {
      skippedPill.hidden = true;
    }

    const pState = getPeriodState(period);

    // Toggle Active vs Completion View
    if (pState.showComplete) {
      dhikrView.hidden = true;
      completeView.hidden = false;

      statDone.textContent = fmt(stats.doneCount);
      statSkipped.textContent = fmt(stats.skippedCount);
      statRecitations.textContent = fmt(stats.totalRecitations);

      if (stats.skippedCount > 0) {
        completeHeading.textContent = "أنهيت الجولة!";
        completeSummary.textContent = `أتممت ${fmt(stats.doneCount)} ذكراً وتخطّيت ${fmt(stats.skippedCount)} ${stats.skippedCount === 1 ? "ذكراً" : "أذكار"}. يمكنك العودة لإتمام الأذكار المتخطّاة في أي وقت.`;
        btnReviewSkipped.hidden = false;
      } else {
        completeHeading.textContent = "تقبّل الله منك!";
        completeSummary.textContent = isMorning
          ? "أتممت جميع أذكار الصباح بحمد الله. جعله الله يوماً مباركاً ومليئاً بالسكينة."
          : "أتممت جميع أذكار المساء بحمد الله. جعله الله مساءً آمناً ومطمئناً.";
        btnReviewSkipped.hidden = true;
      }

      btnSwitchOtherPeriod.textContent = isMorning
        ? "الانتقال لأذكار المساء"
        : "الانتقال لأذكار الصباح";
    } else {
      dhikrView.hidden = false;
      completeView.hidden = true;

      const items = getPeriodItems(period);
      const item = items[pState.currentIndex];
      const prog = pState.progress[item.id];
      const done = prog.count >= item.count;
      const remaining = Math.max(0, item.count - prog.count);

      dhikrIndexEl.textContent = `الذكر ${fmt(pState.currentIndex + 1)} من ${fmt(items.length)}`;
      dhikrTitleEl.textContent = item.title;

      if (done) {
        dhikrStatusBadge.hidden = false;
        dhikrStatusBadge.className = "status-badge is-done";
        dhikrStatusBadge.textContent = "مكتمل ✓";
      } else if (prog.skipped) {
        dhikrStatusBadge.hidden = false;
        dhikrStatusBadge.className = "status-badge is-skipped";
        dhikrStatusBadge.textContent = "تم تخطيه سابقاً";
      } else {
        dhikrStatusBadge.hidden = true;
      }

      if (item.prefix) {
        dhikrPrefixEl.hidden = false;
        dhikrPrefixEl.textContent = item.prefix;
      } else {
        dhikrPrefixEl.hidden = true;
        dhikrPrefixEl.textContent = "";
      }

      dhikrTextEl.textContent = item.text;
      dhikrVirtueEl.textContent = item.virtue;
      dhikrSourceEl.textContent = item.source;

      // Counter ring
      const ratio = Math.min(1, prog.count / item.count);
      const offset = RING_CIRCUMFERENCE * (1 - ratio);
      ringProgress.style.strokeDasharray = `${RING_CIRCUMFERENCE}`;
      ringProgress.style.strokeDashoffset = `${offset}`;
      btnCount.classList.toggle("is-done", done);

      if (done) {
        counterRemaining.textContent = "✓";
        counterCaption.textContent = "مكتمل • اضغط للتالي";
      } else {
        counterRemaining.textContent = fmt(remaining);
        counterCaption.textContent =
          item.count === 1
            ? "مرة واحدة"
            : `${fmt(prog.count)} / ${fmt(item.count)}`;
      }

      btnPrev.disabled = pState.currentIndex === 0;
    }

    if (listDrawer.classList.contains("is-open")) {
      renderDrawerList();
    }
  }

  // Event Listeners
  tabMorning.addEventListener("click", () => switchPeriod("morning"));
  tabEvening.addEventListener("click", () => switchPeriod("evening"));

  btnCount.addEventListener("click", handleCount);
  dhikrClickZone.addEventListener("click", handleCount);
  btnSkip.addEventListener("click", handleSkip);
  btnPrev.addEventListener("click", handlePrev);

  fontDecBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      if (prefs.fontStep > 0) {
        prefs.fontStep -= 1;
        applyFontScale();
        savePrefs();
      }
    });
  });

  fontIncBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      if (prefs.fontStep < FONT_STEPS.length - 1) {
        prefs.fontStep += 1;
        applyFontScale();
        savePrefs();
      }
    });
  });

  soundBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      prefs.soundEnabled = !prefs.soundEnabled;
      applySoundPref();
      savePrefs();
      if (prefs.soundEnabled) {
        playFeedbackSound("tick");
        showToast("تم تفعيل صوت العد");
      } else {
        showToast("تم كتم صوت العد");
      }
    });
  });

  btnOpenList.addEventListener("click", openDrawer);
  btnCloseList.addEventListener("click", closeDrawer);
  drawerBackdrop.addEventListener("click", closeDrawer);

  filterChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      drawerFilter = chip.dataset.filter;
      filterChips.forEach((c) => c.classList.toggle("is-active", c === chip));
      renderDrawerList();
    });
  });

  resetBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      closeDrawer();
      if (typeof resetDialog.showModal === "function") {
        resetDialog.showModal();
      } else if (window.confirm("إعادة البدء من الصفر؟")) {
        resetCurrentPeriod();
      }
    });
  });

  btnConfirmReset.addEventListener("click", () => {
    resetDialog.close();
    resetCurrentPeriod();
  });

  btnCancelReset.addEventListener("click", () => {
    resetDialog.close();
  });

  resetDialog.addEventListener("click", (e) => {
    if (e.target === resetDialog) {
      resetDialog.close();
    }
  });

  btnReviewSkipped.addEventListener("click", reviewSkipped);
  btnSwitchOtherPeriod.addEventListener("click", () => {
    switchPeriod(state.activePeriod === "morning" ? "evening" : "morning");
  });
  btnRestartSession.addEventListener("click", resetCurrentPeriod);

  // Keyboard Controls (Space to count, S / ArrowLeft to skip, ArrowRight for prev, Escape closes drawer)
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && listDrawer.classList.contains("is-open")) {
      closeDrawer();
      return;
    }

    if (isModalOrDrawerOpen()) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const tag = e.target && e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    // Spacebar counts current dhikr (prevents page scroll and prevents double-firing focused buttons)
    if (e.code === "Space" || e.key === " ") {
      e.preventDefault();
      if (e.repeat) return;
      btnCount.classList.add("is-pressed");
      handleCount();
      return;
    }

    // Skip shortcut: ArrowLeft (RTL forward) or S / س
    if (e.key === "ArrowLeft" || e.key === "s" || e.key === "S" || e.key === "س") {
      e.preventDefault();
      if (e.repeat) return;
      handleSkip();
      return;
    }

    // Previous shortcut: ArrowRight (RTL backward)
    if (e.key === "ArrowRight") {
      e.preventDefault();
      if (e.repeat) return;
      handlePrev();
    }
  });

  document.addEventListener("keyup", (e) => {
    if (e.code === "Space" || e.key === " ") {
      btnCount.classList.remove("is-pressed");
    }
  });

  // Initialize
  applyFontScale();
  applySoundPref();
  render();

  // Register offline Service Worker (PWA)
  if (
    "serviceWorker" in navigator &&
    (window.location.protocol === "https:" || window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
  ) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {
        // Ignore registration errors in restricted contexts
      });
    });
  }
})();
