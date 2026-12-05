import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const processes = new Map();
const uploading = new Set();

function safeCredentials(value) {
  return encodeURIComponent(value).replace(/%3A/gi, ':');
}

export class RecorderManager {
  constructor(settings, cameras) {
    this.settings = settings;
    this.cameras = cameras;
  }

  credentials(camera) {
    const user = process.env[camera.userEnv || 'CAMERA_USER'] || this.settings.user;
    const password = process.env[camera.passwordEnv || 'CAMERA_PASSWORD'] || this.settings.password;
    return { user, password };
  }

  rtsp(camera, stream) {
    const { user, password } = this.credentials(camera);
    const auth = user ? `${safeCredentials(user)}:${safeCredentials(password)}@` : '';
    const raw = String(stream || '').trim();
    if (/^rtsp:\/\//i.test(raw)) return raw.replace(/^rtsp:\/\//i, `rtsp://${auth}`);
    const port = camera.rtspPort || 554;
    const streamPath = raw.replace(/^\/+/, '');
    return `rtsp://${auth}${camera.ip}:${port}/${streamPath}`;
  }

  start(cameraId) {
    const camera = this.cameras.find(item => item.id === cameraId && item.enabled);
    if (!camera) throw new Error('Câmera não encontrada ou desativada.');
    if (processes.has(camera.id)) return this.state(camera.id);
    if (this.settings.demo) return { id: camera.id, recording: true, demo: true };

    const { user, password } = this.credentials(camera);
    if (!user || !password) {
      throw new Error(`Configure as credenciais da câmera ${camera.name} no arquivo .env.`);
    }
    if (!camera.recordStream) {
      throw new Error(`Configure recordStream da câmera ${camera.name} em config/cameras.json.`);
    }

    const cameraDir = path.join(this.settings.recordingsDir, camera.id);
    const hlsDir = path.join(this.settings.hlsDir, camera.id);
    fs.mkdirSync(cameraDir, { recursive: true });
    fs.mkdirSync(hlsDir, { recursive: true });

    const output = path.join(cameraDir, '%Y-%m-%d_%H-%M-%S.mp4');
    const args = [
      '-hide_banner', '-loglevel', 'warning', '-rtsp_transport', 'tcp',
      '-i', this.rtsp(camera, camera.recordStream), '-map', '0:v:0', '-map', '0:a?',
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '64k', '-f', 'segment', '-segment_time', String(this.settings.segmentMinutes * 60),
      '-segment_format_options', 'movflags=+frag_keyframe+empty_moov',
      '-reset_timestamps', '1', '-strftime', '1', output
    ];
    const child = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
    const entry = { child, startedAt: new Date().toISOString(), error: null };
    child.on('error', err => { entry.error = err.message; processes.delete(camera.id); });
    child.stderr.on('data', chunk => { entry.error = String(chunk).trim().slice(-500); });
    child.on('exit', code => {
      entry.exitCode = code;
      processes.delete(camera.id);
      if (this.settings.autoUpload) this.#uploadCameraDir(camera.id, cameraDir);
    });
    processes.set(camera.id, entry);
    return this.state(camera.id);
  }

  #uploadCameraDir(cameraId, cameraDir) {
    if (uploading.has(cameraId) || processes.has(cameraId) || !this.settings.rcloneRemote) return;
    uploading.add(cameraId);
    const destination = `${this.settings.rcloneRemote}:${this.settings.rcloneFolder}/${cameraId}`;
    const child = spawn('rclone', ['move', cameraDir, destination, '--include', '*.mp4', '--min-size', '1k'], { stdio: ['ignore', 'ignore', 'pipe'] });
    child.on('error', err => { console.error(`[Drive] Erro ao iniciar rclone para ${cameraId}:`, err.message); uploading.delete(cameraId); });
    child.on('exit', code => {
      uploading.delete(cameraId);
      if (code === 0) console.log(`[Drive] Gravações de ${cameraId} movidas para ${destination}.`);
      else console.error(`[Drive] Falha no envio de ${cameraId} (código ${code}).`);
    });
  }

  streamPreview(cameraId, req, res) {
    const camera = this.cameras.find(item => item.id === cameraId && item.enabled);
    if (!camera) {
      res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Câmera não encontrada ou desativada.' }));
      return;
    }
    if (this.settings.demo) {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Stream ao vivo indisponível em modo demonstração.' }));
      return;
    }
    const stream = camera.previewStream || camera.recordStream;
    const args = [
      '-hide_banner', '-loglevel', 'error', '-rtsp_transport', 'tcp',
      '-i', this.rtsp(camera, stream),
      '-f', 'mpjpeg', '-q:v', '6', '-r', '8', '-boundary_tag', 'ffmpeg', 'pipe:1'
    ];
    res.writeHead(200, {
      'content-type': 'multipart/x-mixed-replace; boundary=ffmpeg',
      'cache-control': 'no-store, no-cache, must-revalidate',
      'pragma': 'no-cache',
      'connection': 'close'
    });
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.pipe(res);
    const cleanup = () => { if (!child.killed) child.kill('SIGTERM'); };
    req.on('close', cleanup);
    res.on('close', cleanup);
    child.on('error', () => { if (!res.writableEnded) res.end(); });
    child.on('exit', () => { if (!res.writableEnded) res.end(); });
  }

  stop(cameraId) {
    const entry = processes.get(cameraId);
    if (entry?.child) {
      try { entry.child.stdin?.write('q\n'); } catch {}
      setTimeout(() => { if (!entry.child.killed) entry.child.kill('SIGTERM'); }, 3000);
    }
    processes.delete(cameraId);
    return this.state(cameraId);
  }

  startAll() {
    return this.cameras.filter(c => c.enabled).map(c => this.start(c.id));
  }

  stopAll() {
    for (const id of processes.keys()) this.stop(id);
  }

  syncAll() {
    if (!this.settings.autoUpload) return;
    for (const camera of this.cameras.filter(c => c.enabled)) {
      const cameraDir = path.join(this.settings.recordingsDir, camera.id);
      if (fs.existsSync(cameraDir)) this.#uploadCameraDir(camera.id, cameraDir);
    }
  }

  state(cameraId) {
    const entry = processes.get(cameraId);
    return {
      id: cameraId,
      recording: this.settings.demo || Boolean(entry),
      demo: this.settings.demo,
      startedAt: entry?.startedAt || null,
      error: entry?.error || null
    };
  }
}
