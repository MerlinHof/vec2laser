'use strict';

const path = require('node:path');
const SCHEME = 'vec2laser';
const ORIGIN = SCHEME + '://studio';
const START_URL = ORIGIN + '/studio/index.html';
const TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
  '.vec2laser': 'application/json; charset=utf-8'
});
const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; frame-ancestors 'none'";
const EXTERNAL_LINKS = new Set([
  'https://github.com/MerlinHof/vec2laser',
  'https://github.com/MerlinHof/vec2laser/issues',
  'https://github.com/MerlinHof/vec2laser/releases'
]);

function isLocalOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === SCHEME + ':' && url.host === 'studio' &&
      !url.username && !url.password;
  } catch {
    return false;
  }
}

function resolveAsset(value, root) {
  if (!isLocalOrigin(value)) return null;
  let pathname;
  try { pathname = decodeURIComponent(new URL(value).pathname); }
  catch { return null; }
  // Serve static app assets only. Never resolve arbitrary filesystem paths.
  const parts = pathname.slice(1).split('/');
  if (parts.some(part => !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(part))) return null;
  if (parts[0] !== 'studio' && !(parts[0] === 'frontend' && parts[1] === 'assets')) return null;
  if (parts.some(part => part.endsWith('.test.mjs'))) return null;
  const type = TYPES[path.extname(pathname).toLowerCase()];
  if (!type) return null;
  return { file: path.join(root, ...parts), type };
}

function portLabel(port) {
  const clean = value => String(value ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 100);
  const title = clean(port.displayName);
  const device = clean(port.portName);
  return title && device && title !== device ? title + ' (' + device + ')' :
    title || device || 'Unnamed serial port';
}

module.exports = { CSP, EXTERNAL_LINKS, ORIGIN, SCHEME, START_URL, isLocalOrigin, portLabel, resolveAsset };
