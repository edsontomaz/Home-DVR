import os from 'node:os';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

function temperature() {
  try { return Math.round(Number(fs.readFileSync('/sys/class/thermal/thermal_zone0/temp', 'utf8')) / 1000); }
  catch { return null; }
}

export function systemStatus(storagePath) {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  let disk = { total: 0, free: 0, used: 0 };
  try {
    fs.mkdirSync(storagePath, { recursive: true });
    const stat = fs.statfsSync(storagePath);
    disk.total = stat.blocks * stat.bsize;
    disk.free = stat.bavail * stat.bsize;
    disk.used = disk.total - disk.free;
  } catch {}
  return {
    hostname: os.hostname(),
    uptime: os.uptime(),
    cpuLoad: Math.round((os.loadavg()[0] / Math.max(1, os.cpus().length)) * 100),
    memoryPercent: Math.round(((totalMem - freeMem) / totalMem) * 100),
    temperature: temperature(),
    disk
  };
}

export function rcloneAvailable(remote = '') {
  try {
    execFileSync('rclone', ['version'], { stdio: 'ignore' });
    if (!remote) return true;
    const remotes = execFileSync('rclone', ['listremotes'], { encoding: 'utf8' })
      .split(/\r?\n/).map(item => item.replace(/:$/, '')).filter(Boolean);
    return remotes.includes(remote);
  }
  catch { return false; }
}
