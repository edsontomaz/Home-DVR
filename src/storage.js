import fs from 'node:fs';
import path from 'node:path';

export function listRecordings(directory) {
  if (!fs.existsSync(directory)) return [];
  const result = [];
  for (const camera of fs.readdirSync(directory, { withFileTypes: true })) {
    if (!camera.isDirectory()) continue;
    const cameraDir = path.join(directory, camera.name);
    for (const file of fs.readdirSync(cameraDir, { withFileTypes: true })) {
      if (!file.isFile() || !/\.(mp4|mkv|ts)$/i.test(file.name)) continue;
      const fullPath = path.join(cameraDir, file.name);
      const stat = fs.statSync(fullPath);
      result.push({
        id: `${camera.name}/${file.name}`,
        cameraId: camera.name,
        name: file.name,
        size: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        protected: fs.existsSync(`${fullPath}.protected`)
      });
    }
  }
  return result.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

export function resolveRecording(directory, id) {
  const target = path.resolve(directory, id);
  const root = `${path.resolve(directory)}${path.sep}`;
  if (!target.startsWith(root)) throw new Error('Caminho inválido.');
  if (!fs.existsSync(target)) throw new Error('Gravação não encontrada.');
  return target;
}

export function protectRecording(directory, id, protect = true) {
  const target = resolveRecording(directory, id);
  const marker = `${target}.protected`;
  protect ? fs.writeFileSync(marker, new Date().toISOString()) : fs.rmSync(marker, { force: true });
  return { id, protected: protect };
}

export function deleteRecording(directory, id) {
  const target = resolveRecording(directory, id);
  if (fs.existsSync(`${target}.protected`)) {
    throw new Error('Desproteja a gravação antes de excluir.');
  }
  fs.rmSync(target, { force: true });
  return { id, deleted: true };
}

export function cleanup(directory, retentionDays) {
  const limit = Date.now() - retentionDays * 86_400_000;
  let deleted = 0;
  for (const item of listRecordings(directory)) {
    if (!item.protected && new Date(item.modifiedAt).getTime() < limit) {
      fs.rmSync(resolveRecording(directory, item.id), { force: true });
      deleted++;
    }
  }
  return deleted;
}
