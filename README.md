# Driving Test Slot Monitor

An **unofficial Chrome extension** that watches MyRoadSafety driving-test availability in a logged-in browser session and notifies you when a matching slot appears.

**Version:** 2.7

**Status:** Personal, experimental project — not published on the Chrome Web Store.

> **Disclaimer:** This project is not affiliated with, endorsed by, or approved by the Road Safety Authority (RSA). MyRoadSafety is an RSA service. This extension does not bypass login, queues, verification or anti-bot protections. Review RSA's terms of use before using it. Use at your own risk.

The extension helps you **notice** availability. It does **not** complete a booking: it does not choose an appointment time or submit a booking on your behalf. When a single centre matches, it can select that centre in RSA's chooser; you still choose and confirm the slot.

## Features

- **Centre selection**
  - **Single centre** — watch one RSA test centre.
  - **Any centre** — scan the centres shown in the map after zooming out.
  - **Custom centres** — pick several centres from a searchable list, or add names that are not in the built-in list.
- **Any date by default** — search every available date without a From/To restriction; excluded days are still skipped.
- **Date-window calendar** — click a start date and then an end date; both endpoints and every day between them are selected and coloured green.
- **Excluded-days calendar** — switch tabs in the same schedule and click individual days to exclude or re-include them. Excluded days are coloured red.
- **Automatic checks** — reload the booking flow repeatedly and scan availability.
- **Complete-map checks** — wait for the map canvas and a settled centre-card list before scanning, so a half-rendered one-card map is not treated as a completed search.
- **Configurable reload interval** — set a minimum and maximum wait in seconds (3–3600). The default is 6–10 seconds.
- **Adjustable map zoom-out steps** — control how many times the extension clicks the map's Zoom out button before scanning (0–20, default 7).
- **Alerts** — an audible tone, a desktop notification, and a highlighted result on the page. Clicking the notification focuses the tab.
- **Stops on a match** — monitoring stops when a qualifying slot is found.
  - With exactly one matching centre, it selects that centre and clicks **Select Centre**.
  - With several matching centres, it highlights them and leaves the chooser open for you to pick.
  - After the chooser closes, it scrolls the appointment-slot calendar into view.
- **Recovery flows** — handles RSA's portal home and 404 pages by navigating back through the normal booking flow. If RSA redirects to the login page, monitoring pauses there without reloading and resumes after you sign in.
- **Persistent settings** — centre choices, dates, reload range, zoom steps and auto-reload state survive page reloads.
- **Compact control panel** — starts collapsed; click **Options** to open the settings. Starting monitoring folds the settings away. The expanded/collapsed preference is remembered.
- **Local-only operation** — no analytics, telemetry, accounts or external servers. See [Privacy and data](#privacy-and-data).

## Requirements

- Desktop Chrome or a Chromium-based browser (developed for Chrome; Brave and Edge should also work).
- A MyRoadSafety account that is logged in and eligible to book a driving test.
- The extension loaded from this repository in developer mode.
- The extension only runs on pages under `myroadsafety.rsa.ie`.

## Installation

1. Clone the repository:

   ```bash
   git clone https://github.com/Izzeddin-Hammad/Driving-Test-Slot-Monitor.git
   ```

2. Open the extensions page:

   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`

3. Enable **Developer mode**.
4. Click **Load unpacked** and select the repository root folder (the folder containing `manifest.json`).
5. Optional: pin the extension to the toolbar.
6. Log in at [myroadsafety.rsa.ie](https://myroadsafety.rsa.ie/) and open the driving-test booking area.
7. The control panel appears in the bottom-right corner of MyRoadSafety pages.

To update after pulling new files, click the reload icon on the extension's card in the extensions page, then refresh the RSA tab.

Firefox is not supported by the current Manifest V3 build.

## Using the extension

1. **Open the settings.** The panel starts compact; click **Options**. (Starting a check folds the settings again.)
2. **Choose the centre scope:**
   - a single centre,
   - **Any centre**, or
   - **Custom centres…**, then click **Edit centres** to pick centres. Selecting **Custom centres…** with nothing selected opens the editor automatically.
3. **Open the Dates calendar.** The button shows the current date mode (**Any date** or a date window) and the number of excluded days.
4. **Use Any date, or choose a date window.** **Any date** is the default and considers every available date from today onward. To restrict the search, switch to **Date window**, then click a start date and an end date. Both endpoints and every day in between are highlighted green. Clicking a new date after selecting a range starts a new range.
5. **Remove days you cannot attend (optional).** Switch to **Excluded days** and click days individually to exclude or re-include them. Excluded days are highlighted red; days in the window remain green. Use **Clear exclusions** to remove them all. Click **Done** to close the schedule.
6. **Set the reload range.** This is the interval between checks. Larger intervals generate fewer requests.
7. **Set Map zoom-out steps** if you need broader map coverage.
8. **Apply** the settings. If only a start date is selected, Apply asks you to choose the end date first.
9. Click **Start**. The status line shows the current stage; a countdown is shown while waiting for the next reload.
10. Click **Stop** to stop monitoring.

### What happens when a slot is found

- The extension stops the monitoring loop.
- Matching results are outlined in green.
- A notification and sound alert are triggered.
- If **one centre** matched, its card is selected and **Select Centre** is clicked.
- If **more than one centre** matched, the chooser stays open and every matching centre is highlighted. Pick the one you want and click **Select Centre**.
- Hidden and disabled result cards are ignored.
- If **Select Centre** is disabled because that centre is already the current RSA centre, the extension closes the chooser and scrolls to the slot list. In a multi-centre result this happens when you press the disabled button while a matching centre is selected.
- After a centre is selected, the appointment-slot calendar is scrolled into view. In the automatic single-centre flow, if the chooser does not respond to the click, the extension retries once and otherwise leaves it open with a prompt to press **Select Centre**.

From there, choose the appointment and complete the RSA booking normally.

### Auto-reload

Auto-reload is on by default. The button in the settings controls it. If it is switched off while monitoring is running, the extension finishes the current check and pauses. Turning it back on resumes the reload countdown when the form has no un-applied changes.

### Page recovery

While monitoring, the extension can recover from the common RSA portal states by clicking the visible My Goals / booking controls. If it reaches a page it cannot work with, it pauses or waits for login/queue and tries again according to the reload settings. If the page is reloaded while monitoring, it resumes automatically.

If RSA redirects the tab to its login page, the status shows **“Paused — RSA login required”**. The extension stops reloading that page and resumes automatically after you sign in. It does not enter credentials or try to bypass the login.

### Tab visibility

RSA's menus, centre cards and map do not settle reliably in a hidden browser tab. While the RSA tab is hidden, the extension suspends its menu/map clicks and reload countdown and shows **“Paused — tab hidden”**. When you return to the tab it resumes, starting again from a fresh page if a check was interrupted. Keep the RSA tab visible while you want it to monitor.

### Date schedule

Click **Dates** to open the date schedule. **Any date** is the default; the schedule remembers the previous date window when you switch modes.

- **Any date** — every available date from today onward is eligible. Only excluded days are skipped. No date range is applied.
- **Date window** — click the first day, then the last day. The selected range is inclusive and coloured green. The next click starts a new range; clicking the same date twice selects a one-day window.
- **Excluded days** — click individual days to toggle them on or off. Excluded days are coloured red. Clicking the middle day of an existing excluded range splits the range into the remaining days; click **Clear exclusions** to remove all exclusions.

Switching away from **Date window** keeps the chosen From/To dates stored, ready for when you switch back. Close the calendar with **Done**, then click **Apply** to save the changes. Closing with an unfinished start date discards that unfinished selection and restores the previous date window.

## Important limitations

- **This is an unofficial tool.** RSA may change its site at any time. The extension relies on the current page structure and button text, so a portal update can break detection.
- **It does not bypass queues or verification.** If RSA shows a queue page, verification challenge or other block, the extension cannot proceed through it. There is no CAPTCHA, queue or anti-bot bypass in this project.
- **No booking submission.** It never selects an appointment time or finalises a booking. A single-centre match selects that centre and moves you to the slot list; you still choose the appointment and complete the booking.
- **The "Any centre" scan is map-dependent.** It can only find centres returned by the map after the configured zoom-out steps. Treat it as a wider search, not a guarantee that every centre in Ireland was checked.
- **The RSA tab must stay visible while monitoring.** The extension pauses while its tab is hidden because the portal's map and menus were unreliable in the background. A minimized or switched-away tab does not monitor.
- **RSA sessions can expire.** If the portal returns to the login page, monitoring pauses until you sign in again. A match cannot be reported while RSA is showing its login page.
- **Excluded dates apply for the whole day.** Dates are compared as calendar days; the extension cannot exclude a particular time on a date.
- **The built-in centre list can become stale.** Use **Custom centres…** to type a centre name that is not listed.
- **One monitored tab at a time.** Starting monitoring in another RSA tab takes over monitoring.
- **Not validated in every browser.** The project targets Chromium Manifest V3; it is not a Firefox extension.
- **Built-in defaults are examples.** They may not fit your dates or nearest test centre; check the settings before starting.
- **No automated test suite is checked in yet.** Validation during development used local browser fixtures, not a live logged-in RSA session.
- **The default reload interval is frequent.** If you see queue or verification behaviour, stop and use a longer interval. Never use the tool in a way that breaches RSA's terms.

## Privacy and data

The extension runs locally in the browser and has no backend server.

- **What it reads:** the MyRoadSafety page content needed to find centre results, availability dates, buttons and dialogs. It does not read or send your account password.
- **What it stores locally:** your discovery settings (centre(s), date mode, date window, excluded date ranges, reload range, zoom steps and auto-reload preference), the ID of the monitored tab and alert tab inside `chrome.storage.local`, plus one expanded/collapsed panel preference in the page's `localStorage`.
- **What leaves the device:** the extension does not make external requests of its own. It navigates/reloads MyRoadSafety pages in your browser and uses Chrome's local storage and notification APIs. It does not include analytics, tracking or advertising.
- **Permissions:** `storage` (save settings and tab state), `notifications` (show a slot alert), and host access to MyRoadSafety to inject the on-page control script. The manifest also requests `tabs`, which is used to check, focus and reopen the monitored tab.

If you add a licence server, analytics or any other network service in future, update this section and the extension's privacy disclosures accordingly.

## How it works

- `content.js` is injected into `myroadsafety.rsa.ie`. It builds the control panel, walks the booking flow, opens the locations/map chooser, zooms the map, scans the visible result cards for a date inside the selected window that is not inside an excluded range, highlights results and alerts you.
- `background.js` is the Manifest V3 service worker. It keeps track of which tab is being monitored, shows desktop notifications, focuses the tab when a notification is clicked, and handles tab cleanup and recovery navigation.
- When a match is reported, the background worker clears the monitored-tab state in the same write as the alert so a reload cannot auto-resume and alert on the same slot again.
- Settings are validated and normalised, with a small migration for earlier reload defaults. A set of small state checks and retry/recovery paths keeps the navigation loop moving through Angular page transitions.
- A short inline Blob Web Worker provides countdown timers that are less affected by page timer throttling; page timers are used as a fallback. UI automation itself is deliberately suspended while the tab is hidden.
- There is no build step or third-party dependency. The source in this repository is exactly what the browser loads.

## Project structure

```text
.
├── manifest.json     # Manifest V3 configuration, permissions and entry points
├── background.js     # Service worker: monitored-tab state, notifications, recovery
├── content.js        # On-page panel, navigation, scanning and alert logic
├── icons/            # Extension icons (16, 32, 48 and 128 px)
└── README.md
```

## Development

- Plain JavaScript; no package manager or build command is required.
- Load the repository root with **Load unpacked** to try changes.
- Syntax check:

  ```bash
  node --check content.js
  node --check background.js
  ```

- After changing code, reload the extension from the extensions page and refresh the MyRoadSafety tab.
- There is currently no checked-in automated test suite, CI configuration or release packaging. Local Playwright/Chrome-for-Testing fixtures were used during development to exercise the search modes, settings persistence, zoom steps, the Any date/date-window/excluded-days schedule, custom centres, the compact panel, the Select Centre handoff, partial-map waiting/recovery, login-page pause/resume and hidden-tab pause/resume.

## Responsible use

This is an independent, personal project. It is provided for learning and personal monitoring. RSA's website terms restrict commercial re-use and the resale or distribution of RSA services, and the availability and booking system is controlled by the RSA. Confirm that your use complies with the applicable terms and do not present this extension as an official RSA product. No guarantee is made about availability, accuracy, account access or uninterrupted operation.

**Author:** Izzeddin Hammad
