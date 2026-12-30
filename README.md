# OBS Pomodoro: Pomodoro with an OBS overlay

A local Pomodoro timer with two views:

- **`/control`**: the control panel. Start, pause, reset, skip, adjust time, switch modes, manage tasks, review sessions, see stats and change settings.
- **`/overlay`**: a transparent page for an OBS Browser Source. It updates live from the control panel.
- **`/focus`**: a full-screen timer for a phone, tablet or second PC. Tap the screen to show the controls.

Everything runs on your own computer. No accounts, no cloud, no internet needed after install.

## Run it

You need [Node.js](https://nodejs.org) 18 or newer.

```bash
cd pomodoro-obs
npm install
npm start
```

Then open **http://localhost:4545/control** in any browser.

On Windows you can double-click `start-windows.bat`; on macOS, `start-mac.command` (the first time, right-click → Open). Both run `npm install` if needed and then start the server.

Keep the terminal window open while you work. Press `Ctrl+C` to stop the server.

## Run it with Docker (alternative)

If you have [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker Engine with Compose), you don't need Node.js installed. From the `pomodoro-obs` folder:

```bash
docker compose up -d --build
```

Then open **http://localhost:4545/control**. The OBS URL is the same: **http://localhost:4545/overlay**.

The container restarts on its own after a reboot (as long as Docker is running), so there's no terminal window to keep open.

**Set your time zone.** Containers run on UTC by default, so "today", your streak and the weekly stats would roll over at UTC midnight. Copy `.env.example` to `.env` next to `docker-compose.yml` and set your zone, for example `TZ=Europe/London` (names are in the [tz database list](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones), such as `America/New_York` or `Asia/Kolkata`). Compose reads `.env` automatically. Then run `docker compose up -d --build` again.

**Linux only:** the container writes to the `data` folder as user ID 1000. If `id -u` shows a different number, set `PUID` and `PGID` in `.env` to the output of `id -u` and `id -g`. Docker Desktop on macOS and Windows doesn't need this.

| Task | Command |
|---|---|
| Start / rebuild after changes | `docker compose up -d --build` |
| Stop | `docker compose down` |
| View logs | `docker compose logs -f` |

**Your data** is saved to `data/state.json` inside the project folder. That's the same file `npm start` uses, so you can switch between Docker and running it directly without losing anything. To back it up, copy that file; to restore, stop the container, put the file back and start it again. `docker compose down` (with or without `-v`) never touches it.

**Moving from an older version that used a Docker volume:** before switching, while the old container is still running, copy your data out with `docker compose cp pomodoro:/data/state.json ./data/state.json`. Then extract the new version over the old folder and run `docker compose up -d --build`. Once you've checked your history is there, `docker volume rm pomodoro-obs_pomodoro-data` removes the old volume.

The port is published on all network addresses, so phones, tablets and other PCs on your network can open `/focus` and `/control` (see [Use it on a phone, tablet or another PC](#use-it-on-a-phone-tablet-or-another-pc)). There's no login, so anyone on your network can control the timer. To allow only this computer, change the `ports` line in `docker-compose.yml` to `"127.0.0.1:4545:4545"`. To use a different port, change the first number, e.g. `"0.0.0.0:5050:4545"`, and update your URLs to match.

Without Compose, the same thing with plain Docker (run from the project folder):

```bash
docker build -t pomodoro-obs .
docker run -d --name pomodoro-obs --restart unless-stopped \
  -p 4545:4545 -e TZ=Europe/London \
  --user "$(id -u):$(id -g)" -v "$(pwd)/data:/data" pomodoro-obs
```

On Windows PowerShell, use `-v "${PWD}/data:/data"` and leave out the `--user` option.

## Use it on a phone, tablet or another PC

Open **`http://<this computer's IP>:4545/focus`** on any device on the same network, for example `http://192.168.1.20:4545/focus`. The control panel's **Overlay & OBS** tab shows this address (when the app runs directly with `npm start`, the terminal prints it too). With Docker, find the IP by running `ipconfig` on the computer running Docker and use its IPv4 address.

- The big timer stays in sync with the control panel and OBS overlay. Start it on your phone and the overlay starts too.
- **Tap anywhere** to show the controls: start/pause, reset, skip, ±1 / +5 minutes, switch mode, sound, full screen and a link to the control panel. They hide again after 4 seconds. On a PC, moving the mouse shows them, and the keyboard shortcuts work (plus `F` for full screen).
- When a Pomodoro finishes, a **Save / Discard** bar stays on screen until you choose.
- **Full screen:** tap the full-screen button. On iPhone (and for a cleaner look on Android), use **Add to Home Screen** from the browser's share menu and open it from the home-screen icon; it then opens full screen with no browser bar.
- **Theme:** the half-circle button (or `T` on a keyboard) switches between colour and a minimal black-and-white look. Each device remembers its choice; `/focus?theme=mono` or `/focus?theme=color` sets it from a link or home-screen shortcut.
- **Sound** is set per device with the speaker button. Browsers only allow sound after you've tapped the page once.
- **Keeping the screen on:** browsers only allow a page to keep the screen awake over HTTPS or on `localhost`, so over your home network your phone may dim and lock. Set auto-lock / screen timeout to Never (or a long time) while you focus, or keep the device on a charger with the "stay awake while charging" option.
- **Can't connect?** Check both devices are on the same network, and allow port 4545 through Windows Defender Firewall on the computer running the app (Windows Security → Firewall & network protection → Advanced settings → Inbound Rules → New Rule → Port → TCP 4545).

## Add the overlay to OBS

1. In OBS, select your scene, click **+** under **Sources**, and choose **Browser**.
2. URL: **`http://localhost:4545/overlay`**
3. Width **1920**, Height **1080** (or your canvas size).
4. Leave the default Custom CSS. It already makes the page background transparent.
5. Optional: tick **Control audio via OBS** if you turn on the overlay chime (Settings → Sound).
6. Leave **Shutdown source when not visible** off. It isn't harmful, since the timer lives on the server and a reload picks up exactly where it was, but leaving it on avoids a blank flash when you switch scenes.

Use the **Overlay & OBS** tab in the control panel to pick a layout (compact card, horizontal bar, vertical sidebar), position, scale, theme and which widgets show. A live preview shows the 1920×1080 canvas.

### Different looks for different sources

URL parameters override the overlay settings for one Browser Source only, so you can have a bar in one scene and a sidebar in another:

```
http://localhost:4545/overlay?layout=bar&pos=top-center&scale=0.9
http://localhost:4545/overlay?widgets=countdown,progress,dailyBadge&theme=transparent
```

| Parameter | Values |
|---|---|
| `layout` | `card`, `bar`, `sidebar` |
| `pos` | `top-left`, `top-center`, `top-right`, `middle-left`, `center`, `middle-right`, `bottom-left`, `bottom-center`, `bottom-right` |
| `theme` | `dark`, `light`, `transparent` |
| `density` | `expanded`, `compact` |
| `scale` | e.g. `0.8`, `1.5` |
| `margin` | edge margin in px |
| `accent` | hex colour without `#`, e.g. `ff7a45` |
| `widgets` | comma list of `countdown`, `progress`, `activeTask`, `taskList`, `completedLog`, `dailyBadge` |

## Keyboard shortcuts (control panel and focus view)

| Key | Action |
|---|---|
| `Space` | Start / pause / resume |
| `R` | Reset the current session |
| `S` or `N` | Skip (or "Next" when a session has finished) |
| `1`–`9` | Switch to the first nine modes |
| `↑` / `↓` | +1 / −1 minute |
| `Shift` + `↑` / `↓` | +5 / −5 minutes |
| `F` | Full screen (focus view only) |
| `T` | Colour / black-and-white theme (focus view only) |

## How it behaves

**No drift.** The server stores the session as timestamps (`endTimestamp` while counting down, `overtimeStartedAt` in overtime). Every page computes the display from those and the server's clock, so a throttled background tab, a sleeping laptop or an OBS reload can't make the timer drift. If the server is restarted mid-session it carries on from the saved timestamps.

**Overtime.** With *Overtime / grace period* on (Settings → Flow), a finished session counts up past zero (`+02:15`) in a distinct amber style instead of stopping. Press **Next** to move on.

**Save or discard.** When a focus session finishes, a prompt appears in the control panel's bottom-right corner with an optional note. It doesn't block anything: the timer keeps going and you can decide later.
- **Save** counts the session: completed Pomodoros, focus time (planned time plus any overtime), the daily goal, the streak, and the active task's actual Pomodoros.
- **Discard** counts none of those. If *Log discarded sessions* is on, it is recorded separately as "discarded".
- Choose *Save automatically* in Settings → Session review to skip the prompt.
- While a review is pending, the overlay can show a **Pending review** badge, or **hold** the completion animation until you press Save (on Discard, viewers never see a celebration), or show nothing.

**Honest totals.** Skipping a focus session that had started counts as *skipped*. Resetting it or switching modes after a minute or more of focus counts as *abandoned*. Neither touches your completed count.

**Auto-advance.** With *Auto-advance* on, the timer moves straight to the next mode when time runs out: a short break after focus, a long break every N focus sessions, then back to the focus mode you were using. *Auto-start breaks* and *Auto-start focus* decide whether the next mode starts on its own.

**Tasks.** Click a task to make it the active one; sessions are credited to the task that was active when they started. Double-click (or ✎) to edit, drag to reorder, and tick to complete. *Use tasks* turns task tracking off entirely; *On overlay* hides tasks from the overlay without affecting the control panel.

**Modes.** Add as many modes as you like (up to 20), as long as there's at least one focus mode and one break mode. Rename them, recolour them, set each one's length and type (focus or break), and change their order in Settings → Modes. The order decides which number key picks each one. To allow more than 20, change `MAX_MODES` at the top of `server.js`.

## Data

Everything lives in the `data` folder next to `server.js`. Docker uses the same folder.

| File | What's in it |
|---|---|
| `settings.json` | Your modes, cycle, flow, review, sound, daily goal and overlay settings. Plain, readable JSON. |
| `state.json` | The running timer, tasks, pending reviews and session history. |

Back up both files to keep everything. Copy just `settings.json` to move your setup to another computer without your history.

You can edit `settings.json` by hand while the app is running: save the file and the control panel and overlay update within a couple of seconds. If the file has a mistake (broken JSON, or no break mode, say), the change isn't applied and the terminal or `docker compose logs` says why. If it's unreadable when the app starts, the app sets it aside as `settings.corrupt-<time>.json` and uses the last good settings, which are also kept in `state.json`.

You can also export everything as JSON or your history as CSV from the Stats tab.

## Options

Set these as environment variables before `npm start`:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4545` | Port to listen on |
| `HOST` | `0.0.0.0` | Listens on all addresses so other devices on your network can connect. There's no login, so anyone on your network can control the timer. Set to `127.0.0.1` to allow this computer only. |
| `DATA_DIR` | `./data` | Where `state.json` is stored |

Example: `PORT=5050 npm start` (macOS/Linux) or `set PORT=5050 && npm start` (Windows cmd).

## Troubleshooting

- **"Port 4545 is already in use"**: another copy is already running, or something else uses the port. Close it or start with a different `PORT`, then update the OBS URL.
- **Overlay is blank in OBS**: check that the server terminal is still open, then right-click the source → *Refresh cache of current page*.
- **No chime in the control panel**: browsers block sound until you click somewhere on the page once. Use Settings → Sound → *Test chime*.
- **No chime in OBS**: turn on *Chime in the OBS overlay* and tick *Control audio via OBS* on the source, then check the source isn't muted in the Audio Mixer.
