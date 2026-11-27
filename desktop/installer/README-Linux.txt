Guest Wi-Fi Console - Linux (AppImage, portable)
================================================

  chmod +x GuestWiFiConsole-*-linux-x86_64.AppImage
  ./GuestWiFiConsole-*-linux-x86_64.AppImage

- Needs a 64-bit desktop Linux (Ubuntu 22.04+, Debian 12+, Fedora, ...). If it says
  "libfuse.so.2 not found", install FUSE 2 (Ubuntu 24.04: sudo apt install libfuse2t64;
  older Ubuntu/Debian: sudo apt install libfuse2), or run it with --appimage-extract-and-run.
- Tray icon: GNOME needs the "AppIndicator and KStatusNotifierItem Support" extension
  (preinstalled on Ubuntu). KDE, Cinnamon, XFCE work out of the box.
- Settings are stored in ~/.config/Guest Wi-Fi Console. Remove the app by deleting the
  AppImage (and that folder).
