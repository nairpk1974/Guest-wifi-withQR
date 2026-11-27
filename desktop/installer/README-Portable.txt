Guest Wi-Fi Console - PORTABLE (Windows)
========================================

No installation. Run it from any folder or a USB stick.

START
  1. Right-click the zip > Properties > tick "Unblock" (if shown) > OK, then extract it.
  2. Open the folder and double-click "Guest Wi-Fi Console.exe".
     SmartScreen may say "Windows protected your PC" (the app is not code-signed):
     click "More info" > "Run anyway".
  3. First start: check the certificate fingerprint with IT, click Trust, then sign in.

WHAT IS DIFFERENT FROM THE INSTALLED VERSION
  - Settings, the trusted certificate and your sign-in session are stored in the "data"
    folder next to the .exe (the file "portable.flag" switches this on). Nothing is
    written to the Start menu or the desktop.
  - Alerts appear as tray notifications (the installed version uses normal Windows
    notifications).
  - "Start with Windows" is off by default; you can switch it on in the tray menu, but
    it only works while the folder stays at the same path.

SECURITY
  The "data" folder holds your signed-in session. On a shared or removable drive,
  sign out (console > Sign out) before you leave, or delete the "data" folder.

REMOVE
  Quit from the tray icon (right-click > Quit) and delete the folder.
