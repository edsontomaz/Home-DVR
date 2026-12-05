import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listRecordings, protectRecording } from '../src/storage.js';

test('lista e protege uma gravação', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'home-dvr-'));
  const camera = path.join(root, 'frente');
  fs.mkdirSync(camera);
  fs.writeFileSync(path.join(camera, 'video.mp4'), 'video');
  assert.equal(listRecordings(root).length, 1);
  protectRecording(root, 'frente/video.mp4', true);
  assert.equal(listRecordings(root)[0].protected, true);
  fs.rmSync(root, { recursive: true, force: true });
});

test('bloqueia caminho fora da pasta de gravações', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'home-dvr-'));
  assert.throws(() => protectRecording(root, '../segredo', true));
  fs.rmSync(root, { recursive: true, force: true });
});
