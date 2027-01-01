(async () => {
  "use strict";

  // ===== DEFAULT SETTINGS =====
  // These are used until different values are chosen in the on-page panel.
  const DEFAULT_SETTINGS = Object.freeze({
    centre: "Killester",
    centreMode: "single",
    customCentres: [],
    dateMode: "any",
    zoomOutClicks: 7,
    excludedRanges: [],
    from: "2026-12-21", // first date to accept (inclusive)
    to: "2027-01-09",   // last date to accept (inclusive)
    autoReload: true,
    minDelaySec: 6,
    maxDelaySec: 10
  });
  const SETTINGS_KEY = "rsa_monitor_settings";
  const RELOAD_DEFAULTS_KEY = "rsa_fast_reload_defaults";
  const RELOAD_DEFAULTS_VERSION = 1;
  const LEGACY_DEFAULT_MIN_DELAY = 20;
  const LEGACY_DEFAULT_MAX_DELAY = 35;
  const CUSTOM_CENTRE_VALUE = "__custom_centre__";
  const ANY_CENTRE_VALUE = "__any_centre__";
  const CUSTOM_CENTRES_VALUE = "__custom_centres__";
  const CENTRE_MODE_SINGLE = "single";
  const CENTRE_MODE_ANY = "any";
  const CENTRE_MODE_CUSTOM = "custom";
  const DATE_MODE_ANY = "any";
  const DATE_MODE_RANGE = "range";
  const MIN_RELOAD_SECONDS = 3;
  const MAX_RELOAD_SECONDS = 3600;
  const MIN_ZOOM_OUT_STEPS = 0;
  const MAX_ZOOM_OUT_STEPS = 20;
  const OPTIONS_COLLAPSED_KEY = "rsa_monitor_options_collapsed";

  // Suggestions for the Test centre box. Other RSA centre names can be typed.
  const CENTRE_SUGGESTIONS = [
    "Athlone",
    "Ballina",
    "Birr",
    "Buncrana",
    "Carlow",
    "Carlow Talbot Hotel",
    "Carrick On Shannon",
    "Castlebar",
    "Cavan",
    "Clifden",
    "Clonmel",
    "Cork (Wilton)",
    "Donegal",
    "Drogheda - Southgate",
    "Dundalk",
    "Dungarvan",
    "Dun Laoghaire / Deansgrange",
    "Ennis",
    "Finglas",
    "Galway (Carnmore)",
    "Galway (Clybaun Hotel)",
    "Gorey",
    "Killarney",
    "Killester",
    "Kilkenny (Govt Buildings)",
    "Kilkenny (O'Loughlin Gaels)",
    "Kilrush",
    "Leixlip - Springfield Hotel",
    "Letterkenny",
    "Limerick - Castlemungret",
    "Limerick - Woodview",
    "Longford",
    "Loughrea",
    "Mallow (Cork Racecourse Mallow)",
    "Mitchelstown",
    "Monaghan",
    "Mulhuddart",
    "Mulhuddart Maple House",
    "Mullingar",
    "Naas",
    "Navan",
    "Nenagh",
    "Newcastle West",
    "Newcastle West (Longcourt House Hotel)",
    "Portlaoise (Maldron Hotel)",
    "Roscommon",
    "Shannon",
    "Skibbereen",
    "Sligo",
    "Tallaght",
    "Thurles",
    "Tipperary",
    "Tralee",
    "Tuam",
    "Tullamore",
    "Waterford",
    "Wexford",
    "Wicklow"
  ];

  // ===== TIMING, ZOOM & HIGHLIGHT SETTINGS =====
  const MIN_START_HOUR = 10;       // Highlights slots from 10:00 onward on the calendar
  const ZOOM_CLICK_DELAY_MS = 100;
  const RETRY_NAVIGATION_LIMIT = 3;
  const SCAN_SETTLE_MS = 3000;     // Keep rescanning after zoom while cards refresh
  const SCAN_POLL_MS = 200;
  const MENU_RETRY_MS = 600;       // Avoid hammering an already-clicked RSA control
  const MAP_CARD_STABLE_MS = 1000; // Require the centre-card list to stop changing
  const MAP_CARD_FALLBACK_SETTLE_MS = 3000;
  const MIN_MAP_CARDS = 2;         // One card is an incomplete map/card list

  const PANEL_ID = "rsa-slot-monitor-panel";
  const CARD_SELECTOR = "app-slot-list-view button.mat-card";
  const CARD_FALLBACK_SELECTOR = "app-slot-list-view mat-card";
  const TITLE_SELECTOR = "h5, h4, h3, h2, mat-card-title, .mat-card-title";
  const DATE_LABEL_SELECTOR = ".date";
  const DATE_LABEL_TEXT_REGEX =
    /\bnext\s+(?:available\s+date|date\s+available)\b/i;

  const MONTH_PATTERN =
    "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|" +
    "jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";

  const MONTHS = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11
  };

  const LABEL_DATE_REGEX = /next\s+(?:available(?:\s+date)?|date(?:\s+available)?)\s*[:\-–—]?\s*/i;
  const UNAVAILABLE_REGEX =
    /\bno availability\b|\bno\s+(?:test\s+)?(?:dates?|appointments?|slots?)\s+(?:(?:are|is)\s+)?(?:currently\s+)?available\b|\bfully booked\b/i;

  // ===== RUNTIME STATE =====
  let isRunning = false;
  let countdownInterval = null;
  let countdownGeneration = 0;
  let runSerial = 0;
  let activeCheckSerial = null;
  let hiddenTabPaused = false;
  let hiddenPauseInterruptedCheck = false;
  let loginWatchTimer = null;
  let audioContext = null;
  let settings = { ...DEFAULT_SETTINGS };
  let startPending = false;
  let monitorCycleStartedAt = Number.isFinite(window.performance?.timeOrigin)
    ? window.performance.timeOrigin
    : Date.now();
  const knownCentres = new Map(
    CENTRE_SUGGESTIONS.map((name) => [getCentreKey(name), name])
  );

  // ===== WORKER-BACKED TIMERS =====
  // Chrome throttles page timers hard once a tab has been hidden for a while.
  // A dedicated worker keeps the monitor's polling and reload countdown moving.
  let timerWorker = null;
  let timerWorkerUnavailable = false;
  let timerWorkerSequence = 0;
  const workerTimeoutCallbacks = new Map();
  const TIMER_WORKER_SOURCE = `
    "use strict";
    const pendingTimeouts = new Map();
    self.onmessage = (event) => {
      const data = event.data || {};
      const id = data.id;
      if (id == null) return;

      if (data.action === "clear") {
        const handle = pendingTimeouts.get(id);
        if (handle != null) {
          clearTimeout(handle);
          pendingTimeouts.delete(id);
        }
        return;
      }

      const delay = Math.max(0, Number(data.ms) || 0);
      const handle = setTimeout(() => {
        pendingTimeouts.delete(id);
        self.postMessage({ id, action: "timeout" });
      }, delay);
      pendingTimeouts.set(id, handle);
    };
  `;

  function initTimerWorker() {
    if (timerWorker || timerWorkerUnavailable) return;

    try {
      // A content script's origin is the RSA page, so a worker script must be
      // loaded from a same-origin Blob rather than chrome-extension://.
      const workerUrl = URL.createObjectURL(
        new Blob([TIMER_WORKER_SOURCE], { type: "text/javascript" })
      );
      const worker = new Worker(workerUrl);
      worker.onmessage = (event) => {
        const data = event.data || {};
        if (data.action !== "timeout") return;

        const finish = workerTimeoutCallbacks.get(data.id);
        if (!finish) return;
        workerTimeoutCallbacks.delete(data.id);
        finish();
      };
      worker.onerror = (event) => {
        console.warn(
          "[RSA Monitor] Timer worker failed; falling back to page timers:",
          event?.message || event
        );
        timerWorkerUnavailable = true;
        if (timerWorker === worker) timerWorker = null;
      };
      timerWorker = worker;
    } catch (err) {
      timerWorkerUnavailable = true;
      console.warn("[RSA Monitor] Could not start timer worker:", err);
    }
  }

  function sleep(ms) {
    const delay = Math.max(0, Number(ms) || 0);

    return new Promise((resolve) => {
      let settled = false;
      let workerId = null;
      let fallbackTimer = null;

      const finish = () => {
        if (settled) return;
        settled = true;
        if (workerId !== null) workerTimeoutCallbacks.delete(workerId);
        if (fallbackTimer !== null) clearTimeout(fallbackTimer);
        resolve();
      };

      if (timerWorker) {
        workerId = ++timerWorkerSequence;
        workerTimeoutCallbacks.set(workerId, finish);
        try {
          timerWorker.postMessage({ id: workerId, ms: delay });
          // If the worker is ever torn down silently, still make progress.
          fallbackTimer = setTimeout(finish, delay + 1000);
        } catch (err) {
          workerTimeoutCallbacks.delete(workerId);
          workerId = null;
          timerWorker = null;
          timerWorkerUnavailable = true;
          fallbackTimer = setTimeout(finish, delay);
        }
      } else {
        fallbackTimer = setTimeout(finish, delay);
      }
    });
  }

  initTimerWorker();

  function normalizeText(value) {
    return (value || "").replace(/\s+/g, " ").trim();
  }

  function normalizeCentreName(value) {
    return normalizeText(value).toLowerCase();
  }

  function getCentreKey(value) {
    // Punctuation, dash styles and accents should not stop "Drogheda - Southgate"
    // from matching "Drogheda – Southgate" (or Killester from Killester (Dublin)).
    return normalizeCentreName(value)
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function normalizeCentreList(values) {
    const result = [];
    const seen = new Set();
    const source = Array.isArray(values) ? values : [];

    for (const value of source) {
      const name = normalizeText(value).slice(0, 120);
      const key = getCentreKey(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      result.push(name);
    }

    return result;
  }

  function splitCentreNames(text) {
    return normalizeCentreList(String(text || "").split(/[\n,;]+/));
  }

  function centreListsEqual(a, b) {
    const left = Array.isArray(a) ? a : [];
    const right = Array.isArray(b) ? b : [];
    if (left.length !== right.length) return false;

    const leftKeys = left.map(getCentreKey).sort();
    const rightKeys = right.map(getCentreKey).sort();
    return leftKeys.every((key, index) => key === rightKeys[index]);
  }

  function isTargetCentre(value) {
    const name = getCentreKey(value);
    if (!name) return false;
    if (settings.centreMode === CENTRE_MODE_ANY) return true;

    const targets =
      settings.centreMode === CENTRE_MODE_CUSTOM
        ? settings.customCentres
        : [settings.centre];

    return targets.some((target) => {
      const targetKey = getCentreKey(target);
      // Exact matching keeps "Carlow" from also matching "Carlow Talbot Hotel"
      // (and Mulhuddart from matching Mulhuddart Maple House).
      return Boolean(targetKey) && targetKey === name;
    });
  }

  function getSinglePreselectCentre() {
    if (settings.centreMode === CENTRE_MODE_SINGLE) return settings.centre;
    if (
      settings.centreMode === CENTRE_MODE_CUSTOM &&
      settings.customCentres.length === 1
    ) {
      return settings.customCentres[0];
    }
    return null;
  }

  function getSearchScopeLabel() {
    if (settings.centreMode === CENTRE_MODE_ANY) return "all centres";
    if (settings.centreMode === CENTRE_MODE_CUSTOM) {
      return settings.customCentres.length === 1
        ? settings.customCentres[0]
        : `${settings.customCentres.length} centres`;
    }
    return settings.centre;
  }

  function getSearchScopeTitleLabel() {
    if (settings.centreMode === CENTRE_MODE_ANY) return "Any centre";
    if (settings.centreMode === CENTRE_MODE_CUSTOM) {
      const label = settings.customCentres.join(", ");
      if (label.length <= 100) return label || "Custom centres";
      return `${settings.customCentres.length} custom centres`;
    }
    return settings.centre;
  }

  function parseDateInput(value) {
    if (typeof value !== "string") return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return null;

    const year = Number(match[1]);
    const monthIndex = Number(match[2]) - 1;
    const day = Number(match[3]);
    if (year < 2000 || year > 2100) return null;

    const date = new Date(year, monthIndex, day);
    if (
      date.getFullYear() !== year ||
      date.getMonth() !== monthIndex ||
      date.getDate() !== day
    ) {
      return null;
    }
    return date;
  }

  function toDateInputValue(date) {
    return [
      String(date.getFullYear()).padStart(4, "0"),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0")
    ].join("-");
  }

  function mergeExcludedRanges(ranges) {
    const sorted = ranges
      .map((range) => ({ from: range.from, to: range.to }))
      .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
    const merged = [];

    for (const range of sorted) {
      const last = merged[merged.length - 1];
      if (!last) {
        merged.push(range);
        continue;
      }

      const lastToDate = parseDateInput(last.to);
      const dayAfterLastTo = lastToDate
        ? new Date(
            lastToDate.getFullYear(),
            lastToDate.getMonth(),
            lastToDate.getDate() + 1
          )
        : null;
      const isAdjacent =
        Boolean(dayAfterLastTo) && toDateInputValue(dayAfterLastTo) === range.from;

      if (range.from <= last.to || isAdjacent) {
        if (range.to > last.to) last.to = range.to;
      } else {
        merged.push(range);
      }
    }

    return merged;
  }

  function normalizeExcludedRanges(value) {
    if (value == null) return [];
    if (!Array.isArray(value)) return null;

    const ranges = [];
    for (const range of value) {
      if (!range || typeof range !== "object") return null;
      const fromDate = parseDateInput(range.from);
      const toDate = parseDateInput(range.to);
      if (!fromDate || !toDate || fromDate > toDate) return null;
      ranges.push({ from: range.from, to: range.to });
    }

    return mergeExcludedRanges(ranges);
  }

  function excludedRangesEqual(a, b) {
    const left = Array.isArray(a) ? a : [];
    const right = Array.isArray(b) ? b : [];
    return (
      left.length === right.length &&
      left.every(
        (range, index) =>
          range.from === right[index].from && range.to === right[index].to
      )
    );
  }

  function formatExcludedRanges(ranges) {
    return (Array.isArray(ranges) ? ranges : [])
      .map((range) =>
        range.from === range.to ? range.from : `${range.from} to ${range.to}`
      )
      .join(", ");
  }

  function parseExcludedDatesInput(text) {
    const raw = String(text || "").trim();
    if (!raw) return { ok: true, ranges: [] };

    const errorMessage =
      "Excluded dates must use YYYY-MM-DD, separated by commas. " +
      "Use 'to' for a range, e.g. 2027-01-12 to 2027-01-15.";
    const entries = raw
      .split(/[\n;,]+/)
      .map((entry) => entry.trim())
      .filter(Boolean);
    const ranges = [];

    for (const entry of entries) {
      const parts = entry
        .split(/\s+(?:to|through|until)\s+|\s*[–—]\s*|\s+-\s+|\s*\.\.\s*/i)
        .map((part) => part.trim());
      if (parts.length < 1 || parts.length > 2) {
        return { ok: false, message: errorMessage };
      }

      const fromText = parts[0];
      const toText = parts[1] || fromText;
      const fromDate = parseDateInput(fromText);
      const toDate = parseDateInput(toText);
      if (!fromDate || !toDate) {
        return { ok: false, message: errorMessage };
      }
      if (fromDate > toDate) {
        return {
          ok: false,
          message: "An excluded date range must start on or before its end date."
        };
      }

      ranges.push({ from: fromText, to: toText });
    }

    return { ok: true, ranges: mergeExcludedRanges(ranges) };
  }

  function getAlertBounds() {
    return {
      from: parseDateInput(settings.from) || parseDateInput(DEFAULT_SETTINGS.from),
      to: parseDateInput(settings.to) || parseDateInput(DEFAULT_SETTINGS.to)
    };
  }

  function formatDate(date) {
    return date.toLocaleDateString("en-IE", {
      day: "numeric",
      month: "short",
      year: "numeric"
    });
  }

  function getAlertWindowLabel() {
    if (settings.dateMode === DATE_MODE_ANY) return "Any date";
    const { from, to } = getAlertBounds();
    return `${formatDate(from)} – ${formatDate(to)}`;
  }

  function getCandidateYears() {
    const currentYear = new Date().getFullYear();
    const { from, to } = getAlertBounds();
    return [...new Set([
      currentYear,
      currentYear + 1,
      from.getFullYear(),
      to.getFullYear()
    ])];
  }

  function normalizeSettings(value) {
    if (!value || typeof value !== "object") return null;

    const centre = normalizeText(value.centre).slice(0, 120);
    const centreMode =
      value.centreMode === CENTRE_MODE_ANY ||
      value.centreMode === CENTRE_MODE_CUSTOM
        ? value.centreMode
        : CENTRE_MODE_SINGLE;
    const customCentres = normalizeCentreList(value.customCentres);
    const dateMode =
      value.dateMode === DATE_MODE_RANGE ? DATE_MODE_RANGE : DATE_MODE_ANY;
    const excludedRanges = normalizeExcludedRanges(value.excludedRanges);
    if (excludedRanges === null) return null;
    const fromDate = parseDateInput(value.from);
    const toDate = parseDateInput(value.to);
    if (!centre || !fromDate || !toDate || fromDate > toDate) return null;
    if (centreMode === CENTRE_MODE_CUSTOM && customCentres.length === 0) return null;

    const { autoReload, minDelaySec, maxDelaySec, zoomOutClicks } = value;
    if (typeof autoReload !== "boolean") return null;
    if (!Number.isInteger(minDelaySec) || !Number.isInteger(maxDelaySec)) return null;
    if (
      !Number.isInteger(zoomOutClicks) ||
      zoomOutClicks < MIN_ZOOM_OUT_STEPS ||
      zoomOutClicks > MAX_ZOOM_OUT_STEPS
    ) {
      return null;
    }
    if (
      minDelaySec < MIN_RELOAD_SECONDS ||
      maxDelaySec > MAX_RELOAD_SECONDS ||
      minDelaySec > maxDelaySec
    ) {
      return null;
    }

    return {
      centre,
      centreMode,
      customCentres,
      dateMode,
      zoomOutClicks,
      excludedRanges,
      from: value.from,
      to: value.to,
      autoReload,
      minDelaySec,
      maxDelaySec
    };
  }

  function normalizeStoredSettings(value) {
    if (!value || typeof value !== "object") return null;
    // Settings written before the reload controls existed get the current
    // fast defaults, not the old 20-35 second range.
    return normalizeSettings({ ...DEFAULT_SETTINGS, ...value });
  }

  function settingsEqual(a, b) {
    return Boolean(
      a &&
      b &&
      a.centre === b.centre &&
      a.centreMode === b.centreMode &&
      a.dateMode === b.dateMode &&
      centreListsEqual(a.customCentres, b.customCentres) &&
      a.zoomOutClicks === b.zoomOutClicks &&
      excludedRangesEqual(a.excludedRanges, b.excludedRanges) &&
      a.from === b.from &&
      a.to === b.to &&
      a.autoReload === b.autoReload &&
      a.minDelaySec === b.minDelaySec &&
      a.maxDelaySec === b.maxDelaySec
    );
  }

  async function loadSettings() {
    try {
      const data = await chrome.storage.local.get([
        SETTINGS_KEY,
        RELOAD_DEFAULTS_KEY
      ]);
      let stored = normalizeStoredSettings(data[SETTINGS_KEY]);
      const needsReloadUpgrade =
        Number(data[RELOAD_DEFAULTS_KEY] || 0) < RELOAD_DEFAULTS_VERSION;

      if (stored) {
        if (
          needsReloadUpgrade &&
          stored.minDelaySec === LEGACY_DEFAULT_MIN_DELAY &&
          stored.maxDelaySec === LEGACY_DEFAULT_MAX_DELAY
        ) {
          // Version 1.8 left most users on the slow 20-35 second default.
          // Move that old default to the faster range exactly once, while
          // leaving custom ranges alone.
          stored = {
            ...stored,
            minDelaySec: DEFAULT_SETTINGS.minDelaySec,
            maxDelaySec: DEFAULT_SETTINGS.maxDelaySec
          };
        }
        settings = stored;
      }

      if (needsReloadUpgrade) {
        await chrome.storage.local.set({
          [SETTINGS_KEY]: settings,
          [RELOAD_DEFAULTS_KEY]: RELOAD_DEFAULTS_VERSION
        });
      }
    } catch (err) {
      console.warn("[RSA Monitor] Could not load saved settings:", err);
    }
  }

  function parseDates(dateText) {
    const results = [];
    if (!dateText) return results;

    const addDate = (year, monthIndex, day) => {
      if (!Number.isInteger(year) || !Number.isInteger(monthIndex) || !Number.isInteger(day)) return;
      if (year < 2000 || year > 2100) return;
      if (monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31) return;

      const parsed = new Date(year, monthIndex, day);
      if (
        parsed.getFullYear() === year &&
        parsed.getMonth() === monthIndex &&
        parsed.getDate() === day
      ) {
        results.push(parsed);
      }
    };

    const years = getCandidateYears();
    const addDateWithoutYear = (monthIndex, day) => {
      years.forEach((year) => addDate(year, monthIndex, day));
    };
    const getMonthIndex = (name) => MONTHS[(name || "").toLowerCase().slice(0, 3)];

    let match;

    // Four-digit year first, so "2027-01-05" is not mistaken for a day/month pair.
    const isoRegex = /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/g;
    while ((match = isoRegex.exec(dateText)) !== null) {
      addDate(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    }
    let remainingText = dateText.replace(isoRegex, " ");

    // "22 Dec 2026", "22nd of December", "Dec 22, 2026", "5 Jan", etc.
    const namedRegex = new RegExp(
      "\\b(?:" +
        "(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+(" + MONTH_PATTERN + ")(?:\\s*,?\\s+(\\d{4}))?" +
        "|" +
        "(" + MONTH_PATTERN + ")\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s+(\\d{4}))?" +
      ")\\b",
      "gi"
    );
    while ((match = namedRegex.exec(remainingText)) !== null) {
      const day = Number(match[1] || match[5]);
      const monthIndex = getMonthIndex(match[2] || match[4]);
      const yearText = match[3] || match[6];

      if (monthIndex === undefined) continue;
      if (yearText) addDate(Number(yearText), monthIndex, day);
      else addDateWithoutYear(monthIndex, day);
    }
    remainingText = remainingText.replace(namedRegex, " ");

    // Numeric dates (Irish day/month/year order).
    const numericRegex = /\b(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2,4}))?\b/g;
    while ((match = numericRegex.exec(remainingText)) !== null) {
      const day = Number(match[1]);
      const monthIndex = Number(match[2]) - 1;
      let year = match[3] ? Number(match[3]) : null;

      if (year !== null && year < 100) year += 2000;
      if (year === null) addDateWithoutYear(monthIndex, day);
      else addDate(year, monthIndex, day);
    }

    return results;
  }

  function isDateExcluded(date) {
    const key = toDateInputValue(date);
    return (settings.excludedRanges || []).some(
      (range) => key >= range.from && key <= range.to
    );
  }

  function isDateInAlertWindow(dateText) {
    const dates = parseDates(dateText);
    if (settings.dateMode === DATE_MODE_ANY) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const nextDate = dates
        .filter((date) => date >= today)
        .sort((a, b) => a - b)[0];
      return Boolean(nextDate) && !isDateExcluded(nextDate);
    }

    const { from, to } = getAlertBounds();
    return dates.some(
      (date) => date >= from && date <= to && !isDateExcluded(date)
    );
  }

  function isCurrent(serial) {
    return isRunning && serial === runSerial;
  }

  function sendMsg(payload, timeoutMs = 10000) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(
        () => finish({ ok: false, reason: "TIMEOUT" }),
        timeoutMs
      );

      try {
        chrome.runtime.sendMessage(payload, (response) => {
          if (chrome.runtime.lastError) {
            finish({
              ok: false,
              reason: "RUNTIME_ERROR",
              error: chrome.runtime.lastError.message
            });
            return;
          }
          finish(response || {});
        });
      } catch (err) {
        finish({ ok: false, reason: "RUNTIME_ERROR", error: String(err) });
      }
    });
  }

  async function waitFor(fn, timeoutMs = 15000, intervalMs = 150, serial = null) {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      if (serial !== null && !isCurrent(serial)) return null;
      const result = fn();
      if (result) return result;
      await sleep(intervalMs);
    }
    return null;
  }

  // ===== PAGE DETECTION =====
  function isOnBookingPage() {
    return Boolean(document.querySelector(
      "app-booking, app-booking-new, app-booking-form-location, button#button3"
    ));
  }

  function isOnMyGoalsList() {
    return Boolean(document.querySelector("app-my-goals"));
  }

  function isOnMyGoalDetail() {
    return Boolean(document.querySelector("app-my-goal"));
  }

  function isOnPortalHome() {
    return Boolean(document.querySelector("app-portal-home"));
  }

  function isPortalHomeRoute() {
    return /^\/portal\/home\/?$/i.test(location.pathname || "");
  }

  function isLoginPage() {
    const path = location.pathname || "";
    if (/^\/(?:home\/)?login(?:[/?#]|$)/i.test(path)) return true;

    // Fallback for an alternate login route. Never treat a portal page with a
    // modal overlay as a login page just because it contains a password field.
    if (
      document.querySelector(
        "app-booking, app-booking-new, app-my-goals, app-my-goal, app-portal-home"
      ) ||
      document.querySelector("button#button3")
    ) {
      return false;
    }
    return Boolean(document.querySelector("input[type='password']"));
  }

  function is404ErrorPage() {
    const title = (document.title || "").toLowerCase();
    const path = (location.pathname || "").toLowerCase();

    if (
      title.includes("404") ||
      title.includes("not found") ||
      title.includes("server error") ||
      /(^|\/)404(\/|$)/.test(path)
    ) {
      return true;
    }

    // On a normal Angular page, avoid forcing a full innerText layout on every poll.
    if (
      document.querySelector(
        "app-booking, app-booking-new, app-my-goals, app-my-goal, app-portal-home"
      ) ||
      document.querySelector("button#button3")
    ) {
      return false;
    }

    const bodyText = (document.body?.innerText || "").toLowerCase();
    return (
      bodyText.includes("404 - file or directory not found") ||
      bodyText.includes("404 – file or directory not found") ||
      bodyText.includes("page not found") ||
      (bodyText.includes("server error") && bodyText.includes("temporarily unavailable"))
    );
  }

  function isPageLoading() {
    const selectors = [
      "ngx-loading-bar .ngx-bar",
      "ngx-loading-bar .ngx-spinner",
      ".app-loading",
      "mat-progress-bar",
      "mat-progress-spinner",
      "mat-spinner",
      "[role='progressbar']"
    ].join(", ");

    return Array.from(document.querySelectorAll(selectors)).some((el) => {
      const style = window.getComputedStyle(el);
      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        style.opacity !== "0"
      );
    });
  }

  function getLocationButton() {
    const buttons = Array.from(
      document.querySelectorAll("button#button3, app-booking-form-location button")
    );
    // Prefer an enabled button. If all are disabled, return the first one so
    // the "wait for booking page" step can keep polling it.
    return buttons.find((btn) => !btn.disabled) || buttons[0] || null;
  }

  // ===== NAVIGATION HELPERS =====
  function playAlertSound(isWarning = false) {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;

    try {
      if (!audioContext) audioContext = new AudioCtor();
    } catch (err) {
      console.warn("[RSA Monitor] Could not create audio context:", err);
      return;
    }

    const playNotes = () => {
      const notes = isWarning
        ? [330, 260, 330, 260]
        : [523.25, 659.25, 783.99, 1046.5, 523.25, 659.25, 783.99, 1046.5];
      const startAt = audioContext.currentTime + 0.05;

      notes.forEach((freq, index) => {
        const osc = audioContext.createOscillator();
        const gain = audioContext.createGain();
        osc.type = isWarning ? "sawtooth" : "triangle";
        osc.frequency.setValueAtTime(freq, startAt + index * 0.16);
        gain.gain.setValueAtTime(0.4, startAt + index * 0.16);
        osc.connect(gain);
        gain.connect(audioContext.destination);
        osc.start(startAt + index * 0.16);
        osc.stop(startAt + index * 0.16 + 0.3);
      });
    };

    if (audioContext.state === "closed") return;

    if (audioContext.state === "suspended") {
      // This succeeds on the first real Start/Test Sound click. After a reload
      // Chrome may keep it suspended until a gesture, so the background also
      // raises a system notification when a slot is found.
      audioContext.resume().then(playNotes).catch((err) => {
        console.warn("[RSA Monitor] Audio playback blocked:", err);
      });
      return;
    }

    playNotes();
  }

  function unlockAudio() {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;

    try {
      if (!audioContext) audioContext = new AudioCtor();
      if (audioContext.state === "suspended") {
        audioContext.resume().catch((err) => {
          console.debug("[RSA Monitor] Audio unlock failed:", err);
        });
      }
    } catch (err) {
      console.warn("[RSA Monitor] Audio unlock failed:", err);
    }
  }

  async function handle404Recovery(serial) {
    updateStatus("404 error — reopening booking flow…");
    await sleep(600);
    if (!isCurrent(serial)) return;

    const res = await sendMsg({ action: "reopenTab" }, 8000);
    if (!isCurrent(serial)) return;

    if (res.ok === true) return;

    if (res.reason === "NOT_MONITORED") {
      playAlertSound(true);
      await stopMonitor("Stopped — monitoring moved or cleared");
      return;
    }

    if (res.reason === "MAX_REOPENS") {
      if (!settings.autoReload) {
        pauseOrRetry(serial, "Repeated 404s — paused", "", true);
        return;
      }

      // Keep retrying in chunks: reset the 404 streak, wait for the normal
      // randomised reload delay, then try the My Goals recovery route again.
      const reset = await sendMsg({ action: "updateState", reopenTries: 0 }, 3000);
      if (!isCurrent(serial)) return;

      if (reset.ok === false) {
        playAlertSound(true);
        await stopMonitor("Could not reset 404 retry state — paused");
        return;
      }

      scheduleReload(serial, "404 — retrying");
      return;
    }

    pauseOrRetry(
      serial,
      "Could not reopen RSA page — paused",
      "404 — retrying",
      true
    );
  }

  function findViewMyStepsBtn() {
    const cards = Array.from(document.querySelectorAll("app-my-goals mat-card"));
    // Prefer the Category B car/light van goal card if multiple goals exist.
    const catBCard =
      cards.find((card) => /category b|car or light van/i.test(card.innerText || "")) ||
      document.querySelector("app-my-goals");
    if (!catBCard) return null;

    const buttons = Array.from(catBCard.querySelectorAll("button, a"));
    return buttons.find((el) => /view my steps/i.test(normalizeText(el.innerText))) || null;
  }

  function findBookDrivingTestBtn() {
    const goalRoot = document.querySelector("app-my-goal");
    if (!goalRoot) return null;

    const buttons = Array.from(goalRoot.querySelectorAll("button, a"));
    return buttons.find((el) => /book a driving test/i.test(normalizeText(el.innerText))) || null;
  }

  function findManageGoalsBtn() {
    const home = document.querySelector("app-portal-home");

    if (home) {
      const controls = Array.from(home.querySelectorAll("button, a"));

      const linked = controls.find((control) => {
        const href = control.getAttribute("href") || "";
        return /\/portal\/my-goals(?:$|[/?#])/i.test(href);
      });
      if (linked) return linked;

      const labelled = controls.find((control) =>
        /\bmanage\b.*\bgoals?\b/i.test(getElementLabel(control))
      );
      if (labelled) return labelled;

      const manageLink = controls.find((control) =>
        control.classList.contains("know-more")
      );
      if (manageLink) return manageLink;
    }

    // Fallback for a partially rendered home page.
    return (
      Array.from(document.querySelectorAll("button, a")).find((control) => {
        const href = control.getAttribute("href") || "";
        return (
          /\/portal\/my-goals(?:$|[/?#])/i.test(href) ||
          /\bmanage\b.*\bgoals?\b/i.test(getElementLabel(control)) ||
          control.classList.contains("know-more")
        );
      }) || null
    );
  }

  function navigateToPortalMyGoals() {
    const target = new URL("/portal/my-goals", location.origin).href;
    if (location.href === target) return false;
    location.assign(target);
    return true;
  }

  async function openMyGoalsFromPortalHome(serial) {
    updateStatus("Opening My Goals…");
    const deadline = Date.now() + 12000;
    let lastClickAt = 0;

    while (Date.now() < deadline && isCurrent(serial)) {
      if (is404ErrorPage()) return "ON_404";
      if (isOnBookingPage() && getLocationButton()) return "ON_BOOKING";
      if (isOnMyGoalsList() || isOnMyGoalDetail()) return "READY";

      const stillHome = isOnPortalHome() || isPortalHomeRoute();
      if (!stillHome) return "READY";

      if (!isPageLoading() && Date.now() - lastClickAt > MENU_RETRY_MS) {
        const btn = findManageGoalsBtn();
        if (btn && !btn.disabled) {
          btn.click();
          lastClickAt = Date.now();
        }
      }
      await sleep(150);
    }

    if (!isCurrent(serial)) return "CANCELLED";
    if (is404ErrorPage()) return "ON_404";
    if (isOnBookingPage() && getLocationButton()) return "ON_BOOKING";
    if (isOnMyGoalsList() || isOnMyGoalDetail()) return "READY";

    // If the Angular router never reacted to the button, navigate directly.
    // The page reloads and the content script auto-resumes monitoring.
    if (isOnPortalHome() || isPortalHomeRoute()) {
      if (navigateToPortalMyGoals()) return "RETRY_NAV";
    }

    return "READY";
  }

  // Walks cleanly from My Goals -> My Goal (Category B) -> Booking Page via the Angular UI.
  async function ensureOnBookingPage(serial) {
    updateStatus("Waiting for page…");

    const initialView = await waitFor(() => {
      if (isLoginPage()) return "LOGIN_REQUIRED";
      if (is404ErrorPage()) return "ON_404";
      if (isPageLoading()) return null;
      if (isOnBookingPage() && getLocationButton()) return "ON_BOOKING";
      if (isOnMyGoalsList() && findViewMyStepsBtn()) return "ON_MY_GOALS";
      if (isOnMyGoalDetail() && findBookDrivingTestBtn()) return "ON_MY_GOAL_DETAIL";
      if (isOnPortalHome()) return "ON_PORTAL_HOME";
      return null;
    }, 20000, 100, serial);

    if (!isCurrent(serial)) return "CANCELLED";
    if (initialView === "LOGIN_REQUIRED" || isLoginPage()) return "LOGIN_REQUIRED";
    if (!initialView) {
      if (is404ErrorPage()) return "ON_404";
      if (isPortalHomeRoute()) return "ON_PORTAL_HOME";
      return "NO_LOCATION_BTN";
    }
    if (initialView === "ON_404") return "ON_404";
    if (initialView === "ON_BOOKING") return "ON_BOOKING";

    // If RSA's auth flow drops us on the portal dashboard, go back to My Goals
    // and continue the normal booking path instead of reloading the dashboard.
    if (initialView === "ON_PORTAL_HOME") {
      const homeResult = await openMyGoalsFromPortalHome(serial);
      if (!isCurrent(serial)) return "CANCELLED";
      if (homeResult === "ON_404") return "ON_404";
      if (homeResult === "ON_BOOKING") return "ON_BOOKING";
      if (homeResult === "CANCELLED") return "CANCELLED";
      if (homeResult === "RETRY_NAV") return "RETRY_NAV";
      // "READY" means My Goals or a goal detail page is now open; fall through
      // to the normal click-through steps below.
    }

    // Step A: On "My goals", click "View my steps" until <app-my-goal> loads.
    if (isOnMyGoalsList()) {
      updateStatus("Clicking 'View my steps'…");
      const deadline = Date.now() + 12000;
      let lastClickAt = 0;

      while (Date.now() < deadline && isCurrent(serial)) {
        if (isLoginPage()) return "LOGIN_REQUIRED";
        if (is404ErrorPage()) return "ON_404";
        if (isOnMyGoalDetail() || isOnBookingPage()) break;

        const btn = findViewMyStepsBtn();
        if (
          btn &&
          !btn.disabled &&
          !isPageLoading() &&
          Date.now() - lastClickAt > MENU_RETRY_MS
        ) {
          btn.click();
          lastClickAt = Date.now();
        }
        await sleep(150);
      }

      if (!isCurrent(serial)) return "CANCELLED";
      await waitFor(
        () => !isPageLoading() && (isOnMyGoalDetail() || isOnBookingPage()),
        10000,
        100,
        serial
      );
      if (!isCurrent(serial)) return "CANCELLED";
      if (isLoginPage()) return "LOGIN_REQUIRED";
    }

    // Step B: On the Category B goal page, click "Book a driving test".
    if (isOnMyGoalDetail()) {
      updateStatus("Clicking 'Book a driving test'…");
      const deadline = Date.now() + 12000;
      let lastClickAt = 0;

      while (Date.now() < deadline && isCurrent(serial)) {
        if (isLoginPage()) return "LOGIN_REQUIRED";
        if (is404ErrorPage()) return "ON_404";
        if (isOnBookingPage() && getLocationButton()) break;

        const btn = findBookDrivingTestBtn();
        if (
          btn &&
          !btn.disabled &&
          !isPageLoading() &&
          Date.now() - lastClickAt > MENU_RETRY_MS
        ) {
          btn.click();
          lastClickAt = Date.now();
        }
        await sleep(150);
      }

      if (!isCurrent(serial)) return "CANCELLED";
      if (isLoginPage()) return "LOGIN_REQUIRED";
    }

    // Step C: Confirm that the booking page's location button is ready.
    updateStatus("Waiting for booking page…");
    const ready = await waitFor(() => {
      if (isLoginPage()) return "LOGIN_REQUIRED";
      if (is404ErrorPage()) return "ON_404";
      if (isPageLoading()) return null;
      const btn = getLocationButton();
      return btn && !btn.disabled ? "READY" : null;
    }, 15000, 100, serial);

    if (!isCurrent(serial)) return "CANCELLED";
    if (ready === "LOGIN_REQUIRED" || isLoginPage()) return "LOGIN_REQUIRED";
    if (ready === "ON_404") return "ON_404";
    if (ready === "READY") return "ON_BOOKING";

    if (isOnMyGoalsList() || isOnMyGoalDetail()) return "RETRY_NAV";
    return "NO_LOCATION_BTN";
  }

  function getElementLabel(el) {
    return normalizeText(
      (el.innerText || el.textContent || "") + " " + (el.getAttribute("aria-label") || "")
    );
  }

  function findMoreLocationsBtn() {
    const items = Array.from(
      document.querySelectorAll(
        ".cdk-overlay-container button, .cdk-overlay-container [role='menuitem'], " +
        ".cdk-overlay-container a, .cdk-overlay-container mat-option"
      )
    );
    return (
      items.find(
        (el) =>
          isElementVisible(el) &&
          /\bmore\s+locations\b/i.test(getElementLabel(el))
      ) || null
    );
  }

  function findViewMapClickable() {
    const spans = Array.from(
      document.querySelectorAll(
        "app-map-view span, mat-dialog-container span, [role='dialog'] span"
      )
    );
    const labelSpan = spans.find(
      (span) =>
        isElementVisible(span) &&
        normalizeText(span.textContent).toLowerCase() === "view map"
    );
    if (labelSpan) {
      return (
        labelSpan.closest("button, a, [role='button']") ||
        labelSpan.parentElement ||
        labelSpan
      );
    }

    const clickables = Array.from(
      document.querySelectorAll(
        "app-map-view button, mat-dialog-container button, [role='dialog'] button, " +
        "app-map-view a, mat-dialog-container a, [role='dialog'] a, " +
        "app-map-view [role='button'], mat-dialog-container [role='button'], " +
        "[role='dialog'] [role='button']"
      )
    );
    return (
      clickables.find(
        (el) =>
          isElementVisible(el) && /^view map$/i.test(getElementLabel(el))
      ) || null
    );
  }

  function findLocationPanelOpened() {
    return Array.from(
      document.querySelectorAll("mat-dialog-container, app-map-view")
    ).some((element) => isElementVisible(element));
  }

  function getOpenMapRoot() {
    const mapView = Array.from(document.querySelectorAll("app-map-view")).find(
      (element) => isElementVisible(element)
    );
    if (mapView) {
      return (
        mapView.closest("mat-dialog-container, [role='dialog']") || mapView
      );
    }

    const dialogs = Array.from(
      document.querySelectorAll("mat-dialog-container, [role='dialog']")
    );
    return (
      dialogs.find(
        (dialog) =>
          isElementVisible(dialog) &&
          Boolean(dialog.querySelector("app-map-view, app-map-dialog"))
      ) || null
    );
  }

  async function openMoreLocationsThenViewMap(serial) {
    if (isLoginPage()) return "LOGIN_REQUIRED";

    const navStatus = await ensureOnBookingPage(serial);
    if (!isCurrent(serial)) return "CANCELLED";
    if (navStatus === "LOGIN_REQUIRED") return "LOGIN_REQUIRED";
    if (navStatus !== "ON_BOOKING") return navStatus;

    // The booking page loaded cleanly, so a new 404 streak starts from zero.
    await sendMsg({ action: "updateState", reopenTries: 0 });
    if (!isCurrent(serial)) return "CANCELLED";

    await sleep(100);
    if (is404ErrorPage()) return "ON_404";
    if (isOnMyGoalsList() || isOnMyGoalDetail()) return "RETRY_NAV";

    // Step 1: Open the Location menu until "+ More locations" appears.
    updateStatus("Opening locations…");
    const menuDeadline = Date.now() + 12000;
    let moreLocBtn = null;
    let lastLocationClickAt = 0;

    while (Date.now() < menuDeadline && isCurrent(serial)) {
      if (isLoginPage()) return "LOGIN_REQUIRED";
      if (is404ErrorPage()) return "ON_404";
      if (isOnMyGoalsList() || isOnMyGoalDetail()) return "RETRY_NAV";

      moreLocBtn = findMoreLocationsBtn();
      if (moreLocBtn) break;

      if (
        !document.querySelector(".cdk-overlay-pane") &&
        !isPageLoading() &&
        Date.now() - lastLocationClickAt > MENU_RETRY_MS
      ) {
        const btn = getLocationButton();
        if (btn && !btn.disabled) {
          btn.click();
          lastLocationClickAt = Date.now();
        }
      }
      await sleep(150);
    }

    if (!isCurrent(serial)) return "CANCELLED";
    if (!moreLocBtn) return false;

    // Step 2: Click "+ More locations" until the location dialog opens.
    const dialogDeadline = Date.now() + 12000;
    let lastMoreLocationsClickAt = 0;
    while (Date.now() < dialogDeadline && isCurrent(serial)) {
      if (isLoginPage()) return "LOGIN_REQUIRED";
      if (is404ErrorPage()) return "ON_404";
      if (findLocationPanelOpened()) break;

      const btn = findMoreLocationsBtn();
      if (
        btn &&
        !btn.disabled &&
        Date.now() - lastMoreLocationsClickAt > MENU_RETRY_MS
      ) {
        btn.click();
        lastMoreLocationsClickAt = Date.now();
      }
      await sleep(150);
    }

    if (!isCurrent(serial)) return "CANCELLED";
    if (is404ErrorPage()) return "ON_404";
    if (!findLocationPanelOpened()) return false;

    // Step 3: Click "View Map" until Google Maps mounts. If More Locations
    // already opened a map, this check succeeds immediately.
    updateStatus("Opening map…");
    const mapDeadline = Date.now() + 15000;
    let lastViewMapClickAt = 0;
    while (Date.now() < mapDeadline && isCurrent(serial)) {
      if (isLoginPage()) return "LOGIN_REQUIRED";
      if (is404ErrorPage()) return "ON_404";
      if (document.querySelector("app-map-view .gm-style")) break;

      const viewMapEl = findViewMapClickable();
      if (
        viewMapEl &&
        !isPageLoading() &&
        Date.now() - lastViewMapClickAt > MENU_RETRY_MS
      ) {
        viewMapEl.click();
        lastViewMapClickAt = Date.now();
      }
      await sleep(150);
    }

    if (!isCurrent(serial)) return "CANCELLED";
    if (isLoginPage()) return "LOGIN_REQUIRED";
    if (is404ErrorPage()) return "ON_404";
    if (!document.querySelector("app-map-view .gm-style")) return false;

    // Zoom out BEFORE reading the centre cards. The old version scanned first
    // and only then zoomed, so centres outside the initial map view could be
    // missed completely.
    updateStatus("Zooming map out…");
    await zoomOutMap(serial, settings.zoomOutClicks);
    if (!isCurrent(serial)) return "CANCELLED";
    if (isLoginPage()) return "LOGIN_REQUIRED";

    // Step 4: Wait for the map canvas to be present, the loading bar to clear
    // and the centre-card list to settle. A single card (or a map that has
    // lost its .gm-style subtree) is an incomplete map view, not a full scan.
    // Pins are an extra settling signal but are not mandatory, because a
    // marker image rename should not stop monitoring.
    updateStatus("Waiting for map data…");
    let lastCardCount = 0;
    let cardCountStableSince = 0;
    const mapReady = await waitFor(() => {
      if (isLoginPage()) return "LOGIN_REQUIRED";
      if (is404ErrorPage()) return "ON_404";
      if (isPageLoading()) return null;

      if (!document.querySelector("app-map-view .gm-style")) {
        lastCardCount = 0;
        cardCountStableSince = 0;
        return null;
      }

      const root = getOpenMapRoot() || document;
      if (!hasAvailabilityEntries(root)) return null;

      const cardCount = getEntryContainers(root).length;
      if (cardCount < MIN_MAP_CARDS) {
        lastCardCount = 0;
        cardCountStableSince = 0;
        return null;
      }

      if (cardCount !== lastCardCount) {
        lastCardCount = cardCount;
        cardCountStableSince = Date.now();
        return null;
      }

      const stableFor = Date.now() - cardCountStableSince;
      if (stableFor < MAP_CARD_STABLE_MS) return null;

      const hasPins = Boolean(document.querySelector("app-map-view img[src*='-dot.png']"));
      if (hasPins || stableFor >= MAP_CARD_FALLBACK_SETTLE_MS) return "READY";
      return null;
    }, 20000, 100, serial);

    if (!isCurrent(serial)) return "CANCELLED";
    if (mapReady === "LOGIN_REQUIRED" || isLoginPage()) return "LOGIN_REQUIRED";
    if (mapReady === "ON_404") return "ON_404";
    if (mapReady === "READY") {
      await sleep(100);
      return true;
    }
    return false;
  }

  function getZoomOutButton() {
    return document.querySelector(
      "app-map-view button[aria-label='Zoom out'], app-map-view button[title='Zoom out']"
    );
  }

  async function zoomOutMap(serial, clicks = settings.zoomOutClicks) {
    if (clicks <= 0) return;

    const firstZoomBtn = await waitFor(getZoomOutButton, 5000, 100, serial);
    if (!firstZoomBtn) return;

    for (let i = 0; i < clicks; i++) {
      if (!isCurrent(serial)) return;
      const btn = getZoomOutButton();
      if (!btn || btn.disabled) break;
      btn.click();
      if (i < clicks - 1) await sleep(ZOOM_CLICK_DELAY_MS);
    }

    // Let the map request the newly visible centres before reading cards.
    // The card list can otherwise still contain data from the old viewport.
    await sleep(700);
  }

  // ===== CENTRE SCANNING =====
  function extractDateText(fullText) {
    const label = LABEL_DATE_REGEX.exec(fullText);
    if (!label) return fullText;

    return normalizeText(fullText.slice(label.index + label[0].length));
  }

  // RSA renders availability as:
  //   <p>Carlow Talbot Hotel,<br>Graigue,<br>Carlow<br>
  //      <span class="date innerHTML">Next available date</span>
  //      <span>Wednesday, 13th Jan</span>
  //   </p>
  // Using the .date label lets the monitor work without depending on the old
  // button.mat-card / h5 structure or on where the card is positioned.
  function getAvailabilityDateLabels(root = document) {
    return Array.from(root.querySelectorAll(DATE_LABEL_SELECTOR))
      .filter(
        (label) =>
          isElementVisible(label) &&
          DATE_LABEL_TEXT_REGEX.test(normalizeText(label.textContent))
      );
  }

  function hasAvailabilityEntries(root = document) {
    return Boolean(
      root.querySelector(`${CARD_SELECTOR}, ${CARD_FALLBACK_SELECTOR}`)
    ) || getAvailabilityDateLabels(root).length > 0;
  }

  function getEntryNameCandidates(entry) {
    const names = [];
    const titleEl = entry.querySelector(TITLE_SELECTOR);
    const title = normalizeText(titleEl?.innerText || titleEl?.textContent)
      .replace(/[,\s]+$/, "");
    if (title) names.push(title);

    const fullText = normalizeText(entry.innerText || entry.textContent);
    const label = LABEL_DATE_REGEX.exec(fullText);
    const beforeLabel = label ? fullText.slice(0, label.index) : fullText;
    const firstSegment = normalizeText(beforeLabel.split(",")[0])
      .replace(/[,\s]+$/, "");

    if (firstSegment && !names.includes(firstSegment)) {
      names.push(firstSegment);
    }

    return names;
  }

  function findEntryMatch(entry) {
    if (!isElementVisible(entry)) return null;
    if (isControlDisabled(getEntryClickTarget(entry))) return null;

    const fullText = normalizeText(entry.innerText || entry.textContent);
    if (!fullText) return null;

    const matchedName = getEntryNameCandidates(entry).find((name) =>
      isTargetCentre(name)
    );
    if (!matchedName) return null;
    if (UNAVAILABLE_REGEX.test(fullText)) return null;

    const datePart = extractDateText(fullText);
    if (!isDateInAlertWindow(datePart)) return null;

    return {
      card: entry,
      centreName: matchedName,
      datePart
    };
  }

  function rememberSeenCentres(entries) {
    let added = false;

    for (const entry of entries) {
      for (const name of getEntryNameCandidates(entry)) {
        const key = getCentreKey(name);
        if (!key || knownCentres.has(key)) continue;

        knownCentres.set(key, name);
        added = true;
      }
    }

    if (added) renderCentreOptions();
  }

  function getEntryContextsForDateLabel(label) {
    const contexts = [];

    // The example RSA markup puts the centre name, address and date together
    // in one <p>; start there so address text is not mistaken for a name.
    const paragraph = label.closest("p");
    if (paragraph) contexts.push(paragraph);

    const wrapper = label.closest(
      "mat-card, button, li, article, [class*='card'], [class*='slot']"
    );
    if (wrapper && !contexts.includes(wrapper)) {
      contexts.push(wrapper);
    }

    return contexts;
  }

  function getEntryContainers(root = document) {
    const primaryCards = Array.from(root.querySelectorAll(CARD_SELECTOR));
    const fallbackCards = Array.from(root.querySelectorAll(CARD_FALLBACK_SELECTOR))
      .filter((card) => !card.closest(CARD_SELECTOR));
    const entries = [];

    const add = (entry) => {
      if (entry && !entries.includes(entry)) entries.push(entry);
    };

    [...primaryCards, ...fallbackCards].forEach(add);

    // RSA's newer markup may not use the old card classes. Inspect the
    // paragraph/card around each "Next available date" label too.
    for (const label of getAvailabilityDateLabels(root)) {
      if (label.closest(CARD_SELECTOR) || label.closest(CARD_FALLBACK_SELECTOR)) {
        continue;
      }
      getEntryContextsForDateLabel(label).forEach(add);
    }

    return entries.filter((entry) => isElementVisible(entry));
  }

  function getEntryClickTarget(entry) {
    if (!entry) return null;
    if (entry.matches?.("button, a, [role='button']")) return entry;

    const parentControl = entry.closest?.("button, a, [role='button']");
    if (parentControl) return parentControl;

    const card = entry.closest?.("mat-card, [class*='card'], [class*='slot']");
    return card || entry;
  }

  function isControlDisabled(control) {
    if (!control) return true;

    return Boolean(
      control.disabled ||
      control.getAttribute?.("aria-disabled") === "true" ||
      control.classList?.contains("disabled") ||
      control.classList?.contains("mat-button-disabled") ||
      control.classList?.contains("mat-mdc-button-disabled")
    );
  }

  function isElementVisible(element) {
    if (!element || !element.isConnected) return false;

    if (typeof element.checkVisibility === "function") {
      try {
        if (
          !element.checkVisibility({
            checkOpacity: true,
            checkVisibilityCSS: true
          })
        ) {
          return false;
        }
      } catch (err) {
        // Older Chromium builds may not understand the options object.
      }
    }

    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) return false;

    const style = window.getComputedStyle(element);
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      style.visibility !== "collapse" &&
      Number.parseFloat(style.opacity || "1") !== 0
    );
  }

  function isEntrySelected(entry) {
    const target = getEntryClickTarget(entry);
    if (!target) return false;

    return (
      target.classList.contains("selected") ||
      target.getAttribute("aria-selected") === "true" ||
      Boolean(target.querySelector(".fa-check, [aria-selected='true']"))
    );
  }

  function findSelectCentreButton(scope = document) {
    const controls = Array.from(
      scope.querySelectorAll(
        "button, a, [role='button'], input[type='button'], input[type='submit']"
      )
    );

    return (
      controls.find(
        (control) =>
          isElementVisible(control) &&
          /\b(?:select|choose)\s+(?:test\s+)?cent(?:re|er)\b/i.test(
            getElementLabel(control)
          )
      ) || null
    );
  }

  function findCloseButton(scope) {
    const controls = Array.from(
      scope.querySelectorAll("button, a, [role='button']")
    );
    return (
      controls.find(
        (control) =>
          isElementVisible(control) &&
          /\bclose(?:\s+modal)?\b/i.test(getElementLabel(control))
      ) || null
    );
  }

  function findTargetEntry(root = document, targetName = getSinglePreselectCentre()) {
    const targetKey = getCentreKey(targetName);
    if (!targetKey) return null;

    for (const entry of getEntryContainers(root)) {
      if (getEntryNameCandidates(entry).some((name) => getCentreKey(name) === targetKey)) {
        return entry;
      }
    }
    return null;
  }

  // Try to highlight the chosen centre in the RSA chooser. This clicks only the
  // centre result; the dialog's "Select centre" confirmation is still left
  // until a matching slot is found.
  function preselectTargetCentre(root = document) {
    const entry = findTargetEntry(root);
    if (!entry) return false;
    if (isEntrySelected(entry)) return true;

    const clickable = getEntryClickTarget(entry);
    if (!clickable || isControlDisabled(clickable)) return false;

    clickable.click();
    return true;
  }

  function isDialogStillOpen(dialogScope) {
    return Boolean(
      dialogScope && dialogScope.isConnected && isElementVisible(dialogScope)
    );
  }

  async function waitForDialogClose(dialogScope, waitMs = 4000) {
    if (!dialogScope) return true;
    return Boolean(
      await waitFor(
        () => !isDialogStillOpen(dialogScope),
        waitMs,
        100,
        null
      )
    );
  }

  async function revealSlotCalendar(foundLabel) {
    await sleep(250);
    const calendar = document.querySelector("app-booking-form-slots-calendar");
    if (!calendar) return false;

    calendar.scrollIntoView?.({ block: "center", behavior: "smooth" });
    updateStatus(`${foundLabel} — choose a slot`);
    return true;
  }

  async function closeChooserForSelectedCentre(entry, dialogScope, confirmSelection) {
    if (!isEntrySelected(entry) || !dialogScope) return false;

    const closeButton = findCloseButton(dialogScope);
    if (!closeButton || isControlDisabled(closeButton)) return false;

    closeButton.click();
    if (confirmSelection) {
      await waitForDialogClose(dialogScope, 2500);
    }
    return "closed";
  }

  function watchMultiCentreChooser(dialogScope, matches, foundLabel) {
    if (!dialogScope) return;
    let handling = false;
    let revealed = false;
    let closeWatcher = null;

    const revealOnce = async () => {
      if (revealed) return;
      revealed = true;
      if (closeWatcher !== null) window.clearInterval(closeWatcher);
      await revealSlotCalendar(foundLabel);
    };

    closeWatcher = window.setInterval(() => {
      if (!isDialogStillOpen(dialogScope)) {
        void revealOnce();
      }
    }, 250);

    const onPointerDown = (event) => {
      if (handling || !isDialogStillOpen(dialogScope)) return;

      const target = event.target?.closest?.(
        "button, a, [role='button'], input[type='button'], input[type='submit']"
      );
      if (
        !target ||
        !isElementVisible(target) ||
        !/\b(?:select|choose)\s+(?:test\s+)?cent(?:re|er)\b/i.test(
          getElementLabel(target)
        ) ||
        !isControlDisabled(target) ||
        !matches.some((match) => isEntrySelected(match.card))
      ) {
        return;
      }

      // RSA disables Select Centre when the chosen centre is already the
      // current one. Its button does not fire a click event while disabled,
      // so listen for the pointer press and close the chooser for the user.
      handling = true;
      window.setTimeout(async () => {
        if (!isDialogStillOpen(dialogScope)) return;
        const selectedMatch = matches.find((match) => isEntrySelected(match.card));
        if (!selectedMatch) {
          handling = false;
          return;
        }
        const button = findSelectCentreButton(dialogScope);
        if (button && !isControlDisabled(button)) {
          handling = false;
          return;
        }

        const closed = await closeChooserForSelectedCentre(
          selectedMatch.card,
          dialogScope,
          true
        );
        if (closed) {
          await revealOnce();
        } else {
          handling = false;
        }
      }, 500);
    };

    dialogScope.addEventListener("pointerdown", onPointerDown, true);
  }

  async function selectCentreForEntry(
    entry,
    serial = null,
    waitMs = 2500,
    { confirmSelection = false } = {}
  ) {
    if (!entry) return false;

    const dialogScope = entry.closest(
      "mat-dialog-container, [role='dialog'], .cdk-overlay-pane"
    );
    const scope = dialogScope || document;
    const clickable = getEntryClickTarget(entry);
    const wasSelected = isEntrySelected(entry);

    if (clickable && !wasSelected && !isControlDisabled(clickable)) {
      clickable.click();
      // Let Angular process the click and enable the confirmation button.
      await sleep(100);
    }

    const button = await waitFor(
      () => {
        const candidate = findSelectCentreButton(scope);
        return candidate && !isControlDisabled(candidate) ? candidate : null;
      },
      waitMs,
      100,
      serial
    );

    if (button) {
      button.click();
      if (!confirmSelection) return "selected";

      if (await waitForDialogClose(dialogScope, 4000)) return "selected";

      // A click can occasionally be processed without the chooser closing.
      // Retry once if RSA's button is still enabled; otherwise leave the
      // chooser in place so the user can finish the selection.
      const retryButton = findSelectCentreButton(scope);
      if (
        retryButton &&
        isElementVisible(retryButton) &&
        !isControlDisabled(retryButton)
      ) {
        retryButton.click();
        if (await waitForDialogClose(dialogScope, 4000)) return "selected";
      }
      return "no-transition";
    }

    // If the target is already the current RSA centre, "Select centre" stays
    // disabled. Close the chooser instead.
    const closed = await closeChooserForSelectedCentre(
      entry,
      dialogScope,
      confirmSelection
    );
    if (closed) return closed;

    return false;
  }

  async function autoSelectOpenCentreDialog() {
    // With Any/Custom multiple centres there is no single preferred centre to
    // apply automatically. Leave such a chooser for the user.
    if (!getSinglePreselectCentre()) return false;

    const dialogs = Array.from(
      document.querySelectorAll("mat-dialog-container, [role='dialog']")
    ).filter((dialog) => isElementVisible(dialog));

    for (const dialog of dialogs) {
      if (!findSelectCentreButton(dialog)) continue;

      const entry = findTargetEntry(dialog);
      if (!entry) continue;

      const selected = await selectCentreForEntry(entry, null, 1500);
      if (selected) {
        await sleep(300);
        return true;
      }
    }

    return false;
  }

  function scanCentresInDialog(root = document) {
    const entries = getEntryContainers(root);
    rememberSeenCentres(entries);

    const matches = [];
    const seenMatchKeys = new Set();

    for (const entry of entries) {
      const match = findEntryMatch(entry);
      if (!match) continue;

      const matchKey = `${getCentreKey(match.centreName)}|${match.datePart}`;
      if (seenMatchKeys.has(matchKey)) continue;
      seenMatchKeys.add(matchKey);

      matches.push({
        ...match,
        card: getEntryClickTarget(entry) || entry
      });
    }

    return matches;
  }

  function getDistinctMatchCentres(matches) {
    const seen = new Set();
    return matches.filter((match) => {
      const key = getCentreKey(match.centreName);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  // The map's centre cards can refresh a short time after the zoom (and after
  // pins for the old viewport are still on screen). Keep polling so the chosen
  // centre cannot be missed just because its card arrives a moment later.
  async function scanForMatches(serial) {
    const deadline = Date.now() + SCAN_SETTLE_MS;
    const scanRoot = getOpenMapRoot() || document;
    let preselected = !getSinglePreselectCentre();

    while (isCurrent(serial)) {
      // With one chosen centre, select its card as soon as it is available.
      // That enables the chooser's "Select centre" button; confirmation is
      // deferred until a matching slot is found. Any/Custom multiple-centre
      // searches leave the chooser untouched until there is a match.
      if (!preselected) {
        try {
          preselected = preselectTargetCentre(scanRoot);
        } catch (err) {
          console.warn("[RSA Monitor] Could not preselect centre in RSA dialog:", err);
          preselected = true;
        }
      }

      const matches = scanCentresInDialog(scanRoot);
      if (matches.length > 0) return matches;
      if (Date.now() >= deadline) break;
      await sleep(SCAN_POLL_MS);
    }

    return [];
  }

  // ===== CALENDAR HIGHLIGHTING =====
  function highlight10AmSlotsIfVisible() {
    const calendar = document.querySelector("app-booking-form-slots-calendar");
    if (!calendar) return;

    for (const btn of calendar.querySelectorAll("button")) {
      if (btn.dataset.rsaHighlighted) continue;

      const match = normalizeText(btn.innerText).match(/\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/i);
      if (!match) continue;

      let hour = Number(match[1]);
      const ampm = (match[3] || "").toLowerCase();
      if (ampm === "pm" && hour < 12) hour += 12;
      if (ampm === "am" && hour === 12) hour = 0;

      if (hour >= MIN_START_HOUR) {
        btn.style.outline = "3px solid #16a34a";
        btn.style.backgroundColor = "#dcfce7";
        btn.dataset.rsaHighlighted = "1";
      }
    }
  }

  // ===== RELOAD LOOP =====
  function triggerScheduledReload(serial) {
    if (!isCurrent(serial)) return;
    clearCountdown();
    if (!isCurrent(serial)) return;

    if (!settings.autoReload) {
      updateStatus("Paused — auto-reload off");
      return;
    }

    if (isPortalHomeRoute() || isOnPortalHome()) {
      navigateToPortalMyGoals();
    } else {
      location.reload();
    }
  }

  function scheduleReload(serial, reasonLabel = "") {
    const minSeconds = settings.minDelaySec;
    const maxSeconds = settings.maxDelaySec;
    const targetSeconds = Math.floor(
      Math.random() * (maxSeconds - minSeconds + 1) + minSeconds
    );
    // The configured window is a reload interval, not extra idle time added
    // after a slow scan. Page load and checking time count towards it. This
    // still never reloads faster than the chosen minimum.
    const elapsedSeconds = Math.max(
      0,
      (Date.now() - monitorCycleStartedAt) / 1000
    );
    let remaining = Math.max(0, Math.ceil(targetSeconds - elapsedSeconds));
    const prefix = reasonLabel ? `${reasonLabel} · ` : "";

    clearCountdown();
    if (remaining <= 0) {
      updateStatus(`${prefix}Reloading…`);
      triggerScheduledReload(serial);
      return;
    }

    const generation = countdownGeneration;
    countdownInterval = generation;
    updateStatus(`${prefix}Reload in ${remaining}s`);

    (async () => {
      while (countdownInterval === generation && isCurrent(serial)) {
        await sleep(1000);
        if (countdownInterval !== generation || !isCurrent(serial)) return;

        remaining--;
        if (remaining <= 0) {
          triggerScheduledReload(serial);
          return;
        }

        updateStatus(`${prefix}Reload in ${remaining}s`);
      }
    })();
  }

  function pauseOrRetry(serial, pausedLabel, retryLabel = "", warnWhenPaused = false) {
    if (!isCurrent(serial)) return false;

    if (!settings.autoReload) {
      if (warnWhenPaused) playAlertSound(true);
      updateStatus(pausedLabel);
      return false;
    }

    scheduleReload(serial, retryLabel);
    return true;
  }

  function stopLoginWatch() {
    if (loginWatchTimer !== null) {
      clearInterval(loginWatchTimer);
      loginWatchTimer = null;
    }
  }

  function pauseForLogin() {
    if (!isRunning) return;

    clearCountdown();
    stopLoginWatch();
    runSerial++;
    activeCheckSerial = null;
    hiddenTabPaused = false;
    hiddenPauseInterruptedCheck = false;
    setUiRunning(true);
    updateStatus("Paused — RSA login required");

    // Never reload RSA's login page. If login happens inside the SPA, resume
    // when the login form disappears. A full-page login redirect is picked up
    // by the normal auto-resume code on the new page.
    const wakeSerial = runSerial;
    loginWatchTimer = window.setInterval(() => {
      if (!isRunning || wakeSerial !== runSerial) {
        stopLoginWatch();
        return;
      }
      if (document.hidden || isPageLoading() || isLoginPage()) return;

      stopLoginWatch();
      runSerial++;
      updateStatus("Resuming…");
      checkOnceThenScheduleReload(runSerial);
    }, 1000);
  }

  function pauseForHiddenTab() {
    if (!isRunning || document.visibilityState !== "hidden") return;
    // A login pause is already inert and must keep its watcher/status.
    if (loginWatchTimer !== null) return;

    hiddenPauseInterruptedCheck = activeCheckSerial !== null;
    hiddenTabPaused = true;
    runSerial++;
    activeCheckSerial = null;
    clearCountdown();
    setUiRunning(true);
    updateStatus("Paused — tab hidden");
  }

  function resumeFromHiddenTab() {
    if (!isRunning || document.visibilityState === "hidden") return;
    if (loginWatchTimer !== null || !hiddenTabPaused) return;

    hiddenTabPaused = false;
    const needsFreshPage = hiddenPauseInterruptedCheck;
    hiddenPauseInterruptedCheck = false;

    // RSA's map and Angular menus do not settle reliably while hidden. If a
    // check was interrupted, start from a clean page instead of continuing
    // with a half-open menu/map.
    if (needsFreshPage) {
      updateStatus("Reloading…");
      location.reload();
      return;
    }

    runSerial++;
    updateStatus("Resuming…");
    checkOnceThenScheduleReload(runSerial);
  }

  function clearPauseState() {
    stopLoginWatch();
    hiddenTabPaused = false;
    hiddenPauseInterruptedCheck = false;
  }

  async function finishCheckWithoutMatch(serial) {
    if (!isCurrent(serial)) return;

    if (!settings.autoReload) {
      updateStatus("No slot — auto-reload off");
      return;
    }

    scheduleReload(serial);
  }

  async function checkOnceThenScheduleReload(serial) {
    if (!isCurrent(serial) || activeCheckSerial === serial) return;
    if (document.visibilityState === "hidden") {
      pauseForHiddenTab();
      return;
    }
    activeCheckSerial = serial;

    try {
      let result = null;

      for (let attempt = 0; attempt < RETRY_NAVIGATION_LIMIT; attempt++) {
        if (!isCurrent(serial)) return;

        updateStatus(`Checking ${getSearchScopeLabel()}…`);
        result = await openMoreLocationsThenViewMap(serial);
        if (!isCurrent(serial)) return;

        if (result !== "RETRY_NAV") break;
        await sleep(400);
      }

      if (!isCurrent(serial)) return;

      if (result === "LOGIN_REQUIRED") {
        pauseForLogin();
        return;
      }

      if (result === "RETRY_NAV") {
        await finishCheckWithoutMatch(serial);
        return;
      }

      if (result === "ON_404") {
        await handle404Recovery(serial);
        return;
      }

      if (result === "NO_LOCATION_BTN") {
        pauseOrRetry(
          serial,
          "Paused — check login or queue",
          "Waiting for login/booking",
          true
        );
        return;
      }

      if (result === true) {
        updateStatus(`Scanning ${getSearchScopeLabel()}…`);
        const matches = await scanForMatches(serial);
        if (!isCurrent(serial)) return;

        if (matches.length > 0) {
          matches.forEach((match) => {
            match.card.style.outline = "4px solid #16a34a";
          });
          matches[0].card.scrollIntoView?.({ block: "center", behavior: "smooth" });

          const distinctMatches = getDistinctMatchCentres(matches);
          const hasMultipleCentres = distinctMatches.length > 1;
          const firstMatch = matches[0];

          console.log(
            "%c[RSA Monitor] MATCH FOUND: " +
              matches.map((match) => `${match.centreName} (${match.datePart})`).join(" | "),
            "color: #00ff00; font-size: 15px; font-weight: bold;"
          );

          playAlertSound(false);
          await sendMsg({
            action: "slotFound",
            centre: firstMatch.centreName,
            date: firstMatch.datePart,
            matches: matches.map((match) => ({
              centre: match.centreName,
              date: match.datePart
            }))
          }, 3000);
          if (!isCurrent(serial)) return;

          const foundLabel = hasMultipleCentres
            ? `FOUND: ${distinctMatches.length} centres — choose one`
            : `FOUND: ${firstMatch.centreName} (${firstMatch.datePart})`;
          await stopMonitor(foundLabel);
          panel.style.background = "#14532d";

          if (hasMultipleCentres) {
            console.log(
              "[RSA Monitor] Multiple centres matched. Pick the result you want and click Select Centre."
            );
            watchMultiCentreChooser(
              matches[0].card.closest(
                "mat-dialog-container, [role='dialog'], .cdk-overlay-pane"
              ),
              matches,
              foundLabel
            );
            return;
          }

          // With one matching centre, apply it using RSA's "Select centre"
          // button (clicking its card first if no single-centre preselection
          // took place).
          try {
            const selectionResult = await selectCentreForEntry(
              matches[0].card,
              null,
              5000,
              { confirmSelection: true }
            );
            if (selectionResult === "selected") {
              console.log("[RSA Monitor] Centre selected in RSA dialog.");
              await revealSlotCalendar(foundLabel);
            } else if (selectionResult === "closed") {
              console.log("[RSA Monitor] Centre was already current; chooser closed.");
              await revealSlotCalendar(foundLabel);
            } else {
              console.warn(
                "[RSA Monitor] Could not confirm the Select Centre step. " +
                  "The centre chooser was left open."
              );
              updateStatus(`${foundLabel} — click Select Centre`);
            }
          } catch (err) {
            console.warn("[RSA Monitor] Could not select centre automatically:", err);
          }
          return;
        }
      }

      await finishCheckWithoutMatch(serial);
    } finally {
      if (activeCheckSerial === serial) activeCheckSerial = null;
    }
  }

  // ===== FLOATING CONTROL BAR =====
  await loadSettings();

  const panel = document.createElement("div");
  panel.id = PANEL_ID;
  panel.style.cssText =
    "position:fixed;bottom:16px;right:16px;z-index:999999;background:#111;color:#fff;" +
    "padding:8px 10px;border-radius:8px;font-family:sans-serif;font-size:12px;line-height:1.2;" +
    "box-shadow:0 4px 12px rgba(0,0,0,0.35);display:flex;flex-direction:column;" +
    "gap:6px;align-items:stretch;max-width:calc(100vw - 24px);box-sizing:border-box;";

  // Start compact; the user can open the settings and that choice is remembered.
  let optionsCollapsed = true;
  try {
    optionsCollapsed = window.localStorage.getItem(OPTIONS_COLLAPSED_KEY) !== "0";
  } catch (err) {
    console.warn("[RSA Monitor] Could not read options preference:", err);
  }

  const settingsBody = document.createElement("div");
  settingsBody.id = "rsa-settings-body";
  settingsBody.style.cssText = "display:flex;flex-direction:column;gap:6px;";

  const settingsRow = document.createElement("div");
  settingsRow.style.cssText =
    "display:flex;flex-wrap:wrap;align-items:center;gap:5px;font-size:11px;";

  const settingsError = document.createElement("div");
  settingsError.id = "rsa-settings-error";
  settingsError.style.cssText =
    "color:#fca5a5;font-size:11px;line-height:1.25;display:none;";

  const fieldInputStyle =
    "background:#1f2937;color:#f9fafb;border:1px solid #4b5563;border-radius:4px;" +
    "padding:3px 5px;font:11px Arial,sans-serif;color-scheme:dark;";

  const centreSelect = document.createElement("select");
  centreSelect.id = "rsa-centre-select";
  centreSelect.title = "Choose one centre, Any centre, or a Custom centres group";
  centreSelect.style.cssText = fieldInputStyle + "width:180px;";

  const customCentreInput = document.createElement("input");
  customCentreInput.id = "rsa-custom-centre";
  customCentreInput.type = "text";
  customCentreInput.placeholder = "Type RSA centre name";
  customCentreInput.maxLength = 120;
  customCentreInput.autocomplete = "off";
  customCentreInput.spellcheck = false;
  customCentreInput.style.cssText = fieldInputStyle + "width:150px;display:none;";

  const centreControl = document.createElement("span");
  centreControl.style.cssText = "display:flex;align-items:center;gap:4px;";
  centreControl.append(centreSelect, customCentreInput);

  const customCentresPanel = document.createElement("div");
  customCentresPanel.id = "rsa-custom-centres-panel";
  customCentresPanel.style.cssText =
    "display:none;flex-direction:column;gap:5px;background:#1f2937;border:1px solid #374151;" +
    "border-radius:4px;padding:6px;color:#d1d5db;font-size:12px;";

  const customCentresHint = document.createElement("div");
  customCentresHint.id = "rsa-custom-centres-hint";
  customCentresHint.style.cssText = "font-size:11px;color:#9ca3af;";
  customCentresHint.textContent = "Custom centres: choose one or more for this search.";

  const customCentresSearch = document.createElement("input");
  customCentresSearch.id = "rsa-custom-centres-search";
  customCentresSearch.type = "search";
  customCentresSearch.placeholder = "Filter centres…";
  customCentresSearch.autocomplete = "off";
  customCentresSearch.dataset.noApply = "true";
  customCentresSearch.style.cssText = fieldInputStyle + "width:190px;box-sizing:border-box;";

  const customCentresList = document.createElement("div");
  customCentresList.id = "rsa-custom-centres-list";
  customCentresList.style.cssText =
    "display:grid;grid-template-columns:repeat(auto-fill,minmax(125px,1fr));" +
    "gap:3px 8px;max-height:140px;overflow:auto;padding-right:2px;";

  const customCentresExtra = document.createElement("input");
  customCentresExtra.id = "rsa-custom-centres-extra";
  customCentresExtra.type = "text";
  customCentresExtra.placeholder = "Other centre names, comma-separated";
  customCentresExtra.autocomplete = "off";
  customCentresExtra.spellcheck = false;
  customCentresExtra.style.cssText = fieldInputStyle + "width:100%;box-sizing:border-box;";

  const customCentresHeader = document.createElement("div");
  customCentresHeader.style.cssText =
    "display:flex;align-items:center;justify-content:space-between;gap:8px;";

  const customCentresToggle = document.createElement("button");
  customCentresToggle.type = "button";
  customCentresToggle.id = "rsa-custom-centres-toggle";
  customCentresToggle.textContent = "Edit centres";
  customCentresToggle.setAttribute("aria-expanded", "false");
  customCentresToggle.setAttribute("aria-controls", "rsa-custom-centres-editor");
  customCentresToggle.style.cssText =
    "background:#374151;color:#fff;border:none;padding:2px 6px;border-radius:4px;" +
    "cursor:pointer;font-size:11px;white-space:nowrap;";

  const customCentresEditor = document.createElement("div");
  customCentresEditor.id = "rsa-custom-centres-editor";
  customCentresEditor.style.cssText =
    "display:none;flex-direction:column;gap:5px;";
  customCentresEditor.append(
    customCentresSearch,
    customCentresList,
    customCentresExtra
  );

  customCentresHeader.append(customCentresHint, customCentresToggle);
  customCentresPanel.append(customCentresHeader, customCentresEditor);

  customCentresToggle.addEventListener("click", () => {
    const open = customCentresEditor.style.display === "none";
    setCustomCentresEditorOpen(open);
    if (open) customCentresSearch.focus();
  });

  const fromInput = document.createElement("input");
  fromInput.id = "rsa-date-from";
  fromInput.type = "date";
  fromInput.value = settings.from;
  fromInput.title = "First date to accept (inclusive)";
  fromInput.style.cssText = fieldInputStyle + "width:110px;";

  const toInput = document.createElement("input");
  toInput.id = "rsa-date-to";
  toInput.type = "date";
  toInput.value = settings.to;
  toInput.title = "Last date to accept (inclusive)";
  toInput.style.cssText = fieldInputStyle + "width:110px;";

  const excludeInput = document.createElement("input");
  excludeInput.id = "rsa-exclude-dates";
  excludeInput.type = "text";
  excludeInput.placeholder = "YYYY-MM-DD, YYYY-MM-DD to YYYY-MM-DD";
  excludeInput.title =
    "Dates to ignore (inclusive). Use YYYY-MM-DD; separate entries with commas; " +
    "use 'to' for a continuous range.";
  excludeInput.autocomplete = "off";
  excludeInput.spellcheck = false;
  excludeInput.maxLength = 2000;
  excludeInput.style.cssText = "display:none;";

  const dateModeInput = document.createElement("input");
  dateModeInput.type = "hidden";
  dateModeInput.id = "rsa-date-mode";
  dateModeInput.value = settings.dateMode;

  const dateScheduleButton = document.createElement("button");
  dateScheduleButton.type = "button";
  dateScheduleButton.id = "rsa-date-scheduler-toggle";
  dateScheduleButton.title =
    "Open the date schedule to choose the included date window and excluded days";
  dateScheduleButton.setAttribute("aria-expanded", "false");
  dateScheduleButton.setAttribute("aria-controls", "rsa-date-scheduler");
  dateScheduleButton.style.cssText =
    fieldInputStyle +
    "cursor:pointer;text-align:left;white-space:nowrap;font-weight:normal;";

  let dateSchedulerIsOpen = false;
  let dateSchedulerMode = "any";
  let dateSchedulerMonth = new Date();
  let dateSchedulerPendingStart = null;

  const dateScheduler = document.createElement("div");
  dateScheduler.id = "rsa-date-scheduler";
  dateScheduler.setAttribute("role", "group");
  dateScheduler.setAttribute("aria-label", "Date schedule");
  dateScheduler.style.cssText =
    "display:none;flex-direction:column;gap:5px;background:#111827;border:1px solid #374151;" +
    "border-radius:4px;padding:8px;color:#d1d5db;font-size:11px;";

  const dateSchedulerTabs = document.createElement("div");
  dateSchedulerTabs.style.cssText =
    "display:flex;align-items:center;justify-content:space-between;gap:6px;";
  const dateSchedulerTabsGroup = document.createElement("div");
  dateSchedulerTabsGroup.style.cssText = "display:flex;align-items:center;gap:4px;";

  const dateWindowTab = document.createElement("button");
  dateWindowTab.type = "button";
  dateWindowTab.id = "rsa-date-tab-window";
  dateWindowTab.textContent = "Date window";
  dateWindowTab.setAttribute("aria-pressed", "true");

  const dateAnyTab = document.createElement("button");
  dateAnyTab.type = "button";
  dateAnyTab.id = "rsa-date-tab-any";
  dateAnyTab.textContent = "Any date";
  dateAnyTab.setAttribute("aria-pressed", "false");

  const dateExcludeTab = document.createElement("button");
  dateExcludeTab.type = "button";
  dateExcludeTab.id = "rsa-date-tab-exclude";
  dateExcludeTab.textContent = "Excluded days";
  dateExcludeTab.setAttribute("aria-pressed", "false");

  dateSchedulerTabsGroup.append(dateWindowTab, dateAnyTab, dateExcludeTab);

  const dateSchedulerDone = document.createElement("button");
  dateSchedulerDone.type = "button";
  dateSchedulerDone.id = "rsa-date-scheduler-done";
  dateSchedulerDone.textContent = "Done";
  dateSchedulerDone.style.cssText =
    "background:#1f2937;color:#d1d5db;border:1px solid #4b5563;border-radius:4px;" +
    "padding:2px 6px;cursor:pointer;font-size:11px;";

  dateSchedulerTabs.append(dateSchedulerTabsGroup, dateSchedulerDone);

  const dateMonthNav = document.createElement("div");
  dateMonthNav.style.cssText =
    "display:flex;align-items:center;justify-content:center;gap:8px;";
  const datePrevMonth = document.createElement("button");
  datePrevMonth.type = "button";
  datePrevMonth.id = "rsa-date-prev-month";
  datePrevMonth.textContent = "‹";
  datePrevMonth.setAttribute("aria-label", "Previous month");
  datePrevMonth.style.cssText =
    "background:#1f2937;color:#f9fafb;border:1px solid #4b5563;border-radius:4px;" +
    "width:24px;height:22px;padding:0;cursor:pointer;font-size:14px;line-height:1;";
  const dateMonthLabel = document.createElement("span");
  dateMonthLabel.id = "rsa-date-month-label";
  dateMonthLabel.style.cssText =
    "min-width:130px;text-align:center;color:#f9fafb;font-weight:bold;";
  const dateNextMonth = document.createElement("button");
  dateNextMonth.type = "button";
  dateNextMonth.id = "rsa-date-next-month";
  dateNextMonth.textContent = "›";
  dateNextMonth.setAttribute("aria-label", "Next month");
  dateNextMonth.style.cssText = datePrevMonth.style.cssText;
  dateMonthNav.append(datePrevMonth, dateMonthLabel, dateNextMonth);

  const dateSchedulerHint = document.createElement("div");
  dateSchedulerHint.id = "rsa-date-scheduler-hint";
  dateSchedulerHint.setAttribute("aria-live", "polite");
  dateSchedulerHint.style.cssText =
    "min-height:27px;color:#9ca3af;font-size:11px;line-height:1.25;";

  const dateWeekdays = document.createElement("div");
  dateWeekdays.style.cssText =
    "display:grid;grid-template-columns:repeat(7,38px);gap:2px;justify-content:center;" +
    "color:#9ca3af;text-align:center;font-size:10px;";
  ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].forEach((label) => {
    const dayLabel = document.createElement("span");
    dayLabel.textContent = label;
    dateWeekdays.append(dayLabel);
  });

  const dateSchedulerGrid = document.createElement("div");
  dateSchedulerGrid.id = "rsa-date-scheduler-grid";
  dateSchedulerGrid.setAttribute("aria-label", "Days in selected month");
  dateSchedulerGrid.style.cssText =
    "display:grid;grid-template-columns:repeat(7,38px);gap:2px;justify-content:center;";

  const dateSchedulerFooter = document.createElement("div");
  dateSchedulerFooter.style.cssText =
    "display:flex;align-items:center;justify-content:space-between;gap:8px;";

  const dateClearExclusionsButton = document.createElement("button");
  dateClearExclusionsButton.type = "button";
  dateClearExclusionsButton.id = "rsa-date-clear-exclusions";
  dateClearExclusionsButton.textContent = "Clear exclusions";
  dateClearExclusionsButton.style.cssText =
    "background:#1f2937;color:#d1d5db;border:1px solid #4b5563;border-radius:4px;" +
    "padding:2px 6px;cursor:pointer;font-size:11px;";
  dateClearExclusionsButton.style.display = "none";

  const dateSchedulerLegend = document.createElement("div");
  dateSchedulerLegend.setAttribute("aria-hidden", "true");
  dateSchedulerLegend.style.cssText =
    "display:flex;align-items:center;gap:8px;color:#9ca3af;white-space:nowrap;";
  const includedLegend = document.createElement("span");
  includedLegend.textContent = "■ In window";
  includedLegend.style.color = "#4ade80";
  const excludedLegend = document.createElement("span");
  excludedLegend.textContent = "■ Excluded";
  excludedLegend.style.color = "#f87171";
  dateSchedulerLegend.append(includedLegend, excludedLegend);

  dateSchedulerFooter.append(dateClearExclusionsButton, dateSchedulerLegend);
  dateScheduler.append(
    dateSchedulerTabs,
    dateMonthNav,
    dateSchedulerHint,
    dateWeekdays,
    dateSchedulerGrid,
    dateSchedulerFooter
  );

  const hiddenDateFields = document.createElement("div");
  hiddenDateFields.style.display = "none";
  hiddenDateFields.append(fromInput, toInput, excludeInput, dateModeInput);

  function getCurrentExcludedRanges() {
    const parsed = parseExcludedDatesInput(excludeInput.value);
    return parsed.ok ? parsed.ranges : [];
  }

  function countExcludedDays(ranges) {
    let total = 0;
    for (const range of ranges) {
      const from = parseDateInput(range.from);
      const to = parseDateInput(range.to);
      if (!from || !to) continue;
      const start = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
      const end = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
      total += Math.round((end - start) / 86400000) + 1;
    }
    return total;
  }

  function shiftDateInputValue(value, days) {
    const date = parseDateInput(value);
    if (!date) return null;
    date.setDate(date.getDate() + days);
    return toDateInputValue(date);
  }

  function toggleExcludedDate(ranges, isoDate) {
    const wasExcluded = ranges.some(
      (range) => isoDate >= range.from && isoDate <= range.to
    );
    const next = [];

    for (const range of ranges) {
      if (isoDate < range.from || isoDate > range.to) {
        next.push(range);
        continue;
      }
      if (isoDate > range.from) {
        next.push({ from: range.from, to: shiftDateInputValue(isoDate, -1) });
      }
      if (isoDate < range.to) {
        next.push({ from: shiftDateInputValue(isoDate, 1), to: range.to });
      }
    }

    if (!wasExcluded) next.push({ from: isoDate, to: isoDate });
    return mergeExcludedRanges(next.filter((range) => range.from && range.to));
  }

  function getDateScheduleButtonText() {
    const arrow = dateSchedulerIsOpen ? "▴" : "▾";
    if (dateSchedulerPendingStart) {
      return (
        `From ${formatDate(parseDateInput(dateSchedulerPendingStart))} ` +
        `— choose end date ${arrow}`
      );
    }

    const excludedCount = countExcludedDays(getCurrentExcludedRanges());
    const excludedLabel = excludedCount ? ` · ${excludedCount} excluded` : "";

    if (dateModeInput.value === DATE_MODE_ANY) {
      return `Any date${excludedLabel} ${arrow}`;
    }

    const from = parseDateInput(fromInput.value);
    const to = parseDateInput(toInput.value);
    if (!from || !to) return `Choose dates ${arrow}`;

    return `${formatDate(from)} – ${formatDate(to)}${excludedLabel} ${arrow}`;
  }

  function updateDateScheduleButton() {
    dateScheduleButton.innerText = getDateScheduleButtonText();
    dateScheduleButton.setAttribute("aria-expanded", String(dateSchedulerIsOpen));
    dateScheduleButton.style.background = dateSchedulerIsOpen ? "#374151" : "#1f2937";
  }

  function styleDateSchedulerTab(button, active) {
    button.setAttribute("aria-pressed", String(active));
    button.style.cssText =
      "border-radius:4px;padding:3px 7px;cursor:pointer;font-size:11px;" +
      (active
        ? "background:#2563eb;color:#fff;border:1px solid #2563eb;font-weight:bold;"
        : "background:#111827;color:#d1d5db;border:1px solid #4b5563;");
  }

  function styleCalendarDayButton(button, state) {
    const base =
      "width:38px;height:26px;padding:0;border-radius:3px;box-sizing:border-box;" +
      "font-family:Arial,sans-serif;font-size:11px;line-height:1;cursor:pointer;";
    let stateStyle;

    if (state.pending) {
      stateStyle =
        "background:#78350f;color:#fef3c7;border:1px solid #fbbf24;font-weight:bold;" +
        (state.excluded ? "text-decoration:line-through;" : "");
    } else if (state.excluded) {
      stateStyle =
        "background:#7f1d1d;color:#fee2e2;border:1px solid #f87171;font-weight:bold;" +
        "text-decoration:line-through;" +
        (state.included ? "box-shadow:inset 0 0 0 2px #22c55e;" : "");
    } else if (state.included) {
      stateStyle =
        "background:#166534;color:#f0fdf4;border:1px solid #22c55e;font-weight:bold;";
    } else {
      stateStyle = "background:#111827;color:#e5e7eb;border:1px solid #374151;";
    }

    button.style.cssText =
      base +
      stateStyle +
      (state.today ? "outline:1px solid #60a5fa;outline-offset:-3px;" : "");
  }

  function renderDateScheduler() {
    if (!dateSchedulerIsOpen) return;

    const year = dateSchedulerMonth.getFullYear();
    const monthIndex = dateSchedulerMonth.getMonth();
    const fromValue = fromInput.value;
    const toValue = toInput.value;
    const excludedRanges = getCurrentExcludedRanges();
    const todayIso = toDateInputValue(new Date());
    const showingCalendar = dateSchedulerMode !== "any";
    const rangeMode = dateModeInput.value === DATE_MODE_RANGE;

    styleDateSchedulerTab(dateWindowTab, dateSchedulerMode === "window");
    styleDateSchedulerTab(dateAnyTab, dateSchedulerMode === "any");
    styleDateSchedulerTab(dateExcludeTab, dateSchedulerMode === "exclude");
    includedLegend.style.display = rangeMode ? "inline" : "none";

    dateMonthNav.style.display = showingCalendar ? "flex" : "none";
    dateWeekdays.style.display = showingCalendar ? "grid" : "none";
    dateSchedulerGrid.style.display = showingCalendar ? "grid" : "none";
    dateSchedulerFooter.style.display = showingCalendar ? "flex" : "none";

    if (!showingCalendar) {
      dateSchedulerHint.textContent =
        "Every available date will be considered. Use Excluded days to skip particular dates.";
      dateSchedulerGrid.replaceChildren();
      updateDateScheduleButton();
      return;
    }

    dateMonthLabel.textContent = dateSchedulerMonth.toLocaleDateString("en-IE", {
      month: "long",
      year: "numeric"
    });

    datePrevMonth.disabled = year <= 2000 && monthIndex === 0;
    dateNextMonth.disabled = year >= 2100 && monthIndex === 11;
    datePrevMonth.style.opacity = datePrevMonth.disabled ? "0.4" : "1";
    dateNextMonth.style.opacity = dateNextMonth.disabled ? "0.4" : "1";

    dateClearExclusionsButton.style.display =
      dateSchedulerMode === "exclude" ? "inline-block" : "none";
    dateClearExclusionsButton.disabled = excludedRanges.length === 0;

    if (dateSchedulerMode === "exclude") {
      dateSchedulerHint.textContent = rangeMode
        ? "Click days to exclude or include them individually. Red days are excluded; " +
          "green days are inside the allowed date window."
        : "Click days to exclude or include them individually. Red days are excluded. " +
          "Any other date is included.";
    } else if (dateSchedulerPendingStart) {
      dateSchedulerHint.textContent =
        "Now click the end date. Click the start date again for a one-day window.";
    } else {
      dateSchedulerHint.textContent =
        "Click a start date, then an end date. Both endpoints and all days between them are included.";
    }

    const hasWindow =
      rangeMode &&
      !dateSchedulerPendingStart &&
      Boolean(fromValue && toValue);
    const offset = (new Date(year, monthIndex, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const fragment = document.createDocumentFragment();

    for (let i = 0; i < 42; i++) {
      const dayNumber = i - offset + 1;
      if (dayNumber < 1 || dayNumber > daysInMonth) {
        const blank = document.createElement("span");
        blank.style.cssText = "width:38px;height:26px;";
        fragment.append(blank);
        continue;
      }

      const date = new Date(year, monthIndex, dayNumber);
      const isoDate = toDateInputValue(date);
      const pending = dateSchedulerPendingStart === isoDate;
      const included =
        hasWindow && isoDate >= fromValue && isoDate <= toValue;
      const excluded = excludedRanges.some(
        (range) => isoDate >= range.from && isoDate <= range.to
      );
      const today = isoDate === todayIso;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "rsa-cal-day";
      if (included) button.classList.add("rsa-included");
      if (excluded) button.classList.add("rsa-excluded");
      if (pending) button.classList.add("rsa-pending");
      if (today) button.classList.add("rsa-today");
      button.textContent = String(dayNumber);
      button.dataset.date = isoDate;

      const accessibleDate = date.toLocaleDateString("en-IE", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric"
      });
      const status = [];
      if (pending) status.push("start date");
      else if (included) status.push("included");
      if (excluded) status.push("excluded");
      const accessibleLabel = status.length
        ? `${accessibleDate}, ${status.join(", ")}`
        : accessibleDate;
      button.setAttribute("aria-label", accessibleLabel);
      button.title = accessibleLabel;
      styleCalendarDayButton(button, { included, excluded, pending, today });
      button.addEventListener("click", () => {
        handleDateSchedulerDayClick(isoDate);
      });
      fragment.append(button);
    }

    dateSchedulerGrid.replaceChildren(fragment);
    updateDateScheduleButton();
  }

  function openDateScheduler() {
    dateSchedulerIsOpen = true;
    dateSchedulerMode =
      dateModeInput.value === DATE_MODE_RANGE ? "window" : "any";
    dateSchedulerPendingStart = null;

    const fromDate = parseDateInput(fromInput.value) || new Date();
    dateSchedulerMonth = new Date(fromDate.getFullYear(), fromDate.getMonth(), 1);
    dateScheduler.style.display = "flex";
    renderDateScheduler();
    clearSettingsError();
    updateApplyIndicator();
  }

  function closeDateScheduler() {
    const wasOpen = dateSchedulerIsOpen;
    dateSchedulerIsOpen = false;
    dateSchedulerPendingStart = null;
    dateScheduler.style.display = "none";
    updateDateScheduleButton();
    if (wasOpen) {
      clearSettingsError();
      updateApplyIndicator();
    }
  }

  function setDateSchedulerMode(mode) {
    if (dateSchedulerMode === mode) return;
    dateSchedulerMode = mode;
    dateSchedulerPendingStart = null;
    if (mode === "window") dateModeInput.value = DATE_MODE_RANGE;
    else if (mode === "any") dateModeInput.value = DATE_MODE_ANY;
    clearSettingsError();
    updateApplyIndicator();
    renderDateScheduler();
  }

  function changeDateSchedulerMonth(delta) {
    dateSchedulerMonth = new Date(
      dateSchedulerMonth.getFullYear(),
      dateSchedulerMonth.getMonth() + delta,
      1
    );
    renderDateScheduler();
  }

  function handleDateSchedulerDayClick(isoDate) {
    if (dateSchedulerMode === "window") {
      if (!dateSchedulerPendingStart) {
        dateSchedulerPendingStart = isoDate;
        renderDateScheduler();
        return;
      }

      if (isoDate < dateSchedulerPendingStart) {
        dateSchedulerPendingStart = isoDate;
        renderDateScheduler();
        return;
      }

      fromInput.value = dateSchedulerPendingStart;
      toInput.value = isoDate;
      dateSchedulerPendingStart = null;
      clearSettingsError();
      updateApplyIndicator();
      renderDateScheduler();
      return;
    }

    const ranges = getCurrentExcludedRanges();
    excludeInput.value = formatExcludedRanges(toggleExcludedDate(ranges, isoDate));
    clearSettingsError();
    updateApplyIndicator();
    renderDateScheduler();
  }

  dateScheduleButton.addEventListener("click", () => {
    if (dateSchedulerIsOpen) closeDateScheduler();
    else openDateScheduler();
  });
  dateSchedulerDone.addEventListener("click", closeDateScheduler);
  dateWindowTab.addEventListener("click", () => setDateSchedulerMode("window"));
  dateAnyTab.addEventListener("click", () => setDateSchedulerMode("any"));
  dateExcludeTab.addEventListener("click", () => setDateSchedulerMode("exclude"));
  datePrevMonth.addEventListener("click", () => changeDateSchedulerMonth(-1));
  dateNextMonth.addEventListener("click", () => changeDateSchedulerMonth(1));
  dateClearExclusionsButton.addEventListener("click", () => {
    excludeInput.value = "";
    clearSettingsError();
    updateApplyIndicator();
    renderDateScheduler();
  });

  const zoomOutInput = document.createElement("input");
  zoomOutInput.id = "rsa-zoom-out-clicks";
  zoomOutInput.type = "number";
  zoomOutInput.min = String(MIN_ZOOM_OUT_STEPS);
  zoomOutInput.max = String(MAX_ZOOM_OUT_STEPS);
  zoomOutInput.step = "1";
  zoomOutInput.value = String(settings.zoomOutClicks);
  zoomOutInput.title =
    "How many times to click RSA's map Zoom out button before scanning. " +
    "Higher values show more centres; 0 keeps the initial map view.";
  zoomOutInput.style.cssText = fieldInputStyle + "width:48px;";

  const applyBtn = document.createElement("button");
  applyBtn.type = "button";
  applyBtn.innerText = "Apply";
  applyBtn.title = "Save and use these settings";
  applyBtn.style.cssText =
    "background:#2563eb;color:#fff;border:none;padding:3px 6px;border-radius:4px;" +
    "cursor:pointer;font-size:11px;font-weight:bold;";

  const autoReloadBtn = document.createElement("button");
  autoReloadBtn.type = "button";
  autoReloadBtn.id = "rsa-auto-reload";
  autoReloadBtn.style.cssText =
    "color:#fff;border:none;padding:3px 6px;border-radius:4px;cursor:pointer;" +
    "font-size:11px;font-weight:bold;";

  const minDelayInput = document.createElement("input");
  minDelayInput.id = "rsa-reload-min";
  minDelayInput.type = "number";
  minDelayInput.min = String(MIN_RELOAD_SECONDS);
  minDelayInput.max = String(MAX_RELOAD_SECONDS);
  minDelayInput.step = "1";
  minDelayInput.value = String(settings.minDelaySec);
  minDelayInput.title = "Minimum seconds to wait before reloading";
  minDelayInput.style.cssText = fieldInputStyle + "width:48px;";

  const maxDelayInput = document.createElement("input");
  maxDelayInput.id = "rsa-reload-max";
  maxDelayInput.type = "number";
  maxDelayInput.min = String(MIN_RELOAD_SECONDS);
  maxDelayInput.max = String(MAX_RELOAD_SECONDS);
  maxDelayInput.step = "1";
  maxDelayInput.value = String(settings.maxDelaySec);
  maxDelayInput.title = "Maximum seconds to wait before reloading";
  maxDelayInput.style.cssText = fieldInputStyle + "width:48px;";

  const scheduleRow = document.createElement("div");
  scheduleRow.style.cssText =
    "display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:11px;";

  const reloadRangeGroup = document.createElement("span");
  reloadRangeGroup.style.cssText =
    "display:flex;align-items:center;gap:3px;color:#d1d5db;font-size:11px;";
  reloadRangeGroup.append("Reload after", minDelayInput, "to", maxDelayInput, "seconds");

  const statusText = document.createElement("span");
  statusText.setAttribute("aria-live", "polite");
  statusText.style.cssText = "flex:1 1 80px;";
  statusText.innerText = `Idle · ${getSearchScopeLabel()}`;

  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.innerText = "Start";
  toggleBtn.style.cssText =
    "background:#16a34a;color:#fff;border:none;padding:4px 6px;border-radius:5px;" +
    "cursor:pointer;font-weight:bold;";

  const testSoundBtn = document.createElement("button");
  testSoundBtn.type = "button";
  testSoundBtn.innerText = "Test Sound";
  testSoundBtn.style.cssText =
    "background:#374151;color:#fff;border:none;padding:4px 6px;border-radius:5px;cursor:pointer;";

  const optionsToggleBtn = document.createElement("button");
  optionsToggleBtn.type = "button";
  optionsToggleBtn.id = "rsa-options-toggle";
  optionsToggleBtn.setAttribute("aria-controls", "rsa-settings-body");
  optionsToggleBtn.style.cssText =
    "background:#374151;color:#fff;border:none;padding:4px 6px;border-radius:5px;" +
    "cursor:pointer;font-size:11px;";

  const controlsRow = document.createElement("div");
  controlsRow.style.cssText = "display:flex;flex-wrap:wrap;gap:4px;align-items:center;";

  function createFieldLabel(text, input) {
    const label = document.createElement("label");
    label.style.cssText = "display:flex;align-items:center;gap:3px;color:#d1d5db;font-size:11px;";
    label.append(text, input);
    return label;
  }

  function setOptionsCollapsed(collapsed) {
    optionsCollapsed = collapsed;
    if (collapsed) closeDateScheduler();
    settingsBody.style.display = collapsed ? "none" : "flex";
    optionsToggleBtn.innerText = collapsed ? "Options ▾" : "Hide options ▴";
    optionsToggleBtn.title = collapsed
      ? "Show centre, date, reload and zoom settings"
      : "Hide settings to make the monitor smaller";
    optionsToggleBtn.setAttribute("aria-expanded", String(!collapsed));

    try {
      window.localStorage.setItem(OPTIONS_COLLAPSED_KEY, collapsed ? "1" : "0");
    } catch (err) {
      console.warn("[RSA Monitor] Could not save options preference:", err);
    }
  }

  optionsToggleBtn.addEventListener("click", () => {
    setOptionsCollapsed(!optionsCollapsed);
  });

  const customCentreCheckboxes = new Map();

  function buildCustomCentreCheckboxes() {
    const names = Array.from(new Set(CENTRE_SUGGESTIONS))
      .sort((a, b) => a.localeCompare(b));
    const fragment = document.createDocumentFragment();

    for (const name of names) {
      const label = document.createElement("label");
      label.style.cssText =
        "display:flex;align-items:center;gap:5px;font-size:11px;cursor:pointer;white-space:nowrap;";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = name;
      checkbox.addEventListener("change", () => {
        clearSettingsError();
        updateCustomCentreHint();
        updateApplyIndicator();
      });

      label.append(checkbox, document.createTextNode(name));
      customCentreCheckboxes.set(getCentreKey(name), checkbox);
      fragment.appendChild(label);
    }

    customCentresList.appendChild(fragment);
  }

  function filterCustomCentreOptions() {
    const query = getCentreKey(customCentresSearch.value);

    for (const checkbox of customCentreCheckboxes.values()) {
      const label = checkbox.closest("label");
      if (!label) continue;
      label.style.display =
        !query || getCentreKey(checkbox.value).includes(query) ? "flex" : "none";
    }
  }

  function getCustomCentreSelectionFromUi() {
    const selected = [];

    for (const checkbox of customCentreCheckboxes.values()) {
      if (checkbox.checked) selected.push(checkbox.value);
    }

    selected.push(...splitCentreNames(customCentresExtra.value));
    return normalizeCentreList(selected);
  }

  function setCustomCentreSelection(names) {
    const list = normalizeCentreList(names);
    const selectedKeys = new Set(list.map(getCentreKey));

    for (const [key, checkbox] of customCentreCheckboxes) {
      checkbox.checked = selectedKeys.has(key);
    }

    const extras = list.filter(
      (name) => !customCentreCheckboxes.has(getCentreKey(name))
    );
    customCentresExtra.value = extras.join(", ");
    updateCustomCentreHint();
  }

  function updateCustomCentreHint() {
    const count = getCustomCentreSelectionFromUi().length;
    customCentresHint.textContent =
      count === 0
        ? "Custom centres: choose one or more for this search."
        : `Custom centres: ${count} selected for this search.`;
  }

  function setCustomCentresEditorOpen(open) {
    customCentresEditor.style.display = open ? "flex" : "none";
    customCentresToggle.textContent = open ? "Hide centres" : "Edit centres";
    customCentresToggle.setAttribute("aria-expanded", String(open));
  }

  function updateCentreModeUi() {
    const mode =
      centreSelect.value === ANY_CENTRE_VALUE
        ? CENTRE_MODE_ANY
        : centreSelect.value === CUSTOM_CENTRES_VALUE
          ? CENTRE_MODE_CUSTOM
          : CENTRE_MODE_SINGLE;
    const usingOther =
      mode === CENTRE_MODE_SINGLE && centreSelect.value === CUSTOM_CENTRE_VALUE;

    customCentreInput.style.display = usingOther ? "inline-block" : "none";
    customCentresPanel.style.display = mode === CENTRE_MODE_CUSTOM ? "flex" : "none";
    if (mode !== CENTRE_MODE_CUSTOM) setCustomCentresEditorOpen(false);
    return mode;
  }

  function getCentreDraftFromInputs() {
    const customCentres = getCustomCentreSelectionFromUi();

    if (centreSelect.value === ANY_CENTRE_VALUE) {
      return { centreMode: CENTRE_MODE_ANY, centre: settings.centre, customCentres };
    }
    if (centreSelect.value === CUSTOM_CENTRES_VALUE) {
      return { centreMode: CENTRE_MODE_CUSTOM, centre: settings.centre, customCentres };
    }

    return {
      centreMode: CENTRE_MODE_SINGLE,
      centre: normalizeText(
        centreSelect.value === CUSTOM_CENTRE_VALUE
          ? customCentreInput.value
          : centreSelect.value
      ).slice(0, 120),
      customCentres
    };
  }

  buildCustomCentreCheckboxes();

  function updateAutoReloadUi() {
    autoReloadBtn.innerText = `Auto-reload: ${settings.autoReload ? "ON" : "OFF"}`;
    autoReloadBtn.style.background = settings.autoReload ? "#15803d" : "#4b5563";
    autoReloadBtn.setAttribute("aria-pressed", String(settings.autoReload));
    autoReloadBtn.title = settings.autoReload
      ? "Automatic reload and retry is ON — click to turn it off"
      : "Automatic reload and retry is OFF — click to turn it on";
  }

  function clearSettingsError() {
    settingsError.textContent = "";
    settingsError.style.display = "none";
    [
      centreSelect,
      customCentreInput,
      customCentresExtra,
      fromInput,
      toInput,
      excludeInput,
      dateScheduleButton,
      zoomOutInput,
      minDelayInput,
      maxDelayInput
    ].forEach((input) => {
      input.style.borderColor = "#4b5563";
    });
  }

  function showSettingsError(message) {
    settingsError.textContent = message;
    settingsError.style.display = message ? "block" : "none";
  }

  function isSettingsFormDirty() {
    const draft = getCentreDraftFromInputs();

    if (dateSchedulerPendingStart) return true;

    return (
      draft.centre !== settings.centre ||
      draft.centreMode !== settings.centreMode ||
      !centreListsEqual(draft.customCentres, settings.customCentres) ||
      dateModeInput.value !== settings.dateMode ||
      fromInput.value !== settings.from ||
      toInput.value !== settings.to ||
      excludeInput.value.trim() !== formatExcludedRanges(settings.excludedRanges) ||
      zoomOutInput.value.trim() !== String(settings.zoomOutClicks) ||
      Number(minDelayInput.value) !== settings.minDelaySec ||
      Number(maxDelayInput.value) !== settings.maxDelaySec
    );
  }

  function updateApplyIndicator() {
    const changed = isSettingsFormDirty();

    applyBtn.style.background = changed ? "#d97706" : "#2563eb";
    applyBtn.title = changed
      ? "Apply these changes"
      : "Settings are already applied";
  }

  function onlyAutoReloadChanged(previous, next) {
    return (
      previous.centre === next.centre &&
      previous.centreMode === next.centreMode &&
      previous.dateMode === next.dateMode &&
      centreListsEqual(previous.customCentres, next.customCentres) &&
      previous.from === next.from &&
      previous.to === next.to &&
      excludedRangesEqual(previous.excludedRanges, next.excludedRanges) &&
      previous.zoomOutClicks === next.zoomOutClicks &&
      previous.minDelaySec === next.minDelaySec &&
      previous.maxDelaySec === next.maxDelaySec &&
      previous.autoReload !== next.autoReload
    );
  }

  function applyAutoReloadBehavior() {
    if (!isRunning) return;

    if (!settings.autoReload) {
      // Let an in-progress scan finish; finishCheckWithoutMatch() will park it.
      if (activeCheckSerial === runSerial) return;

      const wasCountingDown = countdownInterval !== null;
      clearCountdown();
      if (wasCountingDown) {
        updateStatus("Paused — auto-reload off");
      }
      return;
    }

    // Turning auto-reload back on resumes from a parked state.
    if (
      startPending ||
      activeCheckSerial === runSerial ||
      countdownInterval !== null
    ) {
      return;
    }

    if (isSettingsFormDirty()) {
      updateStatus("Changes pending — click Apply");
      return;
    }

    scheduleReload(runSerial);
  }

  async function setAutoReloadEnabled(enabled) {
    if (settings.autoReload === enabled) return;

    const previous = settings;
    settings = { ...settings, autoReload: enabled };
    updateAutoReloadUi();
    updateApplyIndicator();

    try {
      await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
    } catch (err) {
      console.warn("[RSA Monitor] Could not save auto-reload setting:", err);
      settings = previous;
      updateAutoReloadUi();
      updateApplyIndicator();
      showSettingsError("Could not save auto-reload setting.");
      return;
    }

    applyAutoReloadBehavior();
  }

  function readSettingsFromInputs() {
    updateCentreModeUi();

    if (dateSchedulerPendingStart) {
      dateScheduleButton.style.borderColor = "#fbbf24";
      return {
        ok: false,
        message: "Choose the end date for the date window."
      };
    }

    const draft = getCentreDraftFromInputs();
    const { centre, centreMode, customCentres } = draft;
    const from = fromInput.value;
    const to = toInput.value;
    const fromDate = parseDateInput(from);
    const toDate = parseDateInput(to);
    const excludeResult = parseExcludedDatesInput(excludeInput.value);
    const zoomOutRaw = zoomOutInput.value.trim();
    const zoomOutClicks = Number(zoomOutRaw);
    const zoomOutValid =
      zoomOutRaw !== "" &&
      Number.isInteger(zoomOutClicks) &&
      zoomOutClicks >= MIN_ZOOM_OUT_STEPS &&
      zoomOutClicks <= MAX_ZOOM_OUT_STEPS;
    const minDelaySec = Number(minDelayInput.value);
    const maxDelaySec = Number(maxDelayInput.value);
    const minValid =
      Number.isInteger(minDelaySec) &&
      minDelaySec >= MIN_RELOAD_SECONDS &&
      minDelaySec <= MAX_RELOAD_SECONDS;
    const maxValid =
      Number.isInteger(maxDelaySec) &&
      maxDelaySec >= MIN_RELOAD_SECONDS &&
      maxDelaySec <= MAX_RELOAD_SECONDS;
    const centreValid =
      centreMode === CENTRE_MODE_ANY ||
      (centreMode === CENTRE_MODE_CUSTOM
        ? customCentres.length > 0
        : Boolean(centre));
    const usingOtherSingle =
      centreMode === CENTRE_MODE_SINGLE &&
      centreSelect.value === CUSTOM_CENTRE_VALUE;

    centreSelect.style.borderColor = centreValid ? "#4b5563" : "#ef4444";
    customCentreInput.style.borderColor =
      usingOtherSingle && !centre ? "#ef4444" : "#4b5563";
    customCentresExtra.style.borderColor =
      centreMode === CENTRE_MODE_CUSTOM && customCentres.length === 0
        ? "#ef4444"
        : "#4b5563";
    fromInput.style.borderColor = fromDate ? "#4b5563" : "#ef4444";
    toInput.style.borderColor = toDate ? "#4b5563" : "#ef4444";
    excludeInput.style.borderColor = excludeResult.ok ? "#4b5563" : "#ef4444";
    dateScheduleButton.style.borderColor =
      fromDate && toDate ? "#4b5563" : "#ef4444";
    zoomOutInput.style.borderColor = zoomOutValid ? "#4b5563" : "#ef4444";
    minDelayInput.style.borderColor = minValid ? "#4b5563" : "#ef4444";
    maxDelayInput.style.borderColor = maxValid ? "#4b5563" : "#ef4444";

    if (centreMode === CENTRE_MODE_CUSTOM && customCentres.length === 0) {
      return { ok: false, message: "Choose at least one custom centre." };
    }
    if (centreMode === CENTRE_MODE_SINGLE && !centre) {
      return { ok: false, message: "Choose a test centre." };
    }
    if (!fromDate || !toDate) {
      return { ok: false, message: "Choose a From and To date." };
    }
    if (fromDate > toDate) {
      fromInput.style.borderColor = "#ef4444";
      toInput.style.borderColor = "#ef4444";
      return { ok: false, message: "From must be on or before To." };
    }
    if (!excludeResult.ok) {
      return { ok: false, message: excludeResult.message };
    }
    if (!zoomOutValid) {
      return {
        ok: false,
        message: `Map zoom-out steps must be a whole number between ${MIN_ZOOM_OUT_STEPS} and ${MAX_ZOOM_OUT_STEPS}.`
      };
    }
    if (!minValid || !maxValid) {
      return {
        ok: false,
        message: `Reload seconds must be whole numbers between ${MIN_RELOAD_SECONDS} and ${MAX_RELOAD_SECONDS}.`
      };
    }
    if (minDelaySec > maxDelaySec) {
      minDelayInput.style.borderColor = "#ef4444";
      maxDelayInput.style.borderColor = "#ef4444";
      return { ok: false, message: "Reload from must be on or before Reload to." };
    }

    return {
      ok: true,
      value: {
        centre,
        centreMode,
        customCentres,
        dateMode:
          dateModeInput.value === DATE_MODE_RANGE ? DATE_MODE_RANGE : DATE_MODE_ANY,
        zoomOutClicks,
        excludedRanges: excludeResult.ranges,
        from,
        to,
        autoReload: settings.autoReload,
        minDelaySec,
        maxDelaySec
      }
    };
  }

  function renderCentreOptions() {
    const previousValue = centreSelect.value;
    const names = new Set(knownCentres.values());
    if (settings.centre) names.add(settings.centre);

    const fragment = document.createDocumentFragment();

    const anyOption = document.createElement("option");
    anyOption.value = ANY_CENTRE_VALUE;
    anyOption.textContent = "Any centre";
    anyOption.title = "Search all test centres";
    fragment.append(anyOption);

    const customGroupOption = document.createElement("option");
    customGroupOption.value = CUSTOM_CENTRES_VALUE;
    customGroupOption.textContent = "Custom centres…";
    customGroupOption.title = "Search a custom group of centres";
    fragment.append(customGroupOption);

    const separator = document.createElement("option");
    separator.disabled = true;
    separator.textContent = "────────────";
    fragment.append(separator);

    Array.from(names)
      .sort((a, b) => a.localeCompare(b))
      .forEach((name) => {
        const option = document.createElement("option");
        option.value = name;
        option.textContent = name;
        fragment.append(option);
      });

    const customOption = document.createElement("option");
    customOption.value = CUSTOM_CENTRE_VALUE;
    customOption.textContent = "Other / type a centre…";
    fragment.append(customOption);

    centreSelect.replaceChildren(fragment);

    const values = Array.from(centreSelect.options, (option) => option.value);
    if (previousValue && values.includes(previousValue)) {
      centreSelect.value = previousValue;
    } else if (settings.centre && values.includes(settings.centre)) {
      centreSelect.value = settings.centre;
    } else {
      centreSelect.value = CUSTOM_CENTRE_VALUE;
    }
  }

  function syncSettingsUi() {
    renderCentreOptions();

    if (settings.centreMode === CENTRE_MODE_ANY) {
      centreSelect.value = ANY_CENTRE_VALUE;
      customCentreInput.value = "";
    } else if (settings.centreMode === CENTRE_MODE_CUSTOM) {
      centreSelect.value = CUSTOM_CENTRES_VALUE;
      customCentreInput.value = "";
    } else {
      centreSelect.value = settings.centre;
      if (centreSelect.value !== settings.centre) {
        centreSelect.value = CUSTOM_CENTRE_VALUE;
        customCentreInput.value = settings.centre;
      } else {
        customCentreInput.value = "";
      }
    }

    setCustomCentreSelection(settings.customCentres);
    customCentresSearch.value = "";
    filterCustomCentreOptions();
    customCentresList.scrollTop = 0;
    setCustomCentresEditorOpen(false);
    updateCentreModeUi();

    fromInput.value = settings.from;
    toInput.value = settings.to;
    dateModeInput.value = settings.dateMode;
    excludeInput.value = formatExcludedRanges(settings.excludedRanges);
    zoomOutInput.value = String(settings.zoomOutClicks);
    minDelayInput.value = String(settings.minDelaySec);
    maxDelayInput.value = String(settings.maxDelaySec);
    updateAutoReloadUi();
    closeDateScheduler();
    const excludedTitle = settings.excludedRanges.length
      ? ` · excluding ${formatExcludedRanges(settings.excludedRanges)}`
      : "";
    panel.title =
      `RSA slot monitor · ${getSearchScopeTitleLabel()} · ${getAlertWindowLabel()}` +
      excludedTitle;
    clearSettingsError();
    updateApplyIndicator();
  }

  async function applySettings(next, { persist = true, announce = false } = {}) {
    const normalized = normalizeSettings(next);
    if (!normalized) {
      showSettingsError(
        "Enter a valid centre selection, date range, excluded dates, zoom-out steps and reload range."
      );
      return false;
    }

    if (settingsEqual(settings, normalized)) {
      clearSettingsError();
      if (persist) {
        syncSettingsUi();
        applyAutoReloadBehavior();
      }
      return true;
    }

    const previous = settings;
    settings = normalized;

    if (persist) {
      try {
        await chrome.storage.local.set({ [SETTINGS_KEY]: normalized });
      } catch (err) {
        console.warn("[RSA Monitor] Could not save settings:", err);
        settings = previous;
        syncSettingsUi();
        showSettingsError("Could not save settings.");
        return false;
      }
    }

    clearSettingsError();
    syncSettingsUi();

    if (isRunning) {
      reloadForNewSettings();
    } else if (announce) {
      panel.style.background = "#111";
      updateStatus(`Idle · ${getSearchScopeLabel()}`);
    }

    return true;
  }

  async function handleApplySettings() {
    const result = readSettingsFromInputs();
    if (!result.ok) {
      showSettingsError(result.message);
      return;
    }
    await applySettings(result.value, { persist: true, announce: true });
  }

  function updateStatus(msg) {
    statusText.innerText = msg;
  }

  function setUiRunning(running) {
    toggleBtn.innerText = running ? "Stop" : "Start";
    toggleBtn.style.background = running ? "#dc2626" : "#16a34a";
  }

  function clearCountdown() {
    countdownGeneration++;
    countdownInterval = null;
  }

  function reloadForNewSettings() {
    if (!isRunning || startPending) return;

    runSerial++;
    activeCheckSerial = null;
    clearCountdown();
    updateStatus("Reloading with new settings…");

    // A clean reload is deliberate here: it closes any location/map overlays
    // left by the old search and lets the monitored tab resume with the new
    // centre and dates without racing the old check.
    sleep(400).then(() => {
      if (isRunning) location.reload();
    });
  }

  function forceStopLocally(label) {
    isRunning = false;
    runSerial++;
    activeCheckSerial = null;
    clearPauseState();
    clearCountdown();
    setUiRunning(false);
    updateStatus(label);
  }

  async function startMonitor() {
    if (isRunning || startPending) return;

    unlockAudio();
    startPending = true;

    try {
      const result = readSettingsFromInputs();
      if (!result.ok) {
        setOptionsCollapsed(false);
        showSettingsError(result.message);
        updateStatus("Fix settings above");
        return;
      }

      if (!(await applySettings(result.value, { persist: true, announce: false }))) {
        setOptionsCollapsed(false);
        updateStatus("Could not start — settings not saved");
        return;
      }

      monitorCycleStartedAt = Date.now();

      // If the user already opened RSA's centre chooser, make the selected
      // centre current before monitoring begins.
      try {
        await autoSelectOpenCentreDialog();
      } catch (err) {
        console.warn("[RSA Monitor] Pre-start centre selection failed:", err);
      }

      isRunning = true;
      runSerial++;
      const serial = runSerial;
      panel.style.background = "#111";
      setUiRunning(true);
      updateStatus("Starting…");

      const response = await sendMsg({ action: "startMonitor" }, 5000);
      if (serial !== runSerial || !isRunning) return;

      if (!response.ok) {
        forceStopLocally(
          response.reason === "NO_TAB"
            ? "Open this on the RSA page"
            : "Could not start — reload the extension"
        );
        return;
      }

      // Tuck the settings away while monitoring so the controls stay unobtrusive.
      setOptionsCollapsed(true);
      checkOnceThenScheduleReload(serial);
    } finally {
      startPending = false;
    }
  }

  async function stopMonitor(label = "Stopped") {
    isRunning = false;
    runSerial++;
    activeCheckSerial = null;
    clearPauseState();
    clearCountdown();
    setUiRunning(false);
    updateStatus(label);

    await sendMsg({ action: "stopMonitor" }, 3000);
  }

  applyBtn.onclick = () => {
    handleApplySettings().catch((err) => {
      console.warn("[RSA Monitor] Apply settings failed:", err);
    });
  };

  toggleBtn.onclick = () => {
    if (isRunning) stopMonitor("Stopped");
    else startMonitor();
  };

  testSoundBtn.onclick = () => {
    unlockAudio();
    playAlertSound(false);
  };

  autoReloadBtn.onclick = () => {
    setAutoReloadEnabled(!settings.autoReload).catch((err) => {
      console.warn("[RSA Monitor] Auto-reload toggle failed:", err);
    });
  };

  [
    customCentreInput,
    customCentresExtra,
    fromInput,
    toInput,
    excludeInput,
    zoomOutInput,
    minDelayInput,
    maxDelayInput
  ].forEach((input) => {
    input.addEventListener("input", () => {
      clearSettingsError();
      updateApplyIndicator();
    });
  });

  customCentresExtra.addEventListener("input", updateCustomCentreHint);
  customCentresSearch.addEventListener("input", filterCustomCentreOptions);

  centreSelect.addEventListener("change", () => {
    const mode = updateCentreModeUi();

    if (mode === CENTRE_MODE_SINGLE && centreSelect.value === CUSTOM_CENTRE_VALUE) {
      customCentreInput.value = "";
      customCentreInput.focus();
    } else if (mode === CENTRE_MODE_CUSTOM) {
      const noSelection = getCustomCentreSelectionFromUi().length === 0;
      setCustomCentresEditorOpen(noSelection);
      if (noSelection) customCentresSearch.focus();
    }

    clearSettingsError();
    updateApplyIndicator();
  });

  function handleSettingsKeydown(event) {
    if (
      event.key !== "Enter" ||
      !(event.target instanceof HTMLInputElement) ||
      event.target.dataset.noApply === "true"
    ) {
      return;
    }
    event.preventDefault();
    applyBtn.click();
  }

  settingsRow.addEventListener("keydown", handleSettingsKeydown);
  scheduleRow.addEventListener("keydown", handleSettingsKeydown);
  customCentresPanel.addEventListener("keydown", handleSettingsKeydown);

  syncSettingsUi();
  setUiRunning(false);

  settingsRow.append(
    createFieldLabel("Centre", centreControl),
    createFieldLabel("Dates", dateScheduleButton),
    applyBtn
  );
  scheduleRow.append(
    autoReloadBtn,
    reloadRangeGroup,
    createFieldLabel("Map zoom-out steps", zoomOutInput)
  );
  controlsRow.append(toggleBtn, testSoundBtn, optionsToggleBtn, statusText);
  settingsBody.append(
    settingsRow,
    dateScheduler,
    customCentresPanel,
    scheduleRow,
    settingsError,
    hiddenDateFields
  );
  panel.append(settingsBody, controlsRow);
  document.body.appendChild(panel);
  setOptionsCollapsed(optionsCollapsed);

  // ===== MESSAGE HANDLING =====
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.action !== "forceStop") return;

    if (isRunning) {
      forceStopLocally("Stopped — monitoring moved to another tab");
    }
    sendResponse({ ok: true });
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local" || !changes[SETTINGS_KEY]) return;

    const next = normalizeStoredSettings(changes[SETTINGS_KEY].newValue);
    if (!next || settingsEqual(settings, next)) return;

    if (onlyAutoReloadChanged(settings, next)) {
      settings = next;
      updateAutoReloadUi();
      updateApplyIndicator();
      applyAutoReloadBehavior();
      return;
    }

    applySettings(next, { persist: false, announce: true }).catch((err) => {
      console.warn("[RSA Monitor] Could not apply updated settings:", err);
    });
  });

  let highlightQueued = false;

  function scheduleHighlight() {
    if (highlightQueued) return;

    if (typeof requestAnimationFrame !== "function") {
      highlight10AmSlotsIfVisible();
      return;
    }

    highlightQueued = true;
    requestAnimationFrame(() => {
      highlightQueued = false;
      highlight10AmSlotsIfVisible();
    });
  }

  // One observer for the page, throttled to one scan per animation frame.
  const calendarObserver = new MutationObserver(scheduleHighlight);
  calendarObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true
  });
  highlight10AmSlotsIfVisible();

  // UI automation is only reliable while RSA's tab is actually visible.
  // Suspend all menu/map clicks and reload timers while hidden, then resume
  // from a clean page when the tab is shown again.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") pauseForHiddenTab();
    else resumeFromHiddenTab();
  });

  // ===== AUTO-RESUME =====
  (async () => {
    const serialAtLoad = runSerial;
    const state = await sendMsg({ action: "checkAutoStart" }, 5000);

    if (!state.shouldRun || isRunning || runSerial !== serialAtLoad) return;

    isRunning = true;
    runSerial++;
    setUiRunning(true);
    updateStatus("Resuming…");
    checkOnceThenScheduleReload(runSerial);
  })();
})();
