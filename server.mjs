import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ROOT, loadConfig, getConfig, getPublicConfig, scrubSecrets } from './lib/config.mjs';
import { askBrain, askBrainStream, getActiveBrainId, switchBrain, resetBrainToBoot, getBrainSpec, setSelfInfoProvider } from './lib/brain.mjs';
import { reindexNotes, listMemories, addNote, searchNotes, deleteNote, getGraphData } from './lib/memory.mjs';
import { SIM_CSP, listSims, getSim, findSimByQuery, saveSim, deleteSim, buildSimWithBrain, editSimWithBrain, wrapSimHtml } from './lib/simlab.mjs';
import { fetchAllFeeds, loadFeedSources } from './lib/feeds.mjs';
import { listInvoices, createInvoice, sendTelegramMessage, INVOICES_DIR } from './lib/invoices.mjs';
import { runHandsAction, evaluateStopRules, NEVER_CLICK_WORDS } from './lib/hands.mjs';
import { getPiperStatus, synthesizeWithPiper, warmPiper } from './lib/piper.mjs';
import { searchGithubRepos, evaluateRepoForNova, listProposals, saveProposalDecision } from './lib/scout.mjs';
import { listProposals as listRunnerProposals, proposeCommand, denyProposal, approveAndRunProposal, cancelActiveCommand } from './lib/runner.mjs';
import { createPlan, executePlan } from './lib/planner.mjs';
import { getOpenskyStatus, setOpenskyAutoRun, launchOpenskyDesktop, runOpenskyTask, cancelOpenskyTask } from './lib/opensky.mjs';
import { listSkills, routeAndExecute } from './lib/skills.mjs';
import { loadPrefs, getPrefs, updatePrefs } from './lib/prefs.mjs';
import { listEditableFiles, listEvolveProposals, proposeSelfEdit, applyEvolveProposal, rejectEvolveProposal, rollbackEvolveProposal } from './lib/evolve.mjs';

loadConfig();
loadPrefs();
reindexNotes();
resetBrainToBoot();
setOpenskyAutoRun(getPrefs().openskyAutoRun);

// Give N.O.V.A. live, honest awareness of its own installed modules (including Opensky!).
setSelfInfoProvider(() => {
  const osSt = getOpenskyStatus();
  const skillNames = listSkills().map((s) => `${s.id} (${s.risk})`).join(', ');
  const openskyLine = osSt.cliInstalled || osSt.desktopInstalled
    ? `Opensky (saadkamal/opensky, open-source alternative to OpenAI Skydive for desktop mouse/keyboard/window control) IS installed and wired to your active FreeLLMAPI brain. CLI v${osSt.cliVersion || 'unknown'}: ${osSt.cliInstalled ? 'installed' : 'not installed'}; Desktop app: ${osSt.desktopInstalled ? 'installed' : 'not installed'}; Auto-Run from chat: ${osSt.autoRun ? 'ON' : 'OFF (asks approval in Opensky card)'}.`
    : 'Opensky (saadkamal/opensky, open-source Skydive alternative) is integrated as a bridge but not installed yet.';
  return [
    'Your real installed capabilities & live state (never deny these or claim you lack them):',
    `- Active skills: ${skillNames}.`,
    `- ${openskyLine}`,
    `- Memory Vault: ${listMemories().length} Markdown notes in notes/.`,
    `- Sealed Simulation Lab: ${listSims().length} saved simulations.`,
    `- Running on FreeLLMAPI multi-provider routing via N.O.V.A. desktop/web app (local server port ${getConfig().port || 4820}).`,
  ].join('\n');
});

const PUBLIC_DIR = path.join(ROOT, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
};

// Block direct HTTP access to any sensitive path or project internals.
const BLOCKED_PATH_RE = /(?:^|\/)(?:config(?:\.example)?\.json|\.env(?:\..*)?|package\.json|server\.mjs|lib|notes|data|models|nova-lab|extensions|invoices|hands\.py|piper_worker\.py|preflight\.mjs|compare\.mjs|\.git)(?:\/|$)/i;

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req, maxBytes = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0]);
  if (BLOCKED_PATH_RE.test(decoded)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
  }

  let rel = decoded === '/' ? '/index.html' : decoded;
  if (rel === '/sim') rel = '/sim.html';
  if (rel === '/puzzle') rel = '/puzzle.html';
  if (rel.endsWith('/')) rel += 'index.html';

  const full = path.resolve(PUBLIC_DIR, '.' + rel);
  if (!full.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
  }
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }

  const ext = path.extname(full).toLowerCase();
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
  };
  if (ext === '.html' || ext === '.js' || ext === '.mjs' || ext === '.css') {
    headers['Cache-Control'] = 'no-cache';
  }
  res.writeHead(200, headers);
  fs.createReadStream(full).pipe(res);
}

function nodeVersionSupportsGodsEye() {
  const [maj, min] = process.versions.node.split('.').map(Number);
  return maj > 24 || (maj === 24 && min >= 14);
}

async function handleApi(req, res, url) {
  const p = url.pathname;
  const method = req.method || 'GET';

  if (method === 'GET' && p === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      name: getConfig().assistant_name || 'N.O.V.A.',
      node: process.versions.node,
      activeBrain: getActiveBrainId(),
      bootBrain: getConfig().boot_brain,
      godsEyeNodeReady: nodeVersionSupportsGodsEye(),
    });
  }

  if (method === 'GET' && p === '/api/config') {
    return sendJson(res, 200, getPublicConfig(getActiveBrainId()));
  }

  if (method === 'GET' && p === '/api/brains') {
    return sendJson(res, 200, getPublicConfig(getActiveBrainId()));
  }

  if (method === 'POST' && p === '/api/brain/switch') {
    const body = await readBody(req);
    const result = switchBrain(body.brain || body.id || body.phrase || '');
    return sendJson(res, result.ok ? 200 : 404, result);
  }

  if (method === 'GET' && p === '/api/skills') {
    return sendJson(res, 200, { skills: listSkills() });
  }

  if (method === 'POST' && p === '/api/chat') {
    const body = await readBody(req);
    const prompt = String(body.prompt || body.message || '').trim();
    if (!prompt) return sendJson(res, 400, { ok: false, error: 'Prompt is empty.' });
    const history = Array.isArray(body.history)
      ? body.history.slice(-10).filter((m) => m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string')
      : [];
    if (body.directChat === true) {
      const messages = history.length ? [...history, { role: 'user', content: prompt }] : null;
      const reply = await askBrain({
        prompt,
        messages,
        brainId: body.brainId || null,
        toneOverride: typeof body.toneOverride === 'string' ? body.toneOverride.slice(0, 160) : '',
        maxTokens: Number(body.maxTokens) || 600,
      });
      return sendJson(res, reply.ok ? 200 : 502, reply);
    }
    const routed = await routeAndExecute({
      prompt,
      history,
      brainId: body.brainId || null,
      toneOverride: typeof body.toneOverride === 'string' ? body.toneOverride.slice(0, 160) : '',
    });
    return sendJson(res, routed.ok ? 200 : 502, routed);
  }

  // ONE Memory Door — writes real markdown in notes/captures/ and updates the live graph immediately.
  if (method === 'GET' && p === '/api/memory') {
    const q = url.searchParams.get('q') || '';
    const items = q ? searchNotes(q) : listMemories();
    return sendJson(res, 200, { memories: items, count: items.length });
  }

  if (method === 'POST' && p === '/api/remember') {
    const body = await readBody(req);
    try {
      const rec = addNote({
        text: body.text || body.content || '',
        title: body.title || '',
        category: body.category || 'memory',
        tags: Array.isArray(body.tags) ? body.tags : [],
        importance: body.importance || 4,
      });
      const all = listMemories();
      return sendJson(res, 201, { ok: true, memory: rec, memories: all, count: all.length });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: scrubSecrets(err.message) });
    }
  }

  if (method === 'DELETE' && p.startsWith('/api/memory/')) {
    const id = decodeURIComponent(p.slice('/api/memory/'.length));
    const ok = deleteNote(id);
    return sendJson(res, ok ? 200 : 404, { ok, memories: listMemories() });
  }

  if (method === 'GET' && p === '/api/graph') {
    return sendJson(res, 200, getGraphData());
  }

  if (method === 'GET' && p === '/api/vitals') {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedPct = Math.round(((totalMem - freeMem) / totalMem) * 100);
    const active = getBrainSpec(getActiveBrainId());
    return sendJson(res, 200, {
      platform: `${os.type()} ${os.release()}`,
      arch: os.arch(),
      node: process.versions.node,
      godsEyeNodeReady: nodeVersionSupportsGodsEye(),
      uptimeSec: Math.round(os.uptime()),
      processUptimeSec: Math.round(process.uptime()),
      cpuCores: os.cpus().length,
      ramUsedPct: usedPct,
      ramTotalGb: +(totalMem / 1073741824).toFixed(1),
      ramFreeGb: +(freeMem / 1073741824).toFixed(1),
      activeBrain: active ? { id: active.id, label: active.label, model: active.model } : null,
      memoryCount: listMemories().length,
      simCount: listSims().length,
      invoiceCount: listInvoices().length,
      piper: getPiperStatus(),
    });
  }

  // Optional local Piper J.A.R.V.I.S. TTS (returns 204/fallback flag when model not installed).
  if (method === 'POST' && p === '/api/tts') {
    const body = await readBody(req, 64 * 1024);
    const text = String(body.text || '').trim();
    if (!text) return sendJson(res, 400, { ok: false, error: 'Empty text' });
    const result = await synthesizeWithPiper(text);
    if (!result) return sendJson(res, 200, { ok: false, fallback: 'browser' });
    return sendJson(res, 200, { ok: true, ...result });
  }

  // Privacy-first one-shot Eyes: NEVER written to disk, NEVER logged, NEVER added to history.
  if (method === 'POST' && p === '/api/see') {
    const body = await readBody(req, 12 * 1024 * 1024);
    const imageDataUrl = String(body.imageDataUrl || '');
    if (!/^data:image\/(png|jpeg|webp);base64,/i.test(imageDataUrl)) {
      return sendJson(res, 400, { ok: false, error: 'Expected a base64 PNG/JPEG/WebP frame.' });
    }
    const prompt = String(body.prompt || 'Briefly tell me what is on this screen or camera frame in 2 crisp sentences.');
    const reply = await askBrain({
      prompt,
      imageDataUrl,
      brainId: body.brainId || null,
      includeMemory: false,
      maxTokens: 350,
    });
    return sendJson(res, reply.ok ? 200 : 502, { ...reply, ephemeral: true });
  }

  // Privacy-first one-shot Clipboard helper: max 6,000 chars, NEVER written to disk/history/notes.
  if (method === 'POST' && p === '/api/clip') {
    const body = await readBody(req, 64 * 1024);
    const text = String(body.text || '');
    const instruction = String(body.instruction || 'Clean up grammar and make this crisp and natural.');
    if (!text.trim()) return sendJson(res, 400, { ok: false, error: 'Clipboard text is empty.' });
    if (text.length > 6000) {
      return sendJson(res, 400, { ok: false, error: `Clipboard text is ${text.length} chars (max 6,000). Trim it first.` });
    }
    const reply = await askBrain({
      prompt: `Instruction: ${instruction}\n\nReturn ONLY the revised text, nothing else:\n\n${text}`,
      system: 'You are a precise text editor. Output ONLY the rewritten text with no preamble, quotes, or commentary.',
      brainId: body.brainId || null,
      includeMemory: false,
      maxTokens: 1200,
    });
    if (!reply.ok) return sendJson(res, 502, reply);
    return sendJson(res, 200, {
      ok: true,
      before: text,
      after: reply.text,
      model: reply.model,
      ms: reply.ms,
      ephemeral: true,
    });
  }

  // Sealed Simulation Lab APIs
  if (method === 'GET' && p === '/api/sims') {
    const q = url.searchParams.get('q') || '';
    if (q) {
      const match = findSimByQuery(q);
      return sendJson(res, 200, { match: match ? { id: match.id, title: match.title, model: match.model, updatedAt: match.updatedAt } : null, sims: listSims() });
    }
    return sendJson(res, 200, { sims: listSims() });
  }

  if (method === 'POST' && p === '/api/sims/build') {
    const body = await readBody(req);
    const prompt = String(body.prompt || '').trim();
    if (!prompt) return sendJson(res, 400, { ok: false, error: 'Simulation prompt is required.' });
    const out = await buildSimWithBrain({ prompt, title: body.title || '', brainId: body.brainId || null });
    return sendJson(res, out.ok ? 201 : 502, out);
  }

  if (method === 'POST' && p === '/api/sims/save') {
    const body = await readBody(req, 2 * 1024 * 1024);
    if (!body.html) return sendJson(res, 400, { ok: false, error: 'Missing simulation HTML.' });
    const saved = saveSim({
      id: body.id || null,
      title: body.title || 'Simulation',
      prompt: body.prompt || '',
      html: body.html,
      model: body.model || 'manual',
      thumb: body.thumb || '',
    });
    return sendJson(res, 201, { ok: true, sim: { id: saved.id, title: saved.title, model: saved.model, updatedAt: saved.updatedAt } });
  }

  if (method === 'POST' && p.startsWith('/api/sims/') && p.endsWith('/edit')) {
    const id = decodeURIComponent(p.slice('/api/sims/'.length, -'/edit'.length));
    const body = await readBody(req);
    const out = await editSimWithBrain({ id, instruction: String(body.instruction || ''), brainId: body.brainId || null });
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  if (method === 'DELETE' && p.startsWith('/api/sims/')) {
    const id = decodeURIComponent(p.slice('/api/sims/'.length));
    return sendJson(res, 200, { ok: deleteSim(id) });
  }

  // RSS/Atom headline-only briefing
  if (method === 'GET' && p === '/api/feeds') {
    const category = url.searchParams.get('category') || '';
    if (url.searchParams.get('list') === '1') {
      return sendJson(res, 200, { sources: loadFeedSources() });
    }
    const data = await fetchAllFeeds({ category });
    return sendJson(res, 200, data);
  }

  // Local PDF Invoice Engine + Ledger
  if (method === 'GET' && p === '/api/invoices') {
    return sendJson(res, 200, { invoices: listInvoices() });
  }

  if (method === 'POST' && p === '/api/invoices') {
    const body = await readBody(req);
    const inv = await createInvoice({
      client: body.client,
      sender: body.sender,
      currency: body.currency || 'USD',
      items: Array.isArray(body.items) ? body.items : [],
      taxRate: body.taxRate || 0,
      discount: body.discount || 0,
      notes: body.notes || '',
      renderPdf: body.renderPdf !== false,
    });
    return sendJson(res, 201, { ok: true, invoice: inv });
  }

  if (method === 'POST' && p === '/api/telegram/send') {
    const body = await readBody(req);
    const out = await sendTelegramMessage(body.text || '', body.chatId || '');
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  // Careful-driver Hands API (fake mode by default unless explicitly enabled in config.json)
  if (method === 'GET' && p === '/api/hands/policy') {
    return sendJson(res, 200, {
      enabled: Boolean(getConfig().hands?.enabled),
      fake_mode: getConfig().hands?.fake_mode !== false,
      max_steps: getConfig().hands?.max_steps || 12,
      max_seconds: getConfig().hands?.max_seconds || 90,
      mouse_abort_px: getConfig().hands?.mouse_abort_px || 90,
      never_click: NEVER_CLICK_WORDS,
    });
  }

  if (method === 'POST' && p === '/api/hands/action') {
    const body = await readBody(req);
    const gate = evaluateStopRules({
      stopRequested: Boolean(body.stopRequested),
      mouseDriftPx: Number(body.mouseDriftPx) || 0,
      step: Number(body.step) || 0,
      elapsedSec: Number(body.elapsedSec) || 0,
      consecutiveErrors: Number(body.consecutiveErrors) || 0,
      maxSteps: getConfig().hands?.max_steps || 12,
      maxSeconds: getConfig().hands?.max_seconds || 90,
      mouseAbortPx: getConfig().hands?.mouse_abort_px || 90,
      targetLabel: body.label || body.text || '',
    });
    if (gate.stop) {
      return sendJson(res, 403, { ok: false, blocked: true, error: gate.reason });
    }
    const out = await runHandsAction(body, { fakeMode: body.fake === true ? true : null });
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  // GitHub Repo Scout (read-only discovery + explicit user approval queue; never auto-installs code)
  if (method === 'GET' && p === '/api/scout') {
    const q = url.searchParams.get('q') || 'local ai voice assistant';
    const limit = Number(url.searchParams.get('limit')) || 8;
    const data = await searchGithubRepos({ query: q, limit });
    return sendJson(res, data.ok ? 200 : 502, data);
  }

  if (method === 'GET' && p === '/api/scout/proposals') {
    return sendJson(res, 200, { proposals: listProposals() });
  }

  if (method === 'POST' && p === '/api/scout/evaluate') {
    const body = await readBody(req);
    const out = await evaluateRepoForNova(body.repo || body, body.brainId || null);
    return sendJson(res, 200, out);
  }

  if (method === 'POST' && p === '/api/scout/proposals') {
    const body = await readBody(req);
    const out = saveProposalDecision(body);
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  // Approval-Gated Command & Package Runner (sandboxed to extensions/, shell: false, explicit approval required)
  if (method === 'GET' && p === '/api/runner') {
    return sendJson(res, 200, { proposals: listRunnerProposals() });
  }

  if (method === 'POST' && p === '/api/runner/propose') {
    const body = await readBody(req);
    const out = proposeCommand({
      title: body.title || '',
      workspace: body.workspace || 'sandbox',
      bin: body.bin || '',
      args: Array.isArray(body.args) ? body.args : [],
      reason: body.reason || '',
    });
    return sendJson(res, out.ok ? 201 : 400, out);
  }

  if (method === 'POST' && p === '/api/runner/approve') {
    const body = await readBody(req);
    if (body.approved !== true) {
      return sendJson(res, 403, { ok: false, error: 'Explicit approval flag required.' });
    }
    const out = await approveAndRunProposal(String(body.id || ''));
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  if (method === 'POST' && p === '/api/runner/deny') {
    const body = await readBody(req);
    const out = denyProposal(String(body.id || ''));
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  if (method === 'POST' && p === '/api/runner/cancel') {
    const out = cancelActiveCommand();
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  // Lightweight N.O.V.A. Task Loop Planner (max 5 steps; never auto-executes installs/commands)
  if (method === 'POST' && p === '/api/planner/plan') {
    const body = await readBody(req);
    const out = await createPlan(body.goal || '', body.brainId || null);
    return sendJson(res, out.ok ? 200 : 502, out);
  }

  if (method === 'POST' && p === '/api/planner/run') {
    const body = await readBody(req);
    const out = await executePlan({ goal: body.goal || '', steps: body.steps || [], brainId: body.brainId || null });
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  // Opensky (saadkamal/opensky, MIT) open-source Skydive alternative bridge
  if (method === 'GET' && p === '/api/opensky') {
    return sendJson(res, 200, getOpenskyStatus());
  }

  if (method === 'GET' && p === '/api/prefs') {
    return sendJson(res, 200, getPrefs());
  }

  if (method === 'POST' && p === '/api/prefs') {
    const body = await readBody(req);
    const prefs = updatePrefs(body || {});
    if (typeof body.openskyAutoRun === 'boolean') setOpenskyAutoRun(prefs.openskyAutoRun);
    return sendJson(res, 200, { ok: true, prefs });
  }

  // True SSE streaming chat endpoint (falls back to tool router when message needs a tool!)
  if (method === 'POST' && p === '/api/chat/stream') {
    const body = await readBody(req);
    const prompt = String(body.prompt || body.message || '').trim();
    if (!prompt) return sendJson(res, 400, { ok: false, error: 'Prompt is empty.' });
    const history = Array.isArray(body.history)
      ? body.history.slice(-10).filter((m) => m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string')
      : [];
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Content-Type-Options': 'nosniff',
    });
    const emit = (obj) => {
      try { res.write(`data: ${JSON.stringify(obj)}\n\n`); } catch {}
    };
    const messages = history.length ? [...history, { role: 'user', content: prompt }] : null;
    const out = await askBrainStream({
      prompt,
      messages,
      brainId: body.brainId || null,
      toneOverride: typeof body.toneOverride === 'string' ? body.toneOverride.slice(0, 160) : '',
      onDelta: (delta) => emit({ type: 'delta', delta }),
    });
    emit({ type: 'done', ...out });
    return res.end();
  }

  // Self-Evolve Studio (approval-gated code improver with automatic backup + preflight auto-rollback)
  if (method === 'GET' && p === '/api/evolve') {
    return sendJson(res, 200, { files: listEditableFiles(), proposals: listEvolveProposals() });
  }

  if (method === 'POST' && p === '/api/evolve/propose') {
    const body = await readBody(req);
    const out = await proposeSelfEdit({
      file: body.file || '',
      goal: body.goal || '',
      brainId: body.brainId || null,
      lastError: body.lastError || '',
    });
    return sendJson(res, out.ok ? 201 : 400, out);
  }

  if (method === 'POST' && p === '/api/evolve/apply') {
    const body = await readBody(req);
    if (body.approved !== true) {
      return sendJson(res, 403, { ok: false, error: 'Explicit approval flag required before modifying code.' });
    }
    const out = await applyEvolveProposal(String(body.id || ''), { runVerify: body.runVerify !== false });
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  if (method === 'POST' && p === '/api/evolve/reject') {
    const body = await readBody(req);
    const out = rejectEvolveProposal(String(body.id || ''));
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  if (method === 'POST' && p === '/api/evolve/rollback') {
    const body = await readBody(req);
    const out = rollbackEvolveProposal(String(body.id || ''));
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  if (method === 'POST' && p === '/api/opensky/mode') {
    const body = await readBody(req);
    const autoRun = setOpenskyAutoRun(body.autoRun);
    updatePrefs({ openskyAutoRun: autoRun });
    return sendJson(res, 200, { ok: true, autoRun });
  }

  if (method === 'POST' && p === '/api/opensky/launch') {
    const out = launchOpenskyDesktop();
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  if (method === 'POST' && p === '/api/opensky/run') {
    const body = await readBody(req);
    if (body.approved !== true) {
      return sendJson(res, 403, { ok: false, error: 'Explicit approval required before Opensky controls the desktop.' });
    }
    const out = await runOpenskyTask(body.request || body.prompt || '');
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  if (method === 'POST' && p === '/api/opensky/cancel') {
    const out = cancelOpenskyTask();
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  // Side-by-side brain comparison scoreboard
  if (method === 'POST' && p === '/api/compare') {
    const body = await readBody(req);
    const prompt = String(body.prompt || '').trim();
    const a = body.brainA || getActiveBrainId();
    const b = body.brainB || Object.keys(getConfig().brains || {}).find((k) => k !== a) || a;
    if (!prompt) return sendJson(res, 400, { ok: false, error: 'Comparison prompt is required.' });
    const [resA, resB] = await Promise.all([
      askBrain({ prompt, brainId: a, includeMemory: false, maxTokens: 450 }),
      askBrain({ prompt, brainId: b, includeMemory: false, maxTokens: 450 }),
    ]);
    return sendJson(res, 200, { ok: true, prompt, results: [resA, resB] });
  }

  return sendJson(res, 404, { ok: false, error: `Unknown API route: ${method} ${p}` });
}

export function createJarvisServer() {
  return http.createServer(async (req, res) => {
    try {
      const host = req.headers.host || '127.0.0.1';
      const url = new URL(req.url || '/', `http://${host}`);

      if (url.pathname.startsWith('/api/')) {
        return await handleApi(req, res, url);
      }

      // Sealed simulation iframe endpoint with strict CSP HTTP header
      if (url.pathname.startsWith('/sim/frame/')) {
        const id = decodeURIComponent(url.pathname.slice('/sim/frame/'.length));
        const sim = getSim(id);
        if (!sim) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end('Simulation not found');
        }
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': SIM_CSP,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        });
        return res.end(wrapSimHtml(sim.html));
      }

      // Controlled local invoice viewer (strict sandbox CSP so nothing executes)
      if (url.pathname.startsWith('/invoice-view/')) {
        const name = path.basename(decodeURIComponent(url.pathname.slice('/invoice-view/'.length)));
        if (!/^INV-\d{4}-\d+\.(html|pdf)$/i.test(name)) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end('Forbidden');
        }
        const full = path.join(INVOICES_DIR, name);
        if (!fs.existsSync(full)) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end('Invoice not found');
        }
        const isPdf = name.toLowerCase().endsWith('.pdf');
        res.writeHead(200, {
          'Content-Type': isPdf ? 'application/pdf' : 'text/html; charset=utf-8',
          'Content-Security-Policy': isPdf ? '' : "default-src 'none'; style-src 'unsafe-inline';",
          'X-Content-Type-Options': 'nosniff',
        });
        return fs.createReadStream(full).pipe(res);
      }

      return serveStatic(req, res, url.pathname);
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: scrubSecrets(err?.message || 'Internal server error') });
    }
  });
}

// Direct CLI launch
const isDirect = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
if (isDirect) {
  const cfg = getConfig();
  const port = Number(cfg.port) || 4820;
  const server = createJarvisServer();
  server.listen(port, '127.0.0.1', () => {
    const active = getBrainSpec(getActiveBrainId());
    console.log(`\n  N.O.V.A. online (Neural Operations & Virtual Assistant)`);
    console.log(`  URL:          http://127.0.0.1:${port}`);
    console.log(`  Boot Brain:   ${active?.label || 'none'} (${active?.model || 'n/a'})`);
    console.log(`  Memories:     ${listMemories().length} notes indexed`);
    console.log(`  Piper Voice:  ${getPiperStatus().modelPresent ? 'local model detected (warming)' : 'browser UK fallback (optional model not installed)'}`);
    console.log(`  God's Eye:    Node ${process.versions.node}${nodeVersionSupportsGodsEye() ? ' (ready)' : ' (requires Node >= 24.14 for optional external viewer)'}\n`);
    warmPiper();
  });
}
