// Guest Wi-Fi Console: desktop wrapper for the admin console with tray icon and desktop notifications
// when a guest asks for Wi-Fi on the sign-in page ("Wi-Fi requests"). Runs on Windows, macOS and Linux.
//
// Portable mode (Windows): if a file "portable.flag" sits next to the .exe, all settings and the sign-in
// session are kept in a "data" folder next to the .exe, no shortcuts are created, and alerts use tray
// balloons (Windows toasts need an installed Start-menu shortcut).
//
// Security notes
// - The console runs as a normal web page: no Node.js access, context isolation and sandbox on.
// - Only the configured server is opened inside the app; any other link opens in the default browser.
// - Sign-in: "Remember this PC" on the login page keeps the app signed in (server-side, 30 days).
// - Certificates: a valid (public) certificate is accepted normally. While the server still uses its
//   self-signed certificate, the app asks once and then pins that exact certificate (trust on first use).
//   A different certificate later is refused, unless it is publicly valid.
const { app, BrowserWindow, Tray, Menu, Notification, nativeImage, session, shell, dialog, ipcMain, net } = require('electron')
const path = require('path')
const fs = require('fs')

const APP_ID = 'com.irfmw.guestwifi.console'
const DEFAULT_URL = 'https://wifi-admin.irfmw.com:8444'
const POLL_MS = 10000
const REMIND_MS = 120000
const PARTITION = 'persist:bgw'

let win = null
let tray = null
let settingsWin = null
let quitting = false
let pollTimer = null
let seen = new Set()
let lastCount = 0
let lastRemind = 0
let state = 'starting' // starting | ok | signed-out | offline
let pendingTrust = null
let certRejected = false // last load failed because the server certificate was not trusted
let declinedFp = null     // fingerprint the user said no to: don't ask again until "Try again"

const startHidden = process.argv.includes('--hidden')
const IS_WIN = process.platform === 'win32'
const IS_MAC = process.platform === 'darwin'
const exeDir = path.dirname(process.execPath)
const PORTABLE = IS_WIN && (fs.existsSync(path.join(exeDir, 'portable.flag')) || !!process.env.PORTABLE_EXECUTABLE_DIR)
if (PORTABLE) app.setPath('userData', path.join(process.env.PORTABLE_EXECUTABLE_DIR || exeDir, 'data'))
const asset = (f) => path.join(__dirname, 'assets', f)

// ---------- config ----------
const cfgPath = () => path.join(app.getPath('userData'), 'config.json')
function loadCfg() {
  try { return { url: DEFAULT_URL, pins: {}, trayHintShown: false, ...JSON.parse(fs.readFileSync(cfgPath(), 'utf8')) } } catch { return { url: DEFAULT_URL, pins: {}, trayHintShown: false } }
}
function saveCfg() { fs.mkdirSync(path.dirname(cfgPath()), { recursive: true }); fs.writeFileSync(cfgPath(), JSON.stringify(cfg, null, 2)) }
let cfg = null
const base = () => cfg.url.replace(/\/+$/, '')
const baseHost = () => { try { return new URL(cfg.url).hostname } catch { return '' } }
const sameOrigin = (u) => { try { return new URL(u).origin === new URL(cfg.url).origin } catch { return false } }

// The trust question must never hide behind the main window: show the window and parent the dialog to it.
function frontWindow() {
  if (!win) return undefined
  if (!win.isVisible()) win.show()
  if (win.isMinimized()) win.restore()
  win.focus()
  return win
}

// ---------- certificates (trust on first use for the configured host only) ----------
function setupCertificates(ses) {
  ses.setCertificateVerifyProc((req, callback) => {
    if (req.verificationResult === 'net::OK') { certRejected = false; return callback(-3) } // publicly valid: normal checks
    if (req.hostname !== baseHost()) return callback(-2)
    const fp = req.certificate.fingerprint
    const pinned = cfg.pins[req.hostname]
    if (pinned && pinned === fp) { certRejected = false; return callback(0) }
    if (declinedFp === fp && !pendingTrust) { certRejected = true; return callback(-2) }
    if (pinned && pinned !== fp) {
      if (!pendingTrust) {
        pendingTrust = dialog.showMessageBox(frontWindow(), {
          type: 'warning', title: 'Certificate changed',
          message: `The server certificate for ${req.hostname} has changed.`,
          detail: `This can be expected after a certificate renewal, or it can mean someone is intercepting the connection.\n\nNew fingerprint:\n${fp}\n\nTrust the new certificate only if IT has just changed it.`,
          buttons: ['Do not connect', 'Trust new certificate'], defaultId: 0, cancelId: 0, noLink: true
        }).then(r => { if (r.response === 1) { cfg.pins[req.hostname] = fp; saveCfg(); declinedFp = null } else { declinedFp = fp } }).finally(() => { pendingTrust = null })
      }
      pendingTrust.then(() => { const okPin = cfg.pins[req.hostname] === fp; certRejected = !okPin; callback(okPin ? 0 : -2) })
      return
    }
    if (!pendingTrust) {
      pendingTrust = dialog.showMessageBox(frontWindow(), {
        type: 'question', title: 'Trust this server?',
        message: `${req.hostname} uses a private (self-signed) certificate.`,
        detail: `Check with IT that this is the Guest Wi-Fi server, then click Trust. The app remembers this exact certificate and warns you if it ever changes.\n\nFingerprint:\n${fp}`,
        buttons: ['Cancel', 'Trust'], defaultId: 1, cancelId: 0, noLink: true
      }).then(r => { if (r.response === 1) { cfg.pins[req.hostname] = fp; saveCfg(); declinedFp = null } else { declinedFp = fp } }).finally(() => { pendingTrust = null })
    }
    pendingTrust.then(() => { const okPin = cfg.pins[req.hostname] === fp; certRejected = !okPin; callback(okPin ? 0 : -2) })
  })
}

// ---------- controller windows (Omada, FortiGate) ----------
// Opened from the console's "Open Omada" / "Open FortiGate" buttons or the tray menu. They run in their own
// session (separate cookies) and their self-signed certificates are trusted per host after asking once.
const TOOL_PARTITION = 'persist:tools'
const toolWins = new Map()
let toolTrust = null
let toolLinks = [] // [{label, url}] from /api/meta

function setupToolCertificates() {
  session.fromPartition(TOOL_PARTITION).setCertificateVerifyProc((req, callback) => {
    if (req.verificationResult === 'net::OK') return callback(-3)
    const fp = req.certificate.fingerprint
    cfg.toolPins = cfg.toolPins || {}
    if (cfg.toolPins[req.hostname] === fp) return callback(0)
    if (!toolTrust) {
      const changed = !!cfg.toolPins[req.hostname]
      toolTrust = dialog.showMessageBox(BrowserWindow.getFocusedWindow() || frontWindow(), {
        type: changed ? 'warning' : 'question', title: changed ? 'Certificate changed' : 'Trust this device?',
        message: `${req.hostname} uses a ${changed ? 'DIFFERENT' : 'private (self-signed)'} certificate.`,
        detail: `This is normal for a firewall or Wi-Fi controller on your network. Trust it only if this is your device.\n\nFingerprint:\n${fp}`,
        buttons: ['Cancel', 'Trust'], defaultId: 1, cancelId: 0, noLink: true
      }).then(r => { if (r.response === 1) { cfg.toolPins[req.hostname] = fp; saveCfg() } }).finally(() => { toolTrust = null })
    }
    toolTrust.then(() => callback(cfg.toolPins[req.hostname] === fp ? 0 : -2))
  })
}

function openTool(url) {
  let key
  try { key = new URL(url).origin } catch { return }
  const existing = toolWins.get(key)
  if (existing && !existing.isDestroyed()) { existing.show(); existing.focus(); return }
  const w = new BrowserWindow({
    width: 1300, height: 880, icon: asset('icon.png'), title: key, backgroundColor: '#ffffff',
    webPreferences: { partition: TOOL_PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false }
  })
  if (!IS_MAC) w.setMenuBarVisibility(false)
  w.webContents.setWindowOpenHandler(({ url: u }) => {
    if (/^https?:\/\//.test(u)) { if (u.startsWith(key)) w.loadURL(u); else openTool(u) }
    return { action: 'deny' }
  })
  w.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && (input.key === 'F5' || ((input.control || input.meta) && input.key.toLowerCase() === 'r'))) { e.preventDefault(); w.webContents.reload() }
  })
  w.webContents.on('did-fail-load', (_e, code, desc, u, isMain) => {
    if (!isMain || code === -3) return
    dialog.showMessageBox(w, { type: 'warning', title: 'Cannot open', message: `Cannot open ${key}`,
      detail: `${desc}\n\nThis page is only reachable from the office network or VPN. If you cancelled the certificate question, close this window and open it again.` })
  })
  w.on('closed', () => toolWins.delete(key))
  toolWins.set(key, w)
  w.loadURL(url)
}

async function loadToolLinks() {
  const r = await fetchJson('/api/meta')
  if (r.status !== 200 || !r.data) return
  const links = []
  for (const l of r.data.locations || []) {
    if (l.omada_web_url) links.push({ label: `Omada – ${l.name}`, url: l.omada_web_url })
    if (l.firewall_web_url) links.push({ label: `FortiGate – ${l.name}`, url: l.firewall_web_url })
  }
  const seenUrl = new Set()
  toolLinks = links.filter(x => !seenUrl.has(x.url) && seenUrl.add(x.url))
  updateTray()
}

// ---------- main window ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 900, minHeight: 600, show: false,
    title: 'Guest Wi-Fi Console', icon: asset('icon.png'), backgroundColor: '#f3f5f8',
    webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false,
      preload: path.join(__dirname, 'preload-offline.js') }
  })
  if (!IS_MAC) win.setMenuBarVisibility(false)
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (sameOrigin(url)) { win.loadURL(url); return { action: 'deny' } }
    if (/^https:\/\//.test(url)) openTool(url) // Omada / FortiGate buttons open inside the app
    else if (/^http:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (!sameOrigin(url)) { e.preventDefault(); if (/^https?:\/\//.test(url)) shell.openExternal(url) }
  })
  win.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
    if (!isMain || code === -3) return
    showOffline(desc)
  })
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F5' || ((input.control || input.meta) && input.key.toLowerCase() === 'r')) { e.preventDefault(); retryConnect() }
    if ((input.control || input.meta) && input.key.toLowerCase() === 'q') { e.preventDefault(); quitApp() }
    if ((input.control || input.meta) && (input.key === '+' || input.key === '=')) { e.preventDefault(); win.webContents.setZoomLevel(win.webContents.getZoomLevel() + 0.5) }
    if ((input.control || input.meta) && input.key === '-') { e.preventDefault(); win.webContents.setZoomLevel(win.webContents.getZoomLevel() - 0.5) }
    if ((input.control || input.meta) && input.key === '0') { e.preventDefault(); win.webContents.setZoomLevel(0) }
  })
  win.on('focus', () => { win.flashFrame(false) })
  win.on('close', (e) => {
    if (quitting) return
    e.preventDefault()
    win.hide()
    if (!cfg.trayHintShown) {
      notify('Guest Wi-Fi Console is still running', IS_MAC
        ? 'It stays in the menu bar and alerts you about Wi-Fi requests. Use the menu-bar icon to quit.'
        : 'It stays in the system tray and alerts you about Wi-Fi requests. Right-click the tray icon to quit.', null, true)
      cfg.trayHintShown = true; saveCfg()
    }
  })
  win.loadURL(cfg.url)
  if (!startHidden) win.once('ready-to-show', () => win.show())
}

function isOffline() { const u = win ? win.webContents.getURL() : ''; return u.startsWith('file:') || u.startsWith('data:') }

function showOffline(desc) {
  const cert = certRejected || /CERT|SSL/i.test(desc || '')
  if (certRejected) desc = 'The server certificate was not trusted on this PC.'
  win.loadFile(path.join(__dirname, 'offline.html'), { query: { url: cfg.url, desc: desc || '', cert: cert ? '1' : '' } })
}

// Retry. Chromium caches a refused certificate for the rest of the run, so after a certificate refusal the
// app restarts itself; the "Trust this server?" question then appears again.
function restartApp() { quitting = true; app.relaunch(); app.exit(0) }
function retryConnect() {
  if (certRejected) return restartApp()
  const cur = win.webContents.getURL()
  win.loadURL(isOffline() || !cur ? cfg.url : cur)
}

function quitApp() { quitting = true; app.quit() }

ipcMain.handle('offline:retry', () => { retryConnect(); return true })
ipcMain.handle('offline:forget-cert', () => { delete cfg.pins[baseHost()]; saveCfg(); restartApp(); return true })
ipcMain.handle('offline:settings', () => { openSettings(); return true })
ipcMain.handle('offline:quit', () => { quitApp(); return true })

function showWin(pathname) {
  if (!win) createWindow()
  if (pathname) win.loadURL(base() + pathname)
  else if (isOffline()) retryConnect()
  win.show(); if (win.isMinimized()) win.restore(); win.focus()
}

// ---------- tray + badge ----------
function updateTray() {
  if (!tray) return
  const n = lastCount
  const status = state === 'signed-out' ? 'Sign in to receive Wi-Fi request alerts'
    : state === 'offline' ? 'Server not reachable'
      : n > 0 ? `${n} guest${n === 1 ? '' : 's'} waiting for Wi-Fi` : 'No one waiting'
  tray.setToolTip(`Guest Wi-Fi Console\n${status}`)
  tray.setImage(trayImage(n > 0))
  if (win && IS_WIN) win.setOverlayIcon(n > 0 ? nativeImage.createFromPath(asset('overlay.png')) : null, n > 0 ? `${n} waiting` : '')
  if (IS_MAC && app.dock) app.dock.setBadge(n > 0 ? String(n) : '')
  if (process.platform === 'linux') app.setBadgeCount(n)
  if (IS_MAC) tray.setTitle(n > 0 ? ` ${n}` : '')
  const login = app.getLoginItemSettings()
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open console', click: () => showWin() },
    { label: n > 0 ? `Wi-Fi requests (${n} waiting)` : 'Wi-Fi requests', click: () => showWin('/requests') },
    { label: status, enabled: false },
    { type: 'separator' },
    ...(process.platform === 'linux' ? [] : [{ label: IS_MAC ? 'Open at login' : 'Start with Windows', type: 'checkbox', checked: login.openAtLogin,
      click: (m) => { app.setLoginItemSettings({ openAtLogin: m.checked, openAsHidden: true, args: ['--hidden'] }); updateTray() } }]),
    ...(toolLinks.length ? [{ label: 'Controllers', submenu: toolLinks.map(t => ({ label: t.label, click: () => openTool(t.url) })) }] : []),
    { label: 'Server address…', click: openSettings },
    { type: 'separator' },
    { label: 'Reconnect', click: () => { showWin(); retryConnect() } },
    { label: 'Quit', click: quitApp }
  ]))
}

// ---------- polling for Wi-Fi requests ----------
function fetchJson(urlPath, method = 'GET') {
  return new Promise((resolve) => {
    let req
    try {
      req = net.request({ method, url: base() + urlPath, session: session.fromPartition(PARTITION), useSessionCookies: true })
    } catch { return resolve({ status: 0 }) }
    req.setHeader('Accept', 'application/json')
    const timer = setTimeout(() => { try { req.abort() } catch {} resolve({ status: 0 }) }, 8000)
    req.on('response', (res) => {
      let body = ''
      res.on('data', (c) => { body += c })
      res.on('end', () => { clearTimeout(timer); let data = null; try { data = JSON.parse(body) } catch {} resolve({ status: res.statusCode, data }) })
      res.on('error', () => { clearTimeout(timer); resolve({ status: 0 }) })
    })
    req.on('error', () => { clearTimeout(timer); resolve({ status: 0 }) })
    req.end()
  })
}

function trayImage(alert) {
  const img = nativeImage.createFromPath(asset(alert ? 'tray-alert.png' : 'tray.png'))
  return IS_MAC ? img.resize({ width: 18, height: 18 }) : img
}

function notify(title, body, pathname, quiet = false) {
  if (PORTABLE && tray) {
    // Portable Windows: no Start-menu shortcut/AppUserModelID, so use the tray balloon (shown as a toast).
    tray.removeAllListeners('balloon-click')
    tray.once('balloon-click', () => showWin(pathname || undefined))
    tray.displayBalloon({ title, content: body, icon: nativeImage.createFromPath(asset('icon.png')), noSound: quiet, respectQuietTime: false })
    return
  }
  if (!Notification.isSupported()) return
  const n = new Notification({ title, body, icon: asset('icon.png'), silent: quiet, urgency: 'critical', timeoutType: 'never' })
  n.on('click', () => showWin(pathname || undefined))
  n.show()
}

async function poll() {
  let r = await fetchJson('/api/requests')
  if (r.status === 401) {
    // Session expired: if this PC is remembered, start a new session silently and keep alerting.
    const resumed = await fetchJson('/api/auth/resume', 'POST')
    if (resumed.status === 200) {
      r = await fetchJson('/api/requests')
      if (win && !isOffline() && !win.isVisible()) win.webContents.reload() // window picks up the new session
    }
  }
  if (r.status === 401 || r.status === 403) { state = 'signed-out'; lastCount = 0; seen.clear(); return updateTray() }
  if (r.status !== 200 || !r.data || !Array.isArray(r.data.items)) { state = 'offline'; return updateTray() }
  if (state !== 'ok' || !toolLinks.length) loadToolLinks().catch(() => {})
  state = 'ok'
  const items = r.data.items
  const fresh = items.filter(i => !seen.has(i.id))
  if (fresh.length === 1) {
    const i = fresh[0]
    notify(`Wi-Fi request: ${i.full_name}`, [i.mobile, i.location_code, i.device].filter(Boolean).join(' · ') + '\nClick to approve or decline.', '/requests')
  } else if (fresh.length > 1) {
    notify(`${fresh.length} new Wi-Fi requests`, fresh.map(i => `${i.full_name} (${i.location_code})`).join(', '), '/requests')
  }
  const now = Date.now()
  if (!fresh.length && items.length && now - lastRemind > REMIND_MS && items.some(i => i.waiting_seconds > REMIND_MS / 1000)) {
    notify(`${items.length} guest${items.length === 1 ? '' : 's'} still waiting for Wi-Fi`, items.map(i => i.full_name).join(', '), '/requests')
    lastRemind = now
  }
  if (fresh.length) lastRemind = now
  if ((fresh.length || items.length > lastCount) && win && !win.isFocused()) win.flashFrame(true)
  seen = new Set(items.map(i => i.id))
  lastCount = items.length
  updateTray()
}

function startPolling() {
  if (pollTimer) clearInterval(pollTimer)
  poll()
  pollTimer = setInterval(poll, POLL_MS)
}

// ---------- settings (server address) ----------
function openSettings() {
  if (settingsWin) { settingsWin.focus(); return }
  settingsWin = new BrowserWindow({
    width: 520, height: 300, resizable: false, minimizable: false, maximizable: false, title: 'Server address',
    icon: asset('icon.png'), parent: win && win.isVisible() ? win : undefined, modal: false,
    webPreferences: { preload: path.join(__dirname, 'preload-settings.js'), contextIsolation: true, sandbox: true, nodeIntegration: false }
  })
  settingsWin.setMenuBarVisibility(false)
  settingsWin.loadFile(path.join(__dirname, 'settings.html'))
  settingsWin.on('closed', () => { settingsWin = null })
}
ipcMain.handle('settings:get', () => ({ url: cfg.url, defaultUrl: DEFAULT_URL }))
ipcMain.handle('settings:save', (_e, url) => {
  let u
  try { u = new URL(String(url).trim()) } catch { return { ok: false, error: 'Not a valid address.' } }
  if (u.protocol !== 'https:') return { ok: false, error: 'The address must start with https://' }
  cfg.url = u.origin; saveCfg()
  seen.clear(); lastCount = 0
  if (win) win.loadURL(cfg.url)
  startPolling()
  if (settingsWin) settingsWin.close()
  return { ok: true }
})

// ---------- Windows shortcuts (Start menu shortcut with the AppUserModelID is needed for notifications) ----------
function shortcutPaths() {
  return {
    start: path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Guest Wi-Fi Console.lnk'),
    desktop: path.join(app.getPath('desktop'), 'Guest Wi-Fi Console.lnk')
  }
}
function writeShortcuts(withDesktop) {
  if (!IS_WIN || PORTABLE) return
  const opts = { target: process.execPath, appUserModelId: APP_ID, icon: process.execPath, iconIndex: 0,
    description: 'Guest Wi-Fi admin console with Wi-Fi request alerts' }
  const p = shortcutPaths()
  try { shell.writeShortcutLink(p.start, fs.existsSync(p.start) ? 'replace' : 'create', opts) } catch {}
  if (withDesktop) { try { shell.writeShortcutLink(p.desktop, fs.existsSync(p.desktop) ? 'replace' : 'create', opts) } catch {} }
}
function removeShortcuts() {
  const p = shortcutPaths()
  for (const f of [p.start, p.desktop]) { try { fs.unlinkSync(f) } catch {} }
}

// ---------- app lifecycle ----------
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => showWin())
  app.setAppUserModelId(APP_ID)
  app.whenReady().then(() => {
    if (process.argv.includes('--uninstall')) {
      app.setLoginItemSettings({ openAtLogin: false, args: ['--hidden'] })
      removeShortcuts()
      app.exit(0)
      return
    }
    if (process.argv.includes('--install')) {
      writeShortcuts(true)
      app.setLoginItemSettings({ openAtLogin: true, args: ['--hidden'] })
    } else {
      writeShortcuts(false)
    }
    cfg = loadCfg()
    const ses = session.fromPartition(PARTITION)
    setupCertificates(ses)
    setupToolCertificates()
    ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
    if (IS_MAC) {
      Menu.setApplicationMenu(Menu.buildFromTemplate([
        { role: 'appMenu' }, { role: 'editMenu' },
        { label: 'View', submenu: [{ role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
        { role: 'windowMenu' }
      ]))
    }
    tray = new Tray(trayImage(false))
    tray.on('click', () => showWin())
    tray.on('double-click', () => showWin())
    createWindow()
    updateTray()
    startPolling()
  })
  app.on('before-quit', () => { quitting = true })
  app.on('activate', () => showWin()) // macOS: click on the Dock icon
  app.on('window-all-closed', (e) => { e.preventDefault() }) // keep running in the tray
}
