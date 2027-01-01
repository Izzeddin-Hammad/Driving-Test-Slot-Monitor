const KEYS = {
  monitoredTabId: "rsa_monitored_tab_id",
  reopenTries: "rsa_reopen_tries",
  alertTabId: "rsa_alert_tab_id"
};

const LEGACY_KEYS = [
  "rsa_pending_reopen",
  "rsa_booking_url",
  "rsa_redirect_tries"
];

const MAX_CONSECUTIVE_REOPENS = 5;
const RECOVERY_URL = "https://myroadsafety.rsa.ie/portal/my-goals";
const NOTIFICATION_ID = "rsa-slot-found";
const NOTIFICATION_ICON = "icons/icon128.png";
const LEGACY_NOTIFICATION_IDS = ["rsa-killester-slot"];

function getTabId(sender) {
  return sender?.tab?.id ?? null;
}

function cleanNotificationText(value, fallback = "") {
  return String(value || fallback)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

async function clearAlertNotification() {
  for (const notificationId of [NOTIFICATION_ID, ...LEGACY_NOTIFICATION_IDS]) {
    try {
      await chrome.notifications.clear(notificationId);
    } catch (err) {
      console.warn("[RSA Monitor] Could not clear notification:", err);
    }
  }
}

async function focusAlertTab(tabId) {
  if (!Number.isInteger(tabId)) return;

  try {
    const tab = await chrome.tabs.get(tabId);
    await chrome.tabs.update(tabId, { active: true });
    if (tab.windowId != null) {
      await chrome.windows.update(tab.windowId, { focused: true });
    }
  } catch (err) {
    console.warn("[RSA Monitor] Alert tab is no longer available:", err);
  }
}

async function startMonitorForTab(tabId) {
  const data = await chrome.storage.local.get([KEYS.monitoredTabId]);
  const previousTabId = data[KEYS.monitoredTabId];

  await chrome.storage.local.set({
    [KEYS.monitoredTabId]: tabId,
    [KEYS.reopenTries]: 0,
    [KEYS.alertTabId]: null
  });

  await clearAlertNotification();

  // If monitoring was running in another RSA tab, stop its local loop. Its old
  // 404 counters and updates are rejected from now on because it is no longer
  // the monitored tab.
  if (previousTabId != null && previousTabId !== tabId) {
    chrome.tabs
      .sendMessage(previousTabId, { action: "forceStop" })
      .catch(() => {});
  }

  return { ok: true };
}

async function stopMonitorForTab(tabId) {
  const data = await chrome.storage.local.get([KEYS.monitoredTabId]);

  if (tabId != null && data[KEYS.monitoredTabId] === tabId) {
    await chrome.storage.local.set({
      [KEYS.monitoredTabId]: null,
      [KEYS.reopenTries]: 0
    });
    return { ok: true, stopped: true };
  }

  return { ok: true, stopped: false };
}

async function reopenTab(tabId) {
  const data = await chrome.storage.local.get([
    KEYS.monitoredTabId,
    KEYS.reopenTries
  ]);

  if (tabId == null || data[KEYS.monitoredTabId] !== tabId) {
    return { ok: false, reason: "NOT_MONITORED" };
  }

  const tries = Number(data[KEYS.reopenTries] || 0);
  if (tries >= MAX_CONSECUTIVE_REOPENS) {
    // The content script decides whether to keep retrying (Auto-reload ON) or
    // park (Auto-reload OFF). Do not clear the monitored tab here; Auto-reload
    // needs the session to survive the pause.
    return { ok: false, reason: "MAX_REOPENS" };
  }

  await chrome.storage.local.set({ [KEYS.reopenTries]: tries + 1 });

  try {
    // Recover in the same tab. The tab id stays the same, so the reloaded page
    // is recognised as the monitored tab immediately and resumes without the
    // old create-tab race condition.
    await chrome.tabs.update(tabId, { url: RECOVERY_URL, active: true });
  } catch (err) {
    console.warn("[RSA Monitor] Could not reopen tab:", err);
    return { ok: false, reason: "REOPEN_FAILED" };
  }

  return { ok: true };
}

function getNotificationMatches(message) {
  const raw = Array.isArray(message.matches) ? message.matches : [];
  const list = [];
  const seen = new Set();

  for (const item of raw) {
    const centre = cleanNotificationText(item?.centre ?? item?.centreName, "");
    const date = cleanNotificationText(item?.date ?? item?.datePart, "");
    if (!centre || !date) continue;

    const key = `${centre.toLowerCase()}|${date.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ centre, date });
  }

  if (list.length === 0) {
    list.push({
      centre: cleanNotificationText(message.centre, "Test centre"),
      date: cleanNotificationText(message.date, "next available date")
    });
  }

  return list;
}

async function notifySlotFound(tabId, message) {
  const data = await chrome.storage.local.get([KEYS.monitoredTabId]);

  if (tabId == null || data[KEYS.monitoredTabId] !== tabId) {
    return { ok: false, reason: "NOT_MONITORED" };
  }

  const matches = getNotificationMatches(message);
  const uniqueCentreNames = Array.from(
    new Map(matches.map((match) => [match.centre.toLowerCase(), match.centre])).values()
  );
  let title;
  let body;

  if (uniqueCentreNames.length <= 1) {
    title = `${matches[0].centre}: test slot available`;
    body =
      matches.length === 1
        ? `Next date: ${matches[0].date}. Open the tab to book now.`
        : `Next dates: ${matches.map((match) => match.date).join(", ")}. Open the tab to book now.`;
  } else {
    title = `${uniqueCentreNames.length} test centres have slots`;
    const preview = matches
      .slice(0, 4)
      .map((match) => `${match.centre}: ${match.date}`)
      .join(" · ");
    body = `${preview}${matches.length > 4 ? ` · +${matches.length - 4} more` : ""}. Open the tab to choose one.`;
  }

  // A match ends the monitoring session. Clear the monitored-tab state in the
  // same write as the alert so a reload or any queued action cannot
  // automatically resume and alert on the same slot again.
  await chrome.storage.local.set({
    [KEYS.monitoredTabId]: null,
    [KEYS.reopenTries]: 0,
    [KEYS.alertTabId]: tabId
  });

  let notified = false;
  try {
    await chrome.notifications.create(NOTIFICATION_ID, {
      type: "basic",
      iconUrl: chrome.runtime.getURL(NOTIFICATION_ICON),
      title: cleanNotificationText(title, "Test slot available"),
      message: cleanNotificationText(body, "A test slot is available."),
      contextMessage: "RSA Test Slot Monitor",
      priority: 2,
      requireInteraction: true
    });
    notified = true;
  } catch (err) {
    console.warn("[RSA Monitor] Could not show notification:", err);
  }

  return { ok: true, notified };
}

async function handleMessage(message, sender) {
  const tabId = getTabId(sender);
  const action = message?.action;

  switch (action) {
    case "startMonitor":
      if (tabId == null) return { ok: false, reason: "NO_TAB" };
      return startMonitorForTab(tabId);

    case "stopMonitor":
      return stopMonitorForTab(tabId);

    case "checkAutoStart": {
      const data = await chrome.storage.local.get([
        KEYS.monitoredTabId,
        KEYS.reopenTries
      ]);
      return {
        shouldRun: tabId != null && data[KEYS.monitoredTabId] === tabId,
        reopenTries: Number(data[KEYS.reopenTries] || 0)
      };
    }

    case "updateState": {
      if (tabId == null) return { ok: false, reason: "NO_TAB" };

      const data = await chrome.storage.local.get([KEYS.monitoredTabId]);
      if (data[KEYS.monitoredTabId] !== tabId) {
        return { ok: false, reason: "NOT_MONITORED" };
      }

      const tries = Number(message.reopenTries);
      if (!Number.isFinite(tries) || tries < 0) {
        return { ok: false, reason: "BAD_STATE" };
      }

      await chrome.storage.local.set({ [KEYS.reopenTries]: Math.floor(tries) });
      return { ok: true };
    }

    case "reopenTab":
      return reopenTab(tabId);

    case "slotFound":
      return notifySlotFound(tabId, message);

    default:
      return { ok: false, reason: "UNKNOWN_ACTION" };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then((response) => sendResponse(response))
    .catch((err) => {
      console.error("[RSA Monitor] Background error:", err);
      try {
        sendResponse({
          ok: false,
          reason: "ERROR",
          error: err?.message || String(err)
        });
      } catch (replyErr) {
        console.warn("[RSA Monitor] Could not reply to tab:", replyErr);
      }
    });

  return true;
});

chrome.notifications.onClicked.addListener((notificationId) => {
  if (notificationId !== NOTIFICATION_ID) return;

  (async () => {
    const data = await chrome.storage.local.get([KEYS.alertTabId]);
    const tabId = data[KEYS.alertTabId];

    await chrome.storage.local.set({ [KEYS.alertTabId]: null });
    await clearAlertNotification();
    await focusAlertTab(tabId);
  })().catch((err) => {
    console.warn("[RSA Monitor] Notification click failed:", err);
  });
});

chrome.tabs.onRemoved.addListener((closedTabId) => {
  (async () => {
    const data = await chrome.storage.local.get([
      KEYS.monitoredTabId,
      KEYS.alertTabId,
      KEYS.reopenTries
    ]);

    const updates = {};

    if (data[KEYS.monitoredTabId] === closedTabId) {
      updates[KEYS.monitoredTabId] = null;
      updates[KEYS.reopenTries] = 0;
    }

    if (data[KEYS.alertTabId] === closedTabId) {
      updates[KEYS.alertTabId] = null;
      await clearAlertNotification();
    }

    if (Object.keys(updates).length > 0) {
      await chrome.storage.local.set(updates);
    }
  })().catch((err) => {
    console.warn("[RSA Monitor] Tab cleanup failed:", err);
  });
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.remove(LEGACY_KEYS).catch((err) => {
    console.warn("[RSA Monitor] Could not remove legacy state:", err);
  });

  LEGACY_NOTIFICATION_IDS.forEach((notificationId) => {
    chrome.notifications.clear(notificationId).catch((err) => {
      console.warn("[RSA Monitor] Could not clear legacy notification:", err);
    });
  });
});
