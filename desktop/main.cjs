'use strict';

const { app, BrowserWindow, Menu, dialog, protocol, session, shell } = require('electron/main');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { CSP, EXTERNAL_LINKS, SCHEME, START_URL, isLocalOrigin, portLabel, resolveAsset } = require('./security.cjs');

const smoke = process.argv.includes('--desktop-smoke');
if (smoke) app.setPath('userData', join(app.getPath('temp'), 'vec2laser-smoke-' + process.pid));

protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } }
]);

let win;
let studioSession;
let choosingPort = false;

async function serve(request) {
  const asset = resolveAsset(request.url, app.getAppPath());
  if (!asset || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 404 });
  try {
    const data = await readFile(asset.file);
    return new Response(request.method === 'HEAD' ? null : data, { headers: {
      'Content-Type': asset.type,
      'Content-Security-Policy': CSP,
      'Permissions-Policy': 'serial=(self), usb=(), hid=(), camera=(), microphone=(), geolocation=()',
      'X-Content-Type-Options': 'nosniff'
    } });
  } catch {
    return new Response(null, { status: 404 });
  }
}

async function choosePort(owner, ports) {
  if (!ports.length) {
    await dialog.showMessageBox(owner, {
      type: 'info', title: 'No serial ports found', message: 'No serial ports found',
      detail: 'Connect the controller with a USB data cable, then try again. Your operating system may require a driver or serial-port access.',
      buttons: ['OK']
    });
    return '';
  }
  const pages = Math.ceil(ports.length / 5);
  for (let page = 0; !owner.isDestroyed();) {
    const list = ports.slice(page * 5, (page + 1) * 5);
    const buttons = ['Cancel', ...list.map(portLabel)];
    const prev = page > 0 ? buttons.push('Previous ports') - 1 : -1;
    const next = page < pages - 1 ? buttons.push('More ports') - 1 : -1;
    const { response } = await dialog.showMessageBox(owner, {
      title: 'Connect a controller', type: 'question', message: 'Which USB serial port belongs to your controller?',
      detail: 'Choose a specific port only if you recognize it. Connecting does not start a job.' +
        (pages > 1 ? ' Page ' + (page + 1) + ' of ' + pages + '.' : ''),
      buttons, defaultId: 0, cancelId: 0, noLink: false
    });
    if (response === prev) page--;
    else if (response === next) page++;
    else return response > 0 ? list[response - 1]?.portId || '' : '';
  }
  return '';
}

function configureSession() {
  studioSession = session.fromPartition(smoke ? 'desktop-smoke' : 'persist:vec2laser-studio');
  studioSession.protocol.handle(SCHEME, serve);
  studioSession.setPermissionCheckHandler((contents, permission, origin, details) =>
    !smoke && permission === 'serial' && contents === win?.webContents &&
    isLocalOrigin(details?.securityOrigin || origin) &&
    (!details?.requestingUrl || isLocalOrigin(details.requestingUrl)) &&
    details?.isMainFrame !== false
  );
  studioSession.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  // No pre-existing or persistent serial grants. Every request goes through the chooser.
  studioSession.setDevicePermissionHandler(() => false);
  studioSession.on('select-serial-port', (event, ports, contents, done) => {
    event.preventDefault();
    const owner = win;
    if (smoke || choosingPort || !owner || owner.isDestroyed() || owner.webContents !== contents ||
        !owner.isFocused() || contents.getURL() !== START_URL) return done('');
    choosingPort = true;
    choosePort(owner, ports).then(port => {
      done(!owner.isDestroyed() && owner === win && contents.getURL() === START_URL ? port : '');
    }, () => done('')).finally(() => { choosingPort = false; });
  });
}

function createWindow() {
  win = new BrowserWindow({
    title: 'Vec2Laser Studio', width: 1440, height: 920, minWidth: 420, minHeight: 540,
    show: false, backgroundColor: '#f5f3ed', icon: join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      session: studioSession, nodeIntegration: false, contextIsolation: true, sandbox: true,
      webSecurity: true, spellcheck: false, webviewTag: false
    }
  });
  const window = win;
  const contents = window.webContents;
  function handleNavigation(event, url) {
    event.preventDefault();
    const destination = event.url || url;
    if (EXTERNAL_LINKS.has(destination)) shell.openExternal(destination).catch(() => {});
  }
  contents.on('will-navigate', handleNavigation);
  contents.on('will-frame-navigate', event => { if (!event.isMainFrame) event.preventDefault(); });
  contents.on('will-redirect', event => event.preventDefault());
  contents.on('will-attach-webview', event => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    if (EXTERNAL_LINKS.has(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  if (!smoke) window.once('ready-to-show', () => window.show());
  window.on('closed', () => { if (win === window) win = null; });
  const load = window.loadURL(START_URL);
  if (smoke) void runSmoke(contents, load);
  else load.catch(error => {
    dialog.showErrorBox('Vec2Laser Studio could not open', error.message);
    app.quit();
  });
}

async function runSmoke(contents, load) {
  const timeout = setTimeout(() => app.exit(1), 20000);
  try {
    await load;
    const ok = await contents.executeJavaScript(`(async () => {
      const css = document.styleSheets.length > 0;
      await import('./app.mjs');
      await import('./vector-editor.mjs');
      return css && !!document.querySelector('#stage') &&
        window.isSecureContext && typeof require === 'undefined' && typeof window.process === 'undefined';
    })()`);
    if (!ok) throw new Error('Editor failed to load with the expected security settings.');
    console.log('Vec2Laser desktop smoke check passed.');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  } finally { clearTimeout(timeout); }
}

if (!smoke && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.focus(); });
  app.whenReady().then(() => {
    configureSession();
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
      { role: 'editMenu' }, { role: 'viewMenu', submenu: [{ role: 'togglefullscreen' }] },
      { role: 'windowMenu' }
    ]));
    createWindow();
    app.on('activate', () => { if (!win) createWindow(); });
  }).catch(error => { console.error(error); app.exit(1); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
