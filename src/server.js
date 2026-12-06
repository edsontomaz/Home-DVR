import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadEnv } from './env.js';

loadEnv();
const cli = process.argv.slice(2);
const cliValue = name => {
  const index = cli.indexOf(name);
  return index >= 0 ? cli[index + 1] : null;
};
if (cliValue('--port')) process.env.PORT = cliValue('--port');
if (cliValue('--host')) process.env.HOST = cliValue('--host');
const { settings, loadCameras, saveCameras } = await import('./config.js');
const { RecorderManager } = await import('./recorder.js');
const { MotionWatcher, ptzMove } = await import('./onvif.js');
const { listRecordings, protectRecording, deleteRecording, resolveRecording, cleanup } = await import('./storage.js');
const { systemStatus, rcloneAvailable } = await import('./system.js');

const cameras = loadCameras();
const recorder = new RecorderManager(settings, cameras);
const motionWatcher = new MotionWatcher(settings, cameras, recorder);
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t', '.mp4': 'video/mp4' };

const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

const body = req => new Promise((resolve, reject) => {
  let raw = '';
  req.on('data', chunk => { raw += chunk; if (raw.length > 1_000_000) reject(new Error('Requisição muito grande.')); });
  req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error('JSON inválido.')); } });
});

function streamMp4File(req, res, file) {
  const stat = fs.statSync(file);
  const range = req.headers.range;
  if (range) {
    const [startStr, endStr] = range.replace(/bytes=/, '').split('-');
    const start = Number(startStr);
    const end = endStr ? Number(endStr) : stat.size - 1;
    res.writeHead(206, {
      'content-range': `bytes ${start}-${end}/${stat.size}`,
      'accept-ranges': 'bytes',
      'content-length': end - start + 1,
      'content-type': 'video/mp4'
    });
    fs.createReadStream(file, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'content-length': stat.size,
      'accept-ranges': 'bytes',
      'content-type': 'video/mp4'
    });
    fs.createReadStream(file).pipe(res);
  }
}

function serveFile(res, file) {
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return false;
  res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
  return true;
}

async function api(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/api/status') {
    return json(res, 200, {
      demo: settings.demo,
      recordMode: settings.recordMode,
      system: systemStatus(settings.recordingsDir),
      drive: { configured: rcloneAvailable(settings.rcloneRemote), remote: settings.rcloneRemote },
      cameras: cameras.map(c => ({ ...c, ...recorder.state(c.id), motion: motionWatcher.state(c.id) }))
    });
  }
  if (req.method === 'GET' && url.pathname === '/api/cameras') return json(res, 200, cameras);
  if (req.method === 'PUT' && url.pathname === '/api/cameras') {
    const data = await body(req);
    if (!Array.isArray(data)) throw new Error('Lista de câmeras inválida.');
    const cleaned = data.map((c, idx) => {
      const id = String(c.id || `cam${idx + 1}`).trim();
      const ip = String(c.ip || '').trim();
      if (!id || !ip) throw new Error('Informe ID e IP para todas as câmeras.');
      const existing = cameras.find(item => item.id === id) || {};
      return {
        ...existing,
        id,
        name: String(c.name || id).trim(),
        model: String(c.model || 'Tapo C200').trim(),
        ip,
        recordStream: String(c.recordStream ?? existing.recordStream ?? 'stream1').trim(),
        previewStream: String(c.previewStream ?? existing.previewStream ?? 'stream2').trim(),
        resolution: String(c.resolution || '1920 × 1080').trim(),
        fps: Number(c.fps) || 15,
        enabled: c.enabled !== false,
        ...(c.ptz ? { ptz: true } : {})
      };
    });
    saveCameras(cleaned);
    cameras.splice(0, cameras.length, ...cleaned);
    if (!settings.demo && settings.recordMode === 'motion') {
      motionWatcher.stopAll();
      motionWatcher.startAll();
    }
    return json(res, 200, cameras);
  }
  if (req.method === 'GET' && url.pathname === '/api/recordings') return json(res, 200, listRecordings(settings.recordingsDir));

  if (req.method === 'GET' && url.pathname === '/api/drive/recordings') {
    if (!rcloneAvailable(settings.rcloneRemote)) return json(res, 200, { configured: false, items: [] });
    const remotePath = `${settings.rcloneRemote}:${settings.rcloneFolder}`;
    const items = await new Promise((resolve, reject) => {
      execFile('rclone', ['lsjson', '-R', '--files-only', remotePath], { maxBuffer: 10_000_000 }, (err, stdout) => {
        if (err) return reject(new Error('Falha ao listar gravações no Google Drive.'));
        try {
          const list = JSON.parse(stdout || '[]')
            .filter(f => /\.(mp4|mkv|ts)$/i.test(f.Name))
            .map(f => ({
              id: f.Path,
              cameraId: f.Path.includes('/') ? f.Path.split('/')[0] : 'Drive',
              name: f.Name,
              size: f.Size || 0,
              modifiedAt: f.ModTime || new Date().toISOString()
            }))
            .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
          resolve(list);
        } catch { reject(new Error('Resposta inválida do rclone.')); }
      });
    });
    return json(res, 200, { configured: true, items });
  }

  let match = url.pathname.match(/^\/api\/drive\/recordings\/(.+)\/play$/);
  if (req.method === 'GET' && match) {
    const id = decodeURIComponent(match[1]);
    if (id.includes('..')) throw new Error('Caminho inválido.');
    const cacheFile = path.resolve(settings.recordingsDir, '..', 'cache', id);
    if (!fs.existsSync(cacheFile) || fs.statSync(cacheFile).size === 0) {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      const remoteFile = `${settings.rcloneRemote}:${settings.rcloneFolder}/${id}`;
      await new Promise((resolve, reject) => {
        execFile('rclone', ['copyto', remoteFile, cacheFile], err => err ? reject(new Error('Falha ao baixar vídeo do Google Drive.')) : resolve());
      });
    }
    streamMp4File(req, res, cacheFile);
    return true;
  }

  match = url.pathname.match(/^\/api\/drive\/recordings\/(.+)$/);
  if (req.method === 'DELETE' && match) {
    const id = decodeURIComponent(match[1]);
    if (id.includes('..')) throw new Error('Caminho inválido.');
    const remoteFile = `${settings.rcloneRemote}:${settings.rcloneFolder}/${id}`;
    await new Promise((resolve, reject) => {
      execFile('rclone', ['delete', remoteFile], (err, _stdout, stderr) =>
        err ? reject(new Error(`Falha ao excluir no Google Drive: ${(stderr || err.message).trim()}`)) : resolve()
      );
    });
    const cacheFile = path.resolve(settings.recordingsDir, '..', 'cache', id);
    if (fs.existsSync(cacheFile)) fs.rmSync(cacheFile, { force: true });
    return json(res, 200, { id, deleted: true });
  }

  match = url.pathname.match(/^\/api\/recordings\/(.+)\/play$/);
  if (req.method === 'GET' && match) {
    const file = resolveRecording(settings.recordingsDir, decodeURIComponent(match[1]));
    streamMp4File(req, res, file);
    return true;
  }

  match = url.pathname.match(/^\/api\/cameras\/([^/]+)\/stream$/i);
  if (req.method === 'GET' && match) {
    recorder.streamPreview(decodeURIComponent(match[1]), req, res);
    return true;
  }

  match = url.pathname.match(/^\/api\/cameras\/([^/]+)\/ptz$/i);
  if (req.method === 'POST' && match) {
    const camId = decodeURIComponent(match[1]);
    const camera = cameras.find(c => c.id === camId && c.enabled);
    if (!camera) throw new Error('Câmera não encontrada ou desativada.');
    const data = await body(req);
    return json(res, 200, await ptzMove(camera, recorder.credentials(camera), data.direction));
  }

  match = url.pathname.match(/^\/api\/cameras\/([^/]+)\/(start|stop)$/i);
  if (req.method === 'POST' && match) {
    const camId = decodeURIComponent(match[1]);
    return json(res, 200, match[2] === 'start' ? recorder.start(camId) : recorder.stop(camId));
  }
  if (req.method === 'POST' && url.pathname === '/api/recorders/start-all') return json(res, 200, recorder.startAll());
  if (req.method === 'POST' && url.pathname === '/api/recorders/stop-all') { recorder.stopAll(); return json(res, 200, { stopped: true }); }
  if (req.method === 'POST' && url.pathname === '/api/maintenance/cleanup') return json(res, 200, { deleted: cleanup(settings.recordingsDir, settings.retentionDays) });

  match = url.pathname.match(/^\/api\/recordings\/(.+)\/(protect|upload)$/);
  if (req.method === 'POST' && match) {
    const id = decodeURIComponent(match[1]);
    if (match[2] === 'protect') {
      const data = await body(req);
      return json(res, 200, protectRecording(settings.recordingsDir, id, data.protected !== false));
    }
    const file = resolveRecording(settings.recordingsDir, id);
    if (!rcloneAvailable(settings.rcloneRemote)) throw new Error('rclone não está instalado ou o remoto informado não está configurado.');
    const destination = `${settings.rcloneRemote}:${settings.rcloneFolder}/${path.dirname(id)}`;
    const action = fs.existsSync(`${file}.protected`) ? 'copy' : 'move';
    const child = spawn('rclone', [action, file, destination], { detached: true, stdio: 'ignore' });
    child.unref();
    return json(res, 202, { queued: true, id, destination, action });
  }
  match = url.pathname.match(/^\/api\/recordings\/(.+)$/);
  if (req.method === 'DELETE' && match) {
    return json(res, 200, deleteRecording(settings.recordingsDir, decodeURIComponent(match[1])));
  }

  return false;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      const handled = await api(req, res, url);
      if (handled !== false) return;
      return json(res, 404, { error: 'Rota não encontrada.' });
    }
    const requested = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = path.resolve(settings.publicDir, `.${requested}`);
    if (!file.startsWith(`${settings.publicDir}${path.sep}`) || !serveFile(res, file)) {
      if (!serveFile(res, path.join(settings.publicDir, 'index.html'))) res.end('Home DVR');
    }
  } catch (error) {
    console.error(error);
    if (!res.headersSent) json(res, 400, { error: error.message || 'Erro interno.' });
  }
});

server.listen(settings.port, settings.host, () => {
  console.log(`Home DVR disponível em http://${settings.host}:${settings.port}`);
  console.log(settings.demo ? 'Modo demonstração ativo.' : `Modo real ativo (gravação: ${settings.recordMode === 'motion' ? 'somente detecção ONVIF' : 'contínua'}).`);
  if (!settings.demo) {
    if (settings.recordMode === 'motion') {
      recorder.startBuffers();
      motionWatcher.startAll();
    } else {
      recorder.startAll();
    }
    if (settings.autoUpload) recorder.syncAll();
  }
});

const shutdown = () => { motionWatcher.stopAll(); recorder.stopAll(); recorder.stopBuffers(); server.close(() => process.exit(0)); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
