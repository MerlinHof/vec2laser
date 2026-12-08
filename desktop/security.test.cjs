'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { ORIGIN, START_URL, isLocalOrigin, portLabel, resolveAsset } = require('./security.cjs');

test('resolve assets only beneath the bundled studio and artwork roots', () => {
  assert.deepEqual(resolveAsset(START_URL, '/app'), {
    file: path.join('/app', 'studio', 'index.html'), type: 'text/html; charset=utf-8'
  });
  assert.equal(resolveAsset(ORIGIN + '/frontend/assets/fonts/chewy.ttf', '/app').type, 'font/ttf');
  for (const suffix of [
    '/desktop/main.cjs', '/studio//index.html', '/studio/app.test.mjs',
    '/studio/%2e%2e/package.json', '/studio/%2e%2e%2fpackage.json',
    '/studio/%5c..%5cpackage.json', '/studio/%00file.html', '/studio/%ff',
    '/frontend/index.html', '/.git/config'
  ]) assert.equal(resolveAsset(ORIGIN + suffix, '/app'), null, suffix);
});

test('reject outside and lookalike origins', () => {
  for (const value of ['file:///studio', 'https://studio', ORIGIN + '.example',
    'vec2laser://guest@studio', ORIGIN + ':1234', null, 'null']) assert.equal(isLocalOrigin(value), false);
  assert.equal(isLocalOrigin(START_URL), true);
});

test('show serial port labels without unsafe direction/line control characters', () => {
  assert.equal(portLabel({ displayName: 'USB\n\u202e', portName: 'COM4' }), 'USB (COM4)');
  assert.equal(portLabel({ portName: 'COM8' }), 'COM8');
  assert.equal(portLabel({}), 'Unnamed serial port');
});
