const state = { status: null, recordings: [], driveRecordings: [], driveConfigured: false };
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

function formatBytes(bytes) {
  if (!bytes) return '0 GB';
  const units = ['B','KB','MB','GB','TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** i).toLocaleString('pt-BR',{maximumFractionDigits:2})} ${units[i]}`;
}
function toast(message) { const el=$('#toast'); el.textContent=message; el.classList.add('show'); setTimeout(()=>el.classList.remove('show'),2600); }
async function request(url, options) { const response=await fetch(url,options); const data=await response.json(); if(!response.ok) throw new Error(data.error||'Falha na operação.'); return data; }

function cameraCard(camera, demo) {
  const isLive = !demo && camera.enabled;
  const streamImg = isLive
    ? `<img class="camera-stream" src="/api/cameras/${encodeURIComponent(camera.id)}/stream" alt="${camera.name}">`
    : '';
  const sceneClass = demo ? `scene-${camera.id}` : '';
  const badgeClass = demo ? 'live' : 'live off';
  const badgeText = demo ? 'ON' : 'OFF';
  const sigClass = demo ? 'signal' : 'signal off';
  const ptzPad = camera.ptz && !demo
    ? `<div class="ptz-pad"><button class="ptz-btn ptz-up" data-ptz="up" title="Cima">▲</button><button class="ptz-btn ptz-left" data-ptz="left" title="Esquerda">◀</button><button class="ptz-btn ptz-right" data-ptz="right" title="Direita">▶</button><button class="ptz-btn ptz-down" data-ptz="down" title="Baixo">▼</button></div>`
    : '';
  return `<article class="camera" data-cam-id="${camera.id}"><div class="camera-head"><span class="camera-title">${camera.name} • ${camera.model.replace('Tapo ','')}</span><span class="camera-meta"><i class="${sigClass}">●</i><span>${camera.fps} FPS</span><span>${camera.resolution}</span></span></div><div class="camera-preview ${sceneClass}">${streamImg}<span class="${badgeClass}">${badgeText}</span>${ptzPad}<div class="camera-actions"><button class="icon-btn" data-action="snapshot" data-name="${camera.name}" title="Capturar imagem">▣</button><button class="icon-btn" data-action="fullscreen" title="Tela cheia">⛶</button></div></div></article>`;
}
function setCardOnline(card, online) {
  const badge = card.querySelector('.live');
  const sig = card.querySelector('.signal');
  if (badge) { badge.classList.toggle('off', !online); badge.textContent = online ? 'ON' : 'OFF'; }
  if (sig) sig.classList.toggle('off', !online);
  card.classList.toggle('cam-offline', !online);
  updateOnlineCount();
}
function updateOnlineCount() {
  if (!state.status || state.status.demo) return;
  const total = state.status.cameras.length;
  const online = $$('#cameraGrid .camera:not(.cam-offline)').length;
  $('#cameraCount').textContent = `${online}/${total} câmeras online`;
}
let renderedKey = '';
function renderStatus(data) {
  state.status=data;
  const key = `${data.demo}:${data.cameras.map(c => `${c.id}:${c.name}:${c.ip}:${c.enabled}:${Boolean(c.ptz)}`).join(',')}`;
  if (key !== renderedKey) {
    renderedKey = key;
    $('#cameraGrid').innerHTML=data.cameras.map(c => cameraCard(c, data.demo)).join('');
    if (!data.demo) {
      $$('#cameraGrid .camera').forEach(card => {
        const img = card.querySelector('.camera-stream');
        if (!img) { setCardOnline(card, false); return; }
        card.classList.add('cam-offline');
        img.addEventListener('load', () => setCardOnline(card, true));
        img.addEventListener('error', () => setCardOnline(card, false));
      });
    }
  }
  const sys=data.system,disk=sys.disk,percent=disk.total?Math.round(disk.used/disk.total*100):0;
  $('#diskUsage').textContent=`${formatBytes(disk.used)} de ${formatBytes(disk.total)}`;
  $('#diskFree').textContent=`${formatBytes(disk.free)} disponíveis`;
  $('#diskBar').style.width=`${percent}%`;
  $('#cpu').textContent=`${Math.max(0,sys.cpuLoad)}%`; $('#ram').textContent=`${sys.memoryPercent}%`; $('#temp').textContent=sys.temperature==null?'—':`${sys.temperature} °C`;
  $('#piMini').textContent=`RAM ${sys.memoryPercent}% · ${sys.temperature??'—'} °C`;
  if (data.demo) {
    const online=data.cameras.filter(c=>c.recording).length;
    $('#cameraCount').textContent=`${online}/${data.cameras.length} câmeras em demonstração`;
  } else {
    updateOnlineCount();
  }
  $('#driveLabel').textContent=data.drive.configured?'rclone configurado':'Configuração pendente';
  if ($('#driveState')) $('#driveState').textContent=data.drive.configured?`Destino: ${data.drive.remote}`:'Instale e configure o rclone no Raspberry Pi.';
}
async function loadStatus(){try{renderStatus(await request('/api/status'));}catch(e){toast(e.message)}}
function recordingRow(item){return `<div class="recording-row"><div><strong>${item.cameraId}</strong><br><small>${item.name}</small></div><span>${formatBytes(item.size)}</span><span>${new Date(item.modifiedAt).toLocaleString('pt-BR')}</span><div><button data-play="${encodeURIComponent(item.id)}" data-title="${item.cameraId} — ${item.name}">▶</button> <button class="secondary" data-protect="${encodeURIComponent(item.id)}">${item.protected?'Desproteger':'Proteger'}</button> <button class="secondary" data-upload="${encodeURIComponent(item.id)}">Drive</button> <button class="danger" data-delete="${encodeURIComponent(item.id)}" data-name="${item.name}">Excluir</button></div></div>`}
function driveRecordingRow(item){return `<div class="recording-row"><div><strong>${item.cameraId}</strong><br><small>${item.name}</small></div><span>${formatBytes(item.size)}</span><span>${new Date(item.modifiedAt).toLocaleString('pt-BR')}</span><div><button data-drive-play="${encodeURIComponent(item.id)}" data-title="Drive: ${item.cameraId} — ${item.name}">▶</button> <button class="danger" data-drive-delete="${encodeURIComponent(item.id)}" data-name="${item.name}">Excluir</button></div></div>`}
function updateDriveUsage() {
  const el = $('#driveUsage');
  if (!el) return;
  if (!state.driveConfigured) { el.textContent = 'Não configurado'; return; }
  const totalBytes = state.driveRecordings.reduce((sum, item) => sum + (item.size || 0), 0);
  const count = state.driveRecordings.length;
  el.textContent = `${formatBytes(totalBytes)} (${count} ${count === 1 ? 'vídeo' : 'vídeos'})`;
}
function renderRecordings(){
  const q=$('#recordingSearch').value.toLowerCase();
  const items=state.recordings.filter(i=>`${i.cameraId} ${i.name}`.toLowerCase().includes(q));
  $('#recordingsList').innerHTML=items.length?items.map(recordingRow).join(''):'<div class="empty-state"><p>Nenhuma gravação local encontrada.</p></div>';
  const driveItems=state.driveRecordings.filter(i=>`${i.cameraId} ${i.name}`.toLowerCase().includes(q));
  $('#driveRecordingsList').innerHTML=!state.driveConfigured?'<div class="empty-state"><p>Google Drive não configurado.</p></div>':(driveItems.length?driveItems.map(driveRecordingRow).join(''):'<div class="empty-state"><p>Nenhuma gravação no Google Drive.</p></div>');
  updateDriveUsage();
}
async function loadRecordings(){
  try{
    $('#driveRecordingsList').innerHTML='<div class="empty-state"><p>Carregando Google Drive…</p></div>';
    const [local, drive] = await Promise.all([request('/api/recordings'), request('/api/drive/recordings')]);
    state.recordings = local;
    state.driveConfigured = Boolean(drive.configured);
    state.driveRecordings = drive.items || [];
    renderRecordings();
    renderTimeline();
  }catch(e){toast(e.message)}
}

function applySidebarState(collapsed) {
  document.body.classList.toggle('sidebar-collapsed', collapsed);
  const btn = $('#sidebarToggle');
  if (btn) {
    btn.textContent = collapsed ? '»' : '«';
    btn.title = collapsed ? 'Expandir menu' : 'Recolher menu';
  }
}
function applyGridCols(cols) {
  const n = [2, 3, 4].includes(Number(cols)) ? Number(cols) : 2;
  const grid = $('#cameraGrid');
  if (grid) grid.style.setProperty('--grid-cols', String(n));
  $$('#gridColsGroup button').forEach(b => b.classList.toggle('active', Number(b.dataset.cols) === n));
}
applyGridCols(localStorage.getItem('cameraGridCols') || 2);
$('#gridColsGroup')?.addEventListener('click', e => {
  const btn = e.target.closest('button[data-cols]');
  if (!btn) return;
  localStorage.setItem('cameraGridCols', btn.dataset.cols);
  applyGridCols(btn.dataset.cols);
  toast(`Grade alterada para ${btn.dataset.cols} colunas.`);
});
applySidebarState(localStorage.getItem('sidebarCollapsed') === '1');
$('#sidebarToggle')?.addEventListener('click', () => {
  const next = !document.body.classList.contains('sidebar-collapsed');
  localStorage.setItem('sidebarCollapsed', next ? '1' : '0');
  applySidebarState(next);
});
$$('.nav').forEach(button=>button.addEventListener('click',()=>{$$('.nav,.view').forEach(el=>el.classList.remove('active'));button.classList.add('active');$(`#${button.dataset.view}View`).classList.add('active');if(button.dataset.view==='recordings')loadRecordings();if(button.dataset.view==='settings')loadCamerasConfig()}));
$('#recordingSearch').addEventListener('input',renderRecordings); $('#refreshRecordings').addEventListener('click',loadRecordings);
function closeVideoModal() {
  const modal = $('#videoModal');
  const player = $('#videoPlayer');
  player.pause();
  player.removeAttribute('src');
  player.load();
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
}
$('#closeVideo').addEventListener('click', closeVideoModal);
$('#videoModal').addEventListener('click', e => { if (e.target.id === 'videoModal') closeVideoModal(); });

$('#recordingsList').addEventListener('click',async e=>{const play=e.target.dataset.play,protect=e.target.dataset.protect,upload=e.target.dataset.upload,del=e.target.dataset.delete;try{if(play){const modal=$('#videoModal'),player=$('#videoPlayer');$('#videoTitle').textContent=e.target.dataset.title||'Gravação';player.src=`/api/recordings/${play}/play`;modal.classList.add('open');modal.setAttribute('aria-hidden','false');return}if(protect){const item=state.recordings.find(i=>encodeURIComponent(i.id)===protect);await request(`/api/recordings/${protect}/protect`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({protected:!item.protected})});await loadRecordings();toast('Proteção atualizada.')}if(upload){await request(`/api/recordings/${upload}/upload`,{method:'POST'});toast('Envio adicionado à fila.')}if(del){if(!confirm(`Excluir a gravação "${e.target.dataset.name}"?`))return;await request(`/api/recordings/${del}`,{method:'DELETE'});state.recordings=state.recordings.filter(i=>encodeURIComponent(i.id)!==del);renderRecordings();renderTimeline();toast('Gravação excluída.')}}catch(err){toast(err.message)}});
$('#driveRecordingsList').addEventListener('click',async e=>{const play=e.target.dataset.drivePlay,del=e.target.dataset.driveDelete;try{if(play){const modal=$('#videoModal'),player=$('#videoPlayer');$('#videoTitle').textContent=e.target.dataset.title||'Google Drive';player.src=`/api/drive/recordings/${play}/play`;modal.classList.add('open');modal.setAttribute('aria-hidden','false');return}if(del){if(!confirm(`Excluir "${e.target.dataset.name}" do Google Drive?`))return;await request(`/api/drive/recordings/${del}`,{method:'DELETE'});state.driveRecordings=state.driveRecordings.filter(i=>encodeURIComponent(i.id)!==del);renderRecordings();renderTimeline();toast('Gravação excluída do Google Drive.')}}catch(err){toast(err.message)}});
$('#cameraGrid').addEventListener('click', async e => {
  const ptzBtn = e.target.closest('button[data-ptz]');
  const card = e.target.closest('.camera');
  if (ptzBtn && card?.dataset.camId) {
    try {
      await request(`/api/cameras/${encodeURIComponent(card.dataset.camId)}/ptz`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ direction: ptzBtn.dataset.ptz })
      });
    } catch (err) { toast(err.message); }
    return;
  }
  const btn = e.target.closest('button[data-action]');
  if (!btn) {
    if (card?.dataset.camId) selectTimelineCamera(card.dataset.camId);
    return;
  }
  const preview = btn.closest('.camera-preview');
  if (btn.dataset.action === 'fullscreen') {
    const grid = $('#cameraGrid');
    const card = btn.closest('.camera');
    const expanding = !card.classList.contains('expanded');
    $$('#cameraGrid .camera.expanded').forEach(el => el.classList.remove('expanded'));
    grid.classList.toggle('has-expanded', expanding);
    card.classList.toggle('expanded', expanding);
    btn.title = expanding ? 'Voltar para grade (Esc)' : 'Expandir câmera';
    btn.textContent = expanding ? '✕' : '⛶';
  } else if (btn.dataset.action === 'snapshot') {
    const img = preview.querySelector('.camera-stream');
    if (!img || !img.naturalWidth) return toast('Nenhuma imagem ao vivo disponível para captura.');
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    a.download = `${(btn.dataset.name || 'camera').replace(/\s+/g, '_')}_${stamp}.jpg`;
    a.href = canvas.toDataURL('image/jpeg', 0.92);
    a.click();
    toast('Imagem capturada.');
  }
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if ($('#videoModal')?.classList.contains('open')) { closeVideoModal(); return; }
  const expanded = $('#cameraGrid .camera.expanded');
  if (!expanded) return;
  expanded.classList.remove('expanded');
  $('#cameraGrid').classList.remove('has-expanded');
  const btn = expanded.querySelector('button[data-action="fullscreen"]');
  if (btn) { btn.title = 'Expandir câmera'; btn.textContent = '⛶'; }
});
function cameraConfigRow(cam = {}) {
  return `<div class="cam-cfg-row">
    <label>ID<input data-field="id" value="${cam.id || ''}" placeholder="C01"></label>
    <label>Nome<input data-field="name" value="${cam.name || ''}" placeholder="Frente"></label>
    <label>Modelo<input data-field="model" value="${cam.model || 'Tapo C200'}" placeholder="Tapo C320WS"></label>
    <label>IP<input data-field="ip" value="${cam.ip || ''}" placeholder="192.168.0.101"></label>
    <label>Resolução<input data-field="resolution" value="${cam.resolution || '1920 × 1080'}" placeholder="1920 × 1080"></label>
    <label>FPS<input data-field="fps" type="number" min="1" max="60" value="${cam.fps || 15}"></label>
    <label class="cam-cfg-check"><input data-field="ptz" type="checkbox" ${cam.ptz ? 'checked' : ''}> 360°</label>
    <label class="cam-cfg-check"><input data-field="enabled" type="checkbox" ${cam.enabled !== false ? 'checked' : ''}> Ativa</label>
    <button type="button" class="danger" data-remove-cam>Remover</button>
  </div>`;
}
async function loadCamerasConfig() {
  try {
    const cams = await request('/api/cameras');
    $('#camerasConfigList').innerHTML = cams.map(cameraConfigRow).join('');
  } catch (e) { toast(e.message); }
}
$('#addCameraBtn').addEventListener('click', () => {
  $('#camerasConfigList').insertAdjacentHTML('beforeend', cameraConfigRow({ enabled: true, fps: 15, model: 'Tapo C200', resolution: '1920 × 1080' }));
});
$('#camerasConfigList').addEventListener('click', e => {
  if (e.target.matches('[data-remove-cam]')) e.target.closest('.cam-cfg-row').remove();
});
$('#saveCamerasBtn').addEventListener('click', async () => {
  const rows = $$('#camerasConfigList .cam-cfg-row');
  const payload = rows.map(row => ({
    id: row.querySelector('[data-field="id"]').value.trim(),
    name: row.querySelector('[data-field="name"]').value.trim(),
    model: row.querySelector('[data-field="model"]').value.trim(),
    ip: row.querySelector('[data-field="ip"]').value.trim(),
    resolution: row.querySelector('[data-field="resolution"]').value.trim(),
    fps: Number(row.querySelector('[data-field="fps"]').value) || 15,
    ptz: row.querySelector('[data-field="ptz"]').checked,
    enabled: row.querySelector('[data-field="enabled"]').checked
  }));
  try {
    await request('/api/cameras', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    renderedKey = '';
    await loadStatus();
    toast('Câmeras salvas com sucesso.');
  } catch (e) { toast(e.message); }
});
$('#startAll').addEventListener('click',async()=>{try{await request('/api/recorders/start-all',{method:'POST'});toast('Gravações iniciadas.');loadStatus()}catch(e){toast(e.message)}}); $('#stopAll').addEventListener('click',async()=>{try{await request('/api/recorders/stop-all',{method:'POST'});toast('Gravações paradas.');loadStatus()}catch(e){toast(e.message)}});
function localDateStr(d = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function parseRecordingTime(item) {
  const m = item.name.match(/(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})/);
  if (m) return { date: m[1], hours: Number(m[2]), minutes: Number(m[3]), seconds: Number(m[4]), label: `${m[2]}:${m[3]}:${m[4]}` };
  const d = new Date(item.modifiedAt);
  const pad = n => String(n).padStart(2, '0');
  return { date: localDateStr(d), hours: d.getHours(), minutes: d.getMinutes(), seconds: d.getSeconds(), label: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` };
}
function updateTimelineNow() {
  const nowEl = $('#timelineNow');
  const dateInput = $('#timelineDate');
  if (!nowEl || !dateInput) return;
  const now = new Date();
  const isToday = dateInput.value === localDateStr(now);
  nowEl.style.display = isToday ? 'block' : 'none';
  if (isToday) {
    const pct = ((now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60) / 1440) * 100;
    nowEl.style.left = `${pct.toFixed(2)}%`;
  }
}
let selectedTimelineCamera = null;
function selectTimelineCamera(cameraId) {
  selectedTimelineCamera = cameraId;
  $$('#cameraGrid .camera').forEach(el => el.classList.toggle('selected', el.dataset.camId === cameraId));
  const cam = state.status?.cameras.find(c => c.id === cameraId);
  const titleEl = $('#timelineTitle');
  const allBtn = $('#timelineAllBtn');
  if (titleEl) titleEl.textContent = cam ? `Linha do tempo · ${cam.name}` : 'Linha do tempo · Todas';
  if (allBtn) allBtn.style.display = cameraId ? 'inline-block' : 'none';
  renderTimeline();
  const hasEvents = $$('#timelineEvents .timeline-event').length > 0;
  if (cameraId && hasEvents && timelineZoom === 1) {
    setTimelineZoom(4);
  } else if (!cameraId) {
    setTimelineZoom(1);
  } else {
    focusTimelineFirstEvent();
  }
}
function focusTimelineFirstEvent() {
  const scroll = $('#timelineScroll');
  if (!scroll || timelineZoom <= 1) return;
  const events = $$('#timelineEvents .timeline-event');
  const firstPct = events.length
    ? Math.min(...events.map(el => parseFloat(el.style.left))) / 100
    : null;
  const now = new Date();
  const isToday = $('#timelineDate')?.value === localDateStr(now);
  const focusPct = firstPct ?? (isToday ? (now.getHours() * 60 + now.getMinutes()) / 1440 : 0.5);
  scroll.scrollLeft = Math.max(0, scroll.scrollWidth * focusPct - scroll.clientWidth / 2);
}
function renderTimeline() {
  const container = $('#timelineEvents');
  const dateInput = $('#timelineDate');
  if (!container || !dateInput) return;
  const selected = dateInput.value;
  updateTimelineNow();
  const all = [
    ...state.recordings.map(r => ({ ...r, source: 'local' })),
    ...state.driveRecordings.map(r => ({ ...r, source: 'drive' }))
  ];
  const events = all
    .filter(item => !selectedTimelineCamera || item.cameraId === selectedTimelineCamera)
    .map(item => ({ item, time: parseRecordingTime(item) }))
    .filter(({ time }) => time.date === selected);
  container.innerHTML = events.map(({ item, time }) => {
    const left = ((time.hours * 60 + time.minutes + time.seconds / 60) / 1440) * 100;
    const url = item.source === 'drive'
      ? `/api/drive/recordings/${encodeURIComponent(item.id)}/play`
      : `/api/recordings/${encodeURIComponent(item.id)}/play`;
    const title = `${item.cameraId} — ${time.label} (${item.source === 'drive' ? 'Drive' : 'Local'})`;
    return `<span class="timeline-event" style="left:${left.toFixed(2)}%" data-url="${url}" data-title="${title}" title="${title}"></span>`;
  }).join('');
}
let timelineZoom = 1;
function renderTimelineHours() {
  const el = $('#timelineHours');
  if (!el) return;
  const stepMin = timelineZoom >= 24 ? 15 : (timelineZoom >= 4 ? 60 : 240);
  const pad = n => String(n).padStart(2, '0');
  const labels = [];
  for (let m = 0; m <= 1440; m += stepMin) {
    const h = Math.floor(m / 60), min = m % 60;
    labels.push(`<span>${pad(h)}:${pad(min)}</span>`);
  }
  el.innerHTML = labels.join('');
}
function setTimelineZoom(zoom) {
  timelineZoom = zoom;
  const track = $('#timelineTrack');
  if (track) track.style.width = `${zoom * 100}%`;
  $$('#timelineZoom .zoom-btn').forEach(b => b.classList.toggle('active', Number(b.dataset.zoom) === zoom));
  renderTimelineHours();
  focusTimelineFirstEvent();
}
$('#timelineAllBtn').addEventListener('click', () => selectTimelineCamera(null));
$('#timelineZoom').addEventListener('click', e => {
  const btn = e.target.closest('.zoom-btn');
  if (btn) setTimelineZoom(Number(btn.dataset.zoom));
});
$('#timelineScroll').addEventListener('wheel', e => {
  if (e.shiftKey) return;
  e.preventDefault();
  const levels = [1, 4, 24];
  const idx = levels.indexOf(timelineZoom);
  const next = e.deltaY < 0 ? Math.min(levels.length - 1, idx + 1) : Math.max(0, idx - 1);
  if (next !== idx) setTimelineZoom(levels[next]);
}, { passive: false });
$('#timelineDate').value = localDateStr();
renderTimelineHours();
$('#timelineDate').addEventListener('change', renderTimeline);
$('#timelineEvents').addEventListener('click', e => {
  const ev = e.target.closest('.timeline-event');
  if (!ev) return;
  const modal = $('#videoModal'), player = $('#videoPlayer');
  $('#videoTitle').textContent = ev.dataset.title || 'Gravação';
  player.src = ev.dataset.url;
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
});
function tick(){const now=new Date();$('#clock').textContent=now.toLocaleString('pt-BR',{dateStyle:'medium',timeStyle:'medium'});updateTimelineNow()}tick();setInterval(tick,1000);loadStatus();loadRecordings();setInterval(loadStatus,15000);
