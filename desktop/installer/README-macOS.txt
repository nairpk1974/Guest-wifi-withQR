Guest Wi-Fi Console - macOS
===========================

Pick the zip for your Mac:  Apple menu > About This Mac
  Chip "Apple M1/M2/M3/M4..."  -> GuestWiFiConsole-...-mac-arm64.zip
  Processor "Intel..."         -> GuestWiFiConsole-...-mac-x64.zip

INSTALL (portable: it is a single .app)
  1. Double-click the zip. Drag "Guest Wi-Fi Console.app" into Applications
     (or keep it anywhere, e.g. Desktop).
  2. The app is not signed by Apple, so macOS blocks it the first time. Open Terminal and run
     these two lines once (adjust the path if you did not use Applications):

       xattr -cr "/Applications/Guest Wi-Fi Console.app"
       codesign --force --deep --sign - "/Applications/Guest Wi-Fi Console.app"

     (The second line applies a local "ad-hoc" signature; it is required on Apple-chip Macs,
      otherwise macOS says the app "is damaged".)
  3. Open the app. If macOS still refuses: System Settings > Privacy & Security >
     "Guest Wi-Fi Console was blocked" > Open Anyway.
  4. First start: check the certificate fingerprint with IT, click Trust, sign in.
     Allow notifications when macOS asks.

USE
  - The window can be closed; the app keeps running in the menu bar (wireless icon,
    shows the number of waiting guests). Quit with Cmd+Q or the menu-bar icon > Quit.
  - Menu-bar menu: Open console, Wi-Fi requests, Open at login, Server address..., Quit.
