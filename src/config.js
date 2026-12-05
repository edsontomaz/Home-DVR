import fs from 'node:fs';
import path from 'node:path';
import { bool } from './env.js';

const root = path.resolve('.');
export const settings = {
  port: Number(process.env.PORT || 8080),
  host: process.env.HOST || '0.0.0.0',
  demo: bool(process.env.DEMO_MODE, true),
  user: process.env.CAMERA_USER || '',
  password: process.env.CAMERA_PASSWORD || '',
  recordingsDir: path.resolve(process.env.RECORDINGS_DIR || './recordings'),
  hlsDir: path.resolve(process.env.HLS_DIR || './data/hls'),
  retentionDays: Number(process.env.RETENTION_DAYS || 20),
  segmentMinutes: Number(process.env.SEGMENT_MINUTES || 15),
  recordMode: (process.env.RECORD_MODE || 'motion').toLowerCase(),
  motionPostSeconds: Number(process.env.MOTION_POST_SECONDS || 20),
  rcloneRemote: process.env.RCLONE_REMOTE || 'gdrive',
  rcloneFolder: process.env.RCLONE_FOLDER || 'HomeDVR',
  autoUpload: bool(process.env.UPLOAD_AUTOMATIC, false),
  publicDir: path.join(root, 'public')
};

export function loadCameras() {
  return JSON.parse(fs.readFileSync(path.join(root, 'config/cameras.json'), 'utf8'));
}

export function saveCameras(cameras) {
  fs.writeFileSync(path.join(root, 'config/cameras.json'), `${JSON.stringify(cameras, null, 2)}\n`, 'utf8');
  return cameras;
}
