Guest Wi-Fi Console - desktop app for the guest Wi-Fi admin console
===================================================================

INSTALL (each Windows user, no admin rights needed)
  1. Right-click the downloaded zip > Properties > tick "Unblock" (if shown) > OK.
  2. Extract the zip.
  3. Double-click Install.cmd.
     The app is copied to %LOCALAPPDATA%\Programs\Guest Wi-Fi Console, a Start-menu
     and desktop shortcut are created, and "Start with Windows" is switched on.
  Windows SmartScreen may say "Windows protected your PC" because the app is not
  code-signed: click "More info" > "Run anyway".

FIRST START
  - The server uses a private certificate: check the fingerprint with IT, then click Trust.
  - Sign in with your console user name, password and authenticator code.

USE
  - Closing the window keeps the app running in the system tray (near the clock).
  - When a guest taps "Request access" on the Wi-Fi sign-in page, a Windows
    notification with a sound pops up. Click it to approve or decline.
    The tray icon gets a red dot and the taskbar button flashes while someone is waiting.
  - Tray menu (right-click): Open console, Wi-Fi requests, Start with Windows,
    Server address..., Quit.
  - Keys: F5 reload, Ctrl + / Ctrl - zoom, Ctrl 0 reset zoom.

UNINSTALL
  Double-click Uninstall.cmd (in this folder or in %LOCALAPPDATA%\Programs\Guest Wi-Fi Console).
