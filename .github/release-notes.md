![OBS Pomodoro: control panel, focus view and OBS overlay](https://raw.githubusercontent.com/w3rew0lf/obs-pomodoro/main/docs/screenshots/control-panel.png)

## Download

Pick the file for your computer. There's nothing to install: download it, open it, and the control panel opens in your browser.

| Your computer | File |
|---|---|
| Windows | `OBS-Pomodoro-windows-x64.exe` |
| Mac with Apple silicon (M1, M2, M3, M4…) | `OBS-Pomodoro-macos-arm64.zip` |
| Linux | `OBS-Pomodoro-linux-x64.tar.gz` |

Not sure which Mac you have? Apple menu → **About This Mac**: "Chip: Apple M…" means Apple silicon. Macs with an Intel processor aren't supported by the download; run OBS Pomodoro with Docker or from the source code instead (see the README).

**Windows:** double-click the `.exe`. The first time, Windows may say *"Windows protected your PC"*. Click **More info → Run anyway**. If Windows Firewall asks, allow access on **private networks** so your phone can reach the timer.

**Mac:** double-click the `.zip`, then drag **OBS Pomodoro** into your Applications folder (optional) and open it. The first time, macOS says it can't check the app. Open **System Settings → Privacy & Security**, scroll down, click **Open Anyway** next to OBS Pomodoro, then open it again.

**Linux:** extract the archive and run `./obs-pomodoro`.

OBS Pomodoro runs quietly in the background with no window. **To stop it, click the power button at the top right of the control panel.** To get back to the control panel, just open the app again. Your settings and history are kept in your user folder, so you can replace the program with a newer version without losing anything.

In OBS, add a **Browser** source with the URL `http://localhost:4545/overlay` (1920 × 1080).

The warnings appear because the app isn't signed with a paid developer certificate. `SHA256SUMS.txt` lists checksums if you want to check your download.
