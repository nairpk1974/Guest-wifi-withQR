# 18. Guest Wi-Fi Console – desktop app (Windows, macOS, Linux)

A desktop app for super admins and reception. It opens the admin console in its own window, stays in the **system tray**, and shows a **Windows notification with sound** when a guest taps "Request access" on the Wi-Fi sign-in page.

Source: `desktop/` (Electron 33).

## Downloads (version 1.2.0)

| System | File | Install? |
|---|---|---|
| Windows 10/11 – installed | `GuestWiFiConsole-1.2.0-win-x64-setup.zip` → Install.cmd | Per user, no admin. Start-menu shortcut, normal Windows notifications |
| Windows 10/11 – **portable** | `GuestWiFiConsole-1.2.0-win-x64-portable.zip` | **None.** Extract anywhere (USB too) and run the .exe. Data lives in `data\` next to the exe; alerts are tray notifications |
| macOS 11+ Apple chip (M1–M4) | `GuestWiFiConsole-1.2.0-mac-arm64.zip` | Portable `.app`. Needs a one-time `xattr` + `codesign` in Terminal (see README-macOS.txt) because it isn't Apple-signed |
| macOS 11+ Intel | `GuestWiFiConsole-1.2.0-mac-x64.zip` | Same as above |
| Linux x86-64 | `GuestWiFiConsole-1.2.0-linux-x86_64.AppImage` | Portable single file: `chmod +x`, then run (see README-Linux.txt) |

All versions behave the same: console window, tray or menu-bar icon with the waiting count, alerts for new Wi-Fi requests, and trust-on-first-use for the server certificate.

## What it does

- **Console window:** the normal admin console (`https://wifi-admin.irfmw.com:8444`), with no browser tabs or address bar. Links to other sites open in the default browser.
- **Tray icon:**
  - Closing the window keeps the app running in the tray.
  - The tray icon gets a red dot and the taskbar button flashes while someone is waiting.
  - Right-click menu: Open console · Wi-Fi requests (N waiting) · status · Start with Windows · Server address… · Quit.
- **Alerts:**
  - Every 10 s the app checks `/api/requests` with the signed-in user's session.
  - A new request triggers a notification, e.g. "Wi-Fi request: Anita Rao / +91… · HYD · Android 14 · SM-S911B". Clicking it opens **Wi-Fi requests**.
  - If someone is still waiting after 2 minutes, a reminder appears every 2 minutes.
  - Reception users only get alerts for their own office (same rule as the console). If nobody is signed in, the tray says "Sign in to receive Wi-Fi request alerts".
- **Start with Windows:** on by default after Install.cmd. The app starts hidden in the tray. Toggle it in the tray menu.
- **Certificate:**
  - While the server uses its self-signed certificate, the first start asks once: "Trust this server?", showing the fingerprint. The app then pins that exact certificate.
  - A different certificate later produces a warning, and the app doesn't connect unless you accept it.
  - Once a public certificate is installed, it is accepted normally.

The console session follows the server rules: 30 min idle / 10 h absolute. **The alert polling counts as activity**, so a PC left signed in stays signed in until the 10-hour limit. Lock the PC when you leave the desk.

## Install (each Windows user; no admin rights needed)

1. Copy `GuestWiFiConsole-1.0.0-win-x64.zip` to the PC. Right-click it → Properties → tick **Unblock** if shown → OK.
2. Extract it (right-click → Extract All).
3. Double-click **Install.cmd**. This:
   - copies the app to `%LOCALAPPDATA%\Programs\Guest Wi-Fi Console`;
   - creates Start-menu and desktop shortcuts (the Start-menu shortcut carries the app ID Windows needs for notifications);
   - turns on Start with Windows;
   - starts the app.
4. The app isn't code-signed, so SmartScreen may say "Windows protected your PC". Click **More info → Run anyway**.
5. On first start, click **Trust** for the server certificate, then sign in with your user name, password and authenticator code.

Uninstall: run **Uninstall.cmd**. Settings stay in `%APPDATA%\Guest Wi-Fi Console` until that folder is deleted.

## Reception PCs in Hyderabad

The admin console only accepts the networks listed in `deploy/nginx/admin-allow.conf` on Docker-vm. If a Hyderabad reception PC gets "403 Forbidden", add the Hyderabad LAN there (`allow 192.168.2.0/24;`) and run `docker compose restart nginx`. Reception accounts are tied to their office, so a Hyderabad user only sees and approves Hyderabad requests.

## Build (Linux)

```
cd desktop
npm install
npx electron-builder --win dir --x64          # then zip win-unpacked twice: setup (with Install.cmd) and portable (+ portable.flag)
npx electron-builder --linux AppImage --x64
npx electron-builder --mac zip --x64 --arm64  # unsigned (code signing needs macOS / an Apple certificate)
```

Portable mode is switched on by a file named `portable.flag` next to the .exe.

`build/after-pack.js` sets the .exe icon and version info with a pure-JS resource editor, so no Wine is needed. An NSIS `.exe` installer would need Wine (or a build on Windows); the zip + `Install.cmd` is used instead.

## 1.2.0 changes

- **Stay signed in.** Tick **Remember this PC for 30 days** on the sign-in page. The app (and the browser) then signs you in automatically: no password or authenticator code for up to 30 days, as long as the PC is used at least once a week. Request alerts keep working after the 30-minute idle timeout. See doc 19.
- **Trust prompt:** it now always appears in front of the window. If it is cancelled, the page explains this and offers **Try again** (the app restarts and asks again), **Forget saved certificate**, **Server address…** and **Quit app**.
- **Quit:** Ctrl+Q (Cmd+Q on Mac), tray menu → Quit, or the button on the error page. Closing the window still only hides it to the tray. Tray menu → **Reconnect** reloads.
- **Force-close on Windows:** `taskkill /F /IM "Guest Wi-Fi Console.exe" /T`
