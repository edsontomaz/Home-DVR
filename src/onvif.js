import crypto from 'node:crypto';

function wsHeader(user, pass, action, to) {
  const nonce = crypto.randomBytes(16);
  const created = new Date().toISOString();
  const digest = crypto.createHash('sha1')
    .update(Buffer.concat([nonce, Buffer.from(created), Buffer.from(pass)]))
    .digest('base64');
  return `<s:Header xmlns:wsa="http://www.w3.org/2005/08/addressing"><wsa:Action s:mustUnderstand="1">${action}</wsa:Action><wsa:To s:mustUnderstand="1">${to}</wsa:To><Security s:mustUnderstand="1" xmlns="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd"><UsernameToken><Username>${user}</Username><Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest">${digest}</Password><Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">${nonce.toString('base64')}</Nonce><Created xmlns="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">${created}</Created></UsernameToken></Security></s:Header>`;
}

async function soapPost(url, action, body, timeoutMs = 15000) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': `application/soap+xml; charset=utf-8; action="${action}"` },
    body,
    signal: AbortSignal.timeout(timeoutMs)
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`ONVIF HTTP ${res.status}`);
  return text;
}

function parseMotionEvents(xml) {
  const events = [];
  const itemRegex = /<[^>]*SimpleItem\b([^>]*)\/?>/gi;
  let match;
  while ((match = itemRegex.exec(xml)) !== null) {
    const attrs = match[1];
    const name = (attrs.match(/\bName="([^"]+)"/i) || [])[1] || '';
    const val = (attrs.match(/\bValue="([^"]+)"/i) || [])[1] || '';
    if (/^(IsMotion|Motion|State|LogicalState|IsPeople|IsPerson|IsVehicle|IsTamper)$/i.test(name)) {
      if (/^(true|1)$/i.test(val)) events.push(true);
      else if (/^(false|0)$/i.test(val)) events.push(false);
    }
  }
  return events;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export class MotionWatcher {
  constructor(settings, cameras, recorder) {
    this.settings = settings;
    this.cameras = cameras;
    this.recorder = recorder;
    this.running = false;
    this.states = new Map();
    this.stopTimers = new Map();
  }

  startAll() {
    if (this.running) return;
    this.running = true;
    for (const camera of this.cameras.filter(c => c.enabled)) {
      this.states.set(camera.id, { watching: true, motion: false, lastMotionAt: null, error: null });
      this.#watchCamera(camera);
    }
  }

  stopAll() {
    this.running = false;
    for (const timer of this.stopTimers.values()) clearTimeout(timer);
    this.stopTimers.clear();
  }

  state(cameraId) {
    return this.states.get(cameraId) || { watching: false, motion: false, lastMotionAt: null, error: null };
  }

  #handleMotion(camera, active) {
    const info = this.states.get(camera.id) || { watching: true, motion: false, lastMotionAt: null, error: null };
    info.motion = active;
    if (active) {
      info.lastMotionAt = new Date().toISOString();
      const pending = this.stopTimers.get(camera.id);
      if (pending) {
        clearTimeout(pending);
        this.stopTimers.delete(camera.id);
      }
      if (!this.recorder.state(camera.id).recording) {
        console.log(`[ONVIF] Movimento detectado em ${camera.id} — iniciando gravação.`);
        try { this.recorder.start(camera.id); } catch (err) { info.error = err.message; }
      }
    } else if (this.recorder.state(camera.id).recording && !this.stopTimers.has(camera.id)) {
      const waitMs = Math.max(5, this.settings.motionPostSeconds || 20) * 1000;
      const timer = setTimeout(() => {
        this.stopTimers.delete(camera.id);
        if (!this.states.get(camera.id)?.motion) {
          console.log(`[ONVIF] Sem movimento em ${camera.id} — parando gravação.`);
          this.recorder.stop(camera.id);
        }
      }, waitMs);
      this.stopTimers.set(camera.id, timer);
    }
    this.states.set(camera.id, info);
  }

  async #watchCamera(camera) {
    const svcUrl = `http://${camera.ip}:2020/onvif/service`;
    const subAction = 'http://www.onvif.org/ver10/events/wsdl/EventPortType/CreatePullPointSubscriptionRequest';
    const pullAction = 'http://www.onvif.org/ver10/events/wsdl/PullPointSubscription/PullMessagesRequest';
    while (this.running) {
      const info = this.states.get(camera.id);
      try {
        const subXml = `<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:tev="http://www.onvif.org/ver10/events/wsdl">${wsHeader(this.settings.user, this.settings.password, subAction, svcUrl)}<s:Body><tev:CreatePullPointSubscription><tev:InitialTerminationTime>PT60S</tev:InitialTerminationTime></tev:CreatePullPointSubscription></s:Body></s:Envelope>`;
        const subResp = await soapPost(svcUrl, subAction, subXml, 8000);
        const subUrl = (subResp.match(/<[^>]*Address[^>]*>([^<]+)<\/[^>]*Address>/i) || [])[1];
        if (!subUrl) throw new Error('Endereço PullPoint não retornado.');
        if (info.error !== null || !info.connected) {
          console.log(`[ONVIF] Monitorando movimento em ${camera.id} (${camera.ip}).`);
          info.connected = true;
        }
        info.error = null;

        while (this.running) {
          const pullXml = `<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:tev="http://www.onvif.org/ver10/events/wsdl">${wsHeader(this.settings.user, this.settings.password, pullAction, subUrl)}<s:Body><tev:PullMessages><tev:Timeout>PT10S</tev:Timeout><tev:MessageLimit>10</tev:MessageLimit></tev:PullMessages></s:Body></s:Envelope>`;
          const pullResp = await soapPost(subUrl, pullAction, pullXml, 15000);
          const motionEvents = parseMotionEvents(pullResp);
          if (motionEvents.length) {
            for (const active of motionEvents) this.#handleMotion(camera, active);
          } else if (/<[^>]*NotificationMessage\b/i.test(pullResp)) {
            const snippet = pullResp.match(/<[^>]*SimpleItem\b[^>]*>/gi)?.join(' ') || '';
            if (snippet) console.log(`[ONVIF ${camera.id}] Evento recebido:`, snippet);
          }
        }
      } catch (err) {
        if (info) { info.error = err.message; info.connected = false; }
        await sleep(5000);
      }
    }
  }
}
