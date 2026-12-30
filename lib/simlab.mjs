import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT } from './config.mjs';
import { askBrain } from './brain.mjs';

export const LAB_DIR = path.join(ROOT, 'nova-lab');

// Strict sandbox CSP: sealed simulations cannot touch network, parent, cookies, or disk.
export const SIM_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

function ensureLab() {
  fs.mkdirSync(LAB_DIR, { recursive: true });
}

function slug(s) {
  return String(s || 'sim')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'sim';
}

function simPath(id) {
  const safe = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(LAB_DIR, `${safe}.json`);
}

export function listSims() {
  ensureLab();
  const out = [];
  for (const f of fs.readdirSync(LAB_DIR)) {
    if (!f.endsWith('.json')) continue;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(LAB_DIR, f), 'utf8'));
      out.push({
        id: data.id,
        title: data.title,
        prompt: data.prompt,
        model: data.model,
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
        thumb: data.thumb || '',
      });
    } catch {
      // skip corrupt file
    }
  }
  return out.sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
}

export function getSim(id) {
  const p = simPath(id);
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

export function findSimByQuery(query) {
  const q = String(query || '').toLowerCase().trim();
  const all = listSims();
  if (!all.length) return null;
  if (/(previous|last|recent)/i.test(q)) return getSim(all[0].id);
  const terms = q.split(/\s+/).filter((t) => t.length > 2);
  let best = null;
  let bestScore = 0;
  for (const s of all) {
    const hay = `${s.title} ${s.prompt}`.toLowerCase();
    let score = 0;
    for (const t of terms) if (hay.includes(t)) score += 1;
    if (score > bestScore) { bestScore = score; best = s; }
  }
  return bestScore > 0 ? getSim(best.id) : null;
}

export function saveSim({ id = null, title, prompt, html, model = 'manual', thumb = '' }) {
  ensureLab();
  const now = new Date().toISOString();
  const existing = id ? getSim(id) : null;
  const finalId = existing?.id || `${slug(title)}-${crypto.randomBytes(3).toString('hex')}`;
  const rec = {
    id: finalId,
    title: String(title || 'Simulation').slice(0, 80),
    prompt: String(prompt || ''),
    html: String(html || ''),
    model: String(model || 'unknown'),
    thumb: thumb && /^data:image\/(png|jpeg|webp);base64,/i.test(thumb) ? thumb : (existing?.thumb || ''),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  fs.writeFileSync(simPath(finalId), JSON.stringify(rec, null, 2), 'utf8');
  return rec;
}

export function deleteSim(id) {
  const p = simPath(id);
  if (fs.existsSync(p)) {
    fs.unlinkSync(p);
    return true;
  }
  return false;
}

export function applyValidatedEdits(source, edits) {
  let html = String(source || '');
  if (!Array.isArray(edits) || !edits.length) {
    return { ok: false, error: 'No edits provided.' };
  }
  for (let i = 0; i < edits.length; i++) {
    const e = edits[i];
    if (!e || typeof e.find !== 'string' || typeof e.replace !== 'string' || !e.find) {
      return { ok: false, error: `Edit #${i + 1} is missing valid find/replace strings.` };
    }
    const idx = html.indexOf(e.find);
    if (idx === -1) {
      return { ok: false, error: `Edit #${i + 1} target text not found in simulation.` };
    }
    if (html.indexOf(e.find, idx + 1) !== -1) {
      return { ok: false, error: `Edit #${i + 1} target text matched multiple locations.` };
    }
    html = html.slice(0, idx) + e.replace + html.slice(idx + e.find.length);
  }
  return { ok: true, html };
}

function extractHtmlFromReply(text) {
  const fenced = text.match(/```html\s*([\s\S]*?)```/i) || text.match(/```\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  if (/<html|<!doctype|<canvas|<svg/i.test(body)) return body.trim();
  return null;
}

const SIM_SYSTEM = [
  'You build self-contained, single-file HTML5 interactive simulations for a STRICT sandboxed iframe.',
  'Hard rules:',
  '- ZERO external scripts, CDNs, fonts, fetch, WebSocket, or images (connect-src is none).',
  '- Pure inline HTML + CSS + Canvas2D/SVG/vanilla JS only.',
  '- Crisp dark obsidian palette (#090a0d background, #22d3ee / #ff5a36 / #34d399 accents).',
  '- Use window.SIM if present: window.SIM.ready(), window.SIM.caption(text), window.SIM.readout(label, val).',
  '- Include smooth animation + clean interactive sliders/buttons inside the simulation.',
  '- Return ONLY the complete HTML file wrapped in ```html ... ```.',
].join('\n');

export async function buildSimWithBrain({ prompt, title = '', brainId = null }) {
  const res = await askBrain({
    prompt: `Build an interactive simulation for: ${prompt}`,
    brainId,
    system: SIM_SYSTEM,
    temperature: 0.45,
    maxTokens: 3200,
    timeoutMs: 60000,
    includeMemory: false,
  });
  if (!res.ok) return { ok: false, error: res.error, model: res.model };
  const html = extractHtmlFromReply(res.text);
  if (!html) return { ok: false, error: 'The model did not return a valid single-file HTML simulation.', model: res.model };
  const saved = saveSim({
    title: title || prompt.slice(0, 52),
    prompt,
    html,
    model: res.model,
  });
  return { ok: true, sim: saved, model: res.model, ms: res.ms };
}

export async function editSimWithBrain({ id, instruction, brainId = null }) {
  const existing = getSim(id);
  if (!existing) return { ok: false, error: 'Simulation not found.' };
  const res = await askBrain({
    prompt: [
      `Modify this simulation according to: ${instruction}`,
      'Return a JSON array of exact find/replace edits: [{"find":"...","replace":"..."}].',
      'Current HTML:',
      existing.html,
    ].join('\n\n'),
    brainId,
    system: 'You output ONLY a strict JSON array of {"find":"...","replace":"..."} edits with unique find strings.',
    temperature: 0.25,
    maxTokens: 1800,
    timeoutMs: 45000,
    includeMemory: false,
  });
  if (!res.ok) return { ok: false, error: res.error, model: res.model };
  const jsonText = res.text.replace(/^```json\s*/i, '').replace(/```$/, '').trim();
  let edits;
  try { edits = JSON.parse(jsonText); } catch {
    return { ok: false, error: 'Model returned invalid edit JSON.', model: res.model };
  }
  const applied = applyValidatedEdits(existing.html, edits);
  if (!applied.ok) return { ok: false, error: applied.error, model: res.model };
  const saved = saveSim({
    id: existing.id,
    title: existing.title,
    prompt: `${existing.prompt} | ${instruction}`,
    html: applied.html,
    model: res.model,
  });
  return { ok: true, sim: saved, model: res.model, ms: res.ms };
}

// Wrap simulation HTML with CSP + lightweight window.SIM bridge so it works cleanly inside /sim.
export function wrapSimHtml(rawHtml) {
  const bridge = `<script>
(function(){
  const post = (type, payload) => { try { parent.postMessage({ simEvent: type, ...payload }, '*'); } catch {} };
  window.SIM = window.SIM || {
    ready: () => post('ready', {}),
    caption: (text) => post('caption', { text: String(text || '') }),
    readout: (label, value) => post('readout', { label: String(label || ''), value: String(value ?? '') }),
    thumb: (dataUrl) => post('thumb', { dataUrl: String(dataUrl || '') }),
  };
  window.addEventListener('error', (e) => post('error', { message: e.message || 'Runtime error' }));
})();
</script>`;
  const meta = `<meta http-equiv="Content-Security-Policy" content="${SIM_CSP}">`;
  const src = String(rawHtml || '');
  if (/<head[^>]*>/i.test(src)) {
    return src.replace(/<head[^>]*>/i, (m) => `${m}\n${meta}\n${bridge}\n`);
  }
  return `<!doctype html><html><head><meta charset="utf-8">${meta}${bridge}</head><body>${src}</body></html>`;
}
