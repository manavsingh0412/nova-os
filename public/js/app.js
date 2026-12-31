/**
 * Main N.O.V.A. Client Orchestrator.
 * - Single ask(text) entry point: interrupts -> deterministic routes -> askBrain().
 * - Keeps Neural Orb and Humanoid Sentinel synced with state, palette, energy, and LIVE Memory Orbs.
 * - ZERO keyboard shortcuts.
 */
import { speak, cut, setSpeechCallbacks, setMuted, isMuted, setDspEnabled, FINISH_MS } from './speech.js';
import { matchRoute, isInterrupt } from './routes.js';
import { inspectScreen, inspectCamera } from './eyes.js';
import {
  closeCard, undoClipboard, showMemoryCard,
  showClipboardCard, showFeedsCard, showInvoicesCard, showCompareCard,
  showHandsCard, showVitalsCard, showHelpCard, showScoutCard, showRunnerCard, showPlannerCard, showOpenskyCard, showEvolveCard, esc,
  showOpenskyTaskCard, showRunnerApprovalCard, showEvolveApprovalCard, showToolResultCard,
} from './cards.js';
import { startGestures, stopGestures } from './gestures.js';

const stageFrame = document.getElementById('stageFrame');
const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');
const modelText = document.getElementById('modelText');
const captionStrip = document.getElementById('captionStrip');
const menuDrawer = document.getElementById('menuDrawer');
const feedDrawer = document.getElementById('feedDrawer');
const feedList = document.getElementById('feedList');
const promptInput = document.getElementById('promptInput');
const micBtn = document.getElementById('micBtn');
const stopBtn = document.getElementById('stopBtn');
const gestureBtn = document.getElementById('gestureBtn');
const brainSelect = document.getElementById('brainSelect');
const brainHint = document.getElementById('brainHint');
const dspToggleBtn = document.getElementById('dspToggleBtn');
const muteToggleBtn = document.getElementById('muteToggleBtn');
const openskyAutoBtn = document.getElementById('openskyAutoBtn');
const projectorBtn = document.getElementById('projectorBtn');
let _openskyAuto = false;
let _projectorMode = false;
let _hudIdleTimer = null;

function savePref(patch) {
  fetch('/api/prefs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  }).catch(() => {});
}

function applyProjectorMode(on) {
  _projectorMode = Boolean(on);
  document.body.classList.toggle('projector-mode', _projectorMode);
  if (projectorBtn) projectorBtn.textContent = `Projector Mode: ${_projectorMode ? 'ON' : 'OFF'}`;
  if (!_projectorMode) {
    document.body.classList.remove('hud-dim');
    clearTimeout(_hudIdleTimer);
  } else {
    bumpHudIdle();
  }
}

function bumpHudIdle() {
  if (!_projectorMode) return;
  document.body.classList.remove('hud-dim');
  clearTimeout(_hudIdleTimer);
  _hudIdleTimer = setTimeout(() => {
    if (_projectorMode && !menuDrawer.classList.contains('open') && !feedDrawer.classList.contains('open')) {
      document.body.classList.add('hud-dim');
    }
  }, 6000);
}
addEventListener('pointermove', bumpHudIdle, { passive: true });

const FILLER_THINK = ['Hold on, checking on that.', 'Give me a second.', 'One sec, let me think.'];
const FILLER_TOOL = ['Yo, hold up — let me check.', 'On it, pulling that up.', 'Give me one sec, checking now.'];
const FILLER_OPENSKY = ['On it — firing up Opensky. Hands off the mouse for a sec.', 'Got it, running that with Opensky now.'];
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

let _config = null;
let _stage = 'orb';
let _palette = 'jarvis';
let _memories = [];
let _history = [];
let _dspOn = true;
let _captionTimer = null;
let _recognition = null;
let _micActive = false;
let _speechBuf = '';
let _finishTimer = null;

function postStage(msg) {
  try { stageFrame.contentWindow?.postMessage(msg, location.origin); } catch {}
}

function setStatus(state, label = null, energy = 0) {
  statusDot.className = `status-dot ${state}`;
  statusText.textContent = (label || state).toUpperCase();
  stopBtn.hidden = state !== 'speaking';
  postStage({ state, energy });
}

function setModelReceipt(text) {
  modelText.textContent = text || 'ready';
}

function showCaption(text, ms = 6500) {
  clearTimeout(_captionTimer);
  captionStrip.textContent = text;
  captionStrip.classList.add('show');
  _captionTimer = setTimeout(() => captionStrip.classList.remove('show'), ms);
}

function appendFeed(role, text, meta = '') {
  const div = document.createElement('div');
  div.className = `feed-msg ${role}`;
  div.innerHTML = `<div class="feed-meta"><span>${role.toUpperCase()}</span><span>${esc(meta)}</span></div><div>${esc(text)}</div>`;
  feedList.prepend(div);
  while (feedList.children.length > 60) feedList.lastElementChild.remove();
}

function reply(text, { model = '', ms = null, skill = '', error = false } = {}) {
  const meta = [skill, model, ms !== null ? `${ms} ms` : ''].filter(Boolean).join(' · ');
  if (model) setModelReceipt(meta || model);
  appendFeed(error ? 'error' : 'assistant', text, meta);
  showCaption(text);
  postStage({ thought: text.slice(0, 140) });
  if (!error) speak(text);
}

function switchStage(next, persist = true) {
  _stage = next === 'sentinel' ? 'sentinel' : 'orb';
  stageFrame.src = _stage === 'sentinel' ? '/sentinel/index.html' : '/orb/index.html';
  document.querySelectorAll('[data-stage]').forEach((b) => b.classList.toggle('active', b.dataset.stage === _stage));
  stageFrame.addEventListener('load', () => {
    postStage({ palette: _palette, memories: _memories, state: 'idle' });
  }, { once: true });
  if (persist) savePref({ stage: _stage });
}

function switchPalette(pal, persist = true) {
  _palette = pal === 'ultron' ? 'ultron' : 'jarvis';
  document.body.classList.toggle('pal-ultron', _palette === 'ultron');
  document.body.classList.toggle('pal-jarvis', _palette === 'jarvis');
  document.querySelectorAll('[data-pal]').forEach((b) => b.classList.toggle('active', b.dataset.pal === _palette));
  postStage({ palette: _palette });
  if (persist) savePref({ palette: _palette });
}

async function refreshConfig() {
  const res = await fetch('/api/config');
  _config = await res.json();
  brainSelect.innerHTML = (_config.brains || []).map((b) =>
    `<option value="${esc(b.id)}" ${b.id === _config.active_brain ? 'selected' : ''}>${esc(b.label)} ${b.configured ? '●' : '(key needed)'}</option>`
  ).join('');
  const active = (_config.brains || []).find((b) => b.id === _config.active_brain);
  brainHint.textContent = active
    ? `Model: ${active.model} · Host: ${active.base_host || 'local'} · ${_config.has_config_file ? 'config.json loaded' : 'using config.example.json'}`
    : '';
  setModelReceipt(active ? active.model : 'no brain');
  _dspOn = _config.voice?.dsp_enabled !== false;
  setDspEnabled(_dspOn);
  dspToggleBtn.textContent = `N.O.V.A. Voice DSP: ${_dspOn ? 'ON' : 'OFF'}`;
  muteToggleBtn.textContent = `Audio Output: ${isMuted() ? 'MUTED' : 'ON'}`;
}

async function refreshMemories() {
  try {
    const res = await fetch('/api/memory');
    const data = await res.json();
    _memories = data.memories || [];
    postStage({ memories: _memories });
  } catch {}
}

async function saveMemory({ title = '', text }) {
  const res = await fetch('/api/remember', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, text }),
  });
  const data = await res.json();
  if (!data.ok) {
    reply(data.error || 'Could not save that memory.', { error: true });
    return;
  }
  _memories = data.memories || _memories;
  postStage({ memories: _memories, activeTool: 'MEMORY VAULT' });
  reply(`Remembered, sir. Saved "${data.memory.title}" to your Memory Vault.`, { model: 'notes/captures' });
}

async function deleteMemory(id) {
  const res = await fetch(`/api/memory/${encodeURIComponent(id)}`, { method: 'DELETE' });
  const data = await res.json();
  if (data.ok) {
    _memories = data.memories || [];
    postStage({ memories: _memories });
    showCaption('Memory removed from vault.');
  }
}

async function handleBrainSwitch(target) {
  const res = await fetch('/api/brain/switch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ brain: target }),
  });
  const data = await res.json();
  if (!data.ok) {
    reply(data.error || `Couldn't find brain "${target}".`, { error: true });
    return;
  }
  await refreshConfig();
  reply(data.line, { model: data.model });
}

/**
 * ONE Entry Point — all voice and text inputs flow through ask().
 */
async function ask(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return;
  appendFeed('user', text);

  const route = matchRoute(text);
  if (route) {
    switch (route.type) {
      case 'interrupt':
        cut();
        setStatus('idle', 'STANDBY');
        showCaption('Standing by.');
        return;
      case 'which_brain': {
        const b = (_config?.brains || []).find((x) => x.id === _config.active_brain);
        reply(b ? `Running on ${b.label}, model ${b.model}.` : 'No active brain configured.', { model: b?.model || 'config' });
        return;
      }
      case 'switch_brain':
        return handleBrainSwitch(route.target);
      case 'remember':
        return saveMemory({ text: route.text });
      case 'dive':
        postStage({ dive: true });
        reply('Diving into your Memory Vault.', { model: 'local-gui' });
        return;
      case 'stage':
        switchStage(route.stage);
        reply(`Switching to ${route.stage === 'sentinel' ? 'Humanoid Sentinel' : 'Neural Orb'} mode.`, { model: 'local-gui' });
        return;
      case 'palette':
        switchPalette(route.palette);
        reply(`${route.palette === 'ultron' ? 'Crimson core' : 'Nova cyan'} palette active.`, { model: 'local-gui' });
        return;
      case 'open_sim': {
        const j = await (await fetch(`/api/sims?q=${encodeURIComponent(route.query)}`)).json();
        if (j.match) window.open(`/sim?id=${encodeURIComponent(j.match.id)}`, '_blank', 'noopener');
        else window.open('/sim', '_blank', 'noopener');
        reply(j.match ? `Opening ${j.match.title} in the sealed lab.` : 'Opening the sealed simulation lab.', { model: 'sim-lab' });
        return;
      }
      case 'open_sim_lab':
        window.open('/sim', '_blank', 'noopener');
        reply('Sealed simulation lab opened.', { model: 'sim-lab' });
        return;
      case 'eyes_screen': {
        setStatus('thinking', 'INSPECTING');
        const out = await inspectScreen(route.prompt);
        setStatus('idle', 'STANDBY');
        if (out.ok) reply(out.text, { model: out.model, ms: out.ms });
        else reply(out.error || 'Could not inspect screen.', { error: true });
        return;
      }
      case 'eyes_camera': {
        setStatus('thinking', 'INSPECTING');
        const out = await inspectCamera(route.prompt);
        setStatus('idle', 'STANDBY');
        if (out.ok) reply(out.text, { model: out.model, ms: out.ms });
        else reply(out.error || 'Could not inspect camera.', { error: true });
        return;
      }
      case 'clip_undo':
        return undoClipboard((msg) => reply(msg, { model: 'clipboard' }));
      case 'open_clip':
        showClipboardCard((msg) => showCaption(msg));
        return;
      case 'open_feeds':
        return showFeedsCard();
      case 'open_vitals':
        return showVitalsCard();
      case 'open_invoices':
        return showInvoicesCard();
      case 'open_compare':
        return showCompareCard(_config?.brains || []);
      case 'open_hands':
        return showHandsCard();
      case 'open_puzzle':
        window.open('/puzzle', '_blank', 'noopener');
        return;
      case 'open_scout':
        return showScoutCard(route.query || '');
      case 'open_evolve':
        return showEvolveCard(route.goal || '');
      case 'open_opensky':
        return showOpenskyCard(route.request || '');
      case 'open_planner':
        return showPlannerCard(route.goal || '');
      case 'open_runner':
        return showRunnerCard(route.prefill || null);
      case 'compare_prompt':
        return showCompareCard(_config?.brains || [], route.prompt);
    }
  }

  // Response-first priority: instant natural ack so you never stare at silence!
  const lowProbe = text.toLowerCase();
  const isOpenskyLike = /\b(open|launch|click|scroll|type|folder|downloads|documents|desktop|notepad|calculator|opensky)\b/i.test(lowProbe);
  const isToolLike = /\b(github|repo|repos|news|headline|headlines|feed|feeds|ram|cpu|vitals|remember|note|memory|memories|sim|simulation|build|invoice|invoices|billing|install|clone|npm|pip|python|git|open|launch|click|type|scroll|folder|downloads|documents|desktop|pictures|app|window|opensky|plan|steps|improve|upgrade|refactor|rewrite|evolve|compare|brain|screen|camera|clipboard)\b/i.test(lowProbe);
  const immediateAck = isOpenskyLike && _openskyAuto
    ? pick(FILLER_OPENSKY)
    : (isToolLike ? pick(FILLER_TOOL) : null);

  let fillerTimer = null;
  let ackSpoken = false;
  if (immediateAck) {
    showCaption(immediateAck, 12000);
    speak(immediateAck);
    ackSpoken = true;
  } else {
    showCaption('Checking…', 12000);
    fillerTimer = setTimeout(() => {
      if (!ackSpoken) {
        const line = pick(FILLER_THINK);
        showCaption(line, 12000);
        speak(line);
        ackSpoken = true;
      }
    }, 1050);
  }

  // True SSE streaming path for fast conversational questions; tool router handles tool-hint prompts!
  const needsToolRouter = /\b(github|repo|repos|news|headline|headlines|briefing|feed|feeds|ram|cpu|vital|vitals|spec|specs|remember|memory|memories|note|notes|vault|sim|simulation|build|invoice|invoices|billing|install|clone|npm|pip|python|git|open|launch|click|type|scroll|folder|downloads|documents|desktop|pictures|app|window|opensky|plan|steps|improve|upgrade|refactor|rewrite|evolve|compare|brain|screen|camera|clipboard)\b/i.test(lowProbe);

  setStatus('thinking', 'THINKING', 0.4);
  try {
    if (!needsToolRouter && window.ReadableStream) {
      const sr = await fetch('/api/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: text, history: _history.slice(-8) }),
      });
      if (sr.ok && sr.body) {
        const reader = sr.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        let liveText = '';
        let doneData = null;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let nl;
          while ((nl = buf.indexOf('\n')) !== -1) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line.startsWith('data:')) continue;
            let ev;
            try { ev = JSON.parse(line.slice(5).trim()); } catch { continue; }
            if (ev.type === 'delta' && ev.delta) {
              clearTimeout(fillerTimer);
              if (!liveText && ackSpoken) cut();
              liveText += ev.delta;
              showCaption(liveText, 12000);
            } else if (ev.type === 'done') {
              doneData = ev;
            }
          }
        }
        clearTimeout(fillerTimer);
        setStatus('idle', 'STANDBY', 0);
        if (doneData && doneData.ok) {
          _history.push({ role: 'user', content: text }, { role: 'assistant', content: doneData.text });
          if (_history.length > 20) _history = _history.slice(-20);
          reply(doneData.text, { model: doneData.model, ms: doneData.ms });
          return;
        }
        if (doneData && !doneData.ok) {
          reply(doneData.error || 'The brain could not respond right now.', { model: doneData.model, ms: doneData.ms, error: true });
          return;
        }
      }
    }

    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: text, history: _history.slice(-8) }),
    });
    clearTimeout(fillerTimer);
    const data = await res.json();
    setStatus('idle', 'STANDBY', 0);
    if (!data.ok) {
      reply(data.error || 'The brain could not respond right now.', { model: data.model, ms: data.ms, error: true });
      return;
    }
    if (Array.isArray(data.memories)) {
      _memories = data.memories;
      postStage({ memories: _memories, activeTool: data.skillName || 'MEMORY VAULT' });
    }
    _history.push({ role: 'user', content: text }, { role: 'assistant', content: data.text });
    if (_history.length > 20) _history = _history.slice(-20);
    if (ackSpoken) cut();

    // One-shot ephemeral client capture/help (screen / camera / clipboard) — never saved to disk or history.
    if (data.clientAction === 'eyes_screen') {
      setStatus('thinking', 'INSPECTING');
      const out = await inspectScreen(text);
      setStatus('idle', 'STANDBY');
      if (out.ok) reply(out.text, { model: out.model, ms: out.ms, skill: 'Eyes: Screen' });
      else reply(out.error || 'Could not inspect screen.', { error: true });
      return;
    }
    if (data.clientAction === 'eyes_camera') {
      setStatus('thinking', 'INSPECTING');
      const out = await inspectCamera(text);
      setStatus('idle', 'STANDBY');
      if (out.ok) reply(out.text, { model: out.model, ms: out.ms, skill: 'Eyes: Camera' });
      else reply(out.error || 'Could not inspect camera.', { error: true });
      return;
    }
    if (data.clientAction === 'clipboard') {
      showClipboardCard((m) => showCaption(m));
      return;
    }

    reply(data.text, { model: data.model, ms: data.ms, skill: data.skillName });

    // Inline approval cards inside the single active result area — no separate menu or chatbox.
    if (data.pendingApproval?.type === 'opensky') {
      showOpenskyTaskCard(data.pendingApproval.request || text);
    } else if (data.pendingApproval?.type === 'runner') {
      showRunnerApprovalCard(data.pendingApproval);
    } else if (data.pendingApproval?.type === 'evolve') {
      showEvolveApprovalCard(data.pendingApproval);
    }

    // Inline rich result cards: github repos, sim link, invoice link, brain scoreboard.
    else if (data.data?.kind === 'github') {
      showToolResultCard('github', data.data);
    } else if (data.data?.kind === 'sim') {
      showToolResultCard('sim', data.data);
    } else if (data.data?.kind === 'invoice') {
      showToolResultCard('invoice', data.data);
    } else if (Array.isArray(data.results)) {
      showToolResultCard('compare', { prompt: text, results: data.results });
    }
  } catch (err) {
    clearTimeout(fillerTimer);
    setStatus('error', 'OFFLINE', 0);
    reply(`Could not reach local N.O.V.A. server: ${err.message}`, { error: true });
  }
}

// Voice recognition with FINISH_MS pause buffer + instant interrupt word bypass
function toggleMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    showCaption('SpeechRecognition unavailable in this browser — type below or use Chrome/Edge.');
    return;
  }
  if (_micActive) {
    _micActive = false;
    micBtn.classList.remove('listening');
    try { _recognition?.stop(); } catch {}
    setStatus('idle', 'STANDBY');
    return;
  }
  _recognition = new SR();
  _recognition.lang = navigator.language || 'en-GB';
  _recognition.continuous = true;
  _recognition.interimResults = true;
  _recognition.onstart = () => {
    _micActive = true;
    micBtn.classList.add('listening');
    setStatus('listening', 'LISTENING', 0.25);
  };
  _recognition.onresult = (ev) => {
    let interim = '';
    let finalText = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const t = ev.results[i][0].transcript;
      if (ev.results[i].isFinal) finalText += t + ' ';
      else interim += t;
    }
    // Interrupt words bypass the pause buffer immediately!
    const probe = (finalText || interim).trim();
    if (probe && isInterrupt(probe)) {
      clearTimeout(_finishTimer);
      _speechBuf = '';
      cut();
      setStatus('listening', 'STOPPED');
      return;
    }
    if (interim) showCaption(`“${interim.trim()}”`, 2500);
    if (finalText.trim()) {
      _speechBuf = `${_speechBuf} ${finalText}`.trim();
      clearTimeout(_finishTimer);
      _finishTimer = setTimeout(() => {
        const toSend = _speechBuf.trim();
        _speechBuf = '';
        if (toSend) ask(toSend);
      }, _config?.voice?.finish_ms || FINISH_MS);
    }
  };
  _recognition.onerror = () => {
    _micActive = false;
    micBtn.classList.remove('listening');
    setStatus('idle', 'STANDBY');
  };
  _recognition.onend = () => {
    if (_micActive) {
      try { _recognition.start(); } catch {}
    } else {
      micBtn.classList.remove('listening');
    }
  };
  try { _recognition.start(); } catch {}
}

// Wire clean UI events (NO keyboard shortcuts!)
setSpeechCallbacks({ onState: (st, energy) => setStatus(st, st === 'speaking' ? 'SPEAKING' : 'STANDBY', energy) });

document.getElementById('menuBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  feedDrawer.classList.remove('open');
  const open = menuDrawer.classList.toggle('open');
  menuDrawer.setAttribute('aria-hidden', String(!open));
});
document.getElementById('menuCloseBtn').addEventListener('click', () => {
  menuDrawer.classList.remove('open');
  menuDrawer.setAttribute('aria-hidden', 'true');
});
document.getElementById('feedToggleBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  menuDrawer.classList.remove('open');
  const open = feedDrawer.classList.toggle('open');
  feedDrawer.setAttribute('aria-hidden', String(!open));
});
document.getElementById('feedCloseBtn').addEventListener('click', () => {
  feedDrawer.classList.remove('open');
  feedDrawer.setAttribute('aria-hidden', 'true');
});
// Close popovers cleanly when clicking anywhere outside
document.addEventListener('click', (e) => {
  if (menuDrawer.classList.contains('open') && !menuDrawer.contains(e.target) && !e.target.closest('#menuBtn')) {
    menuDrawer.classList.remove('open');
    menuDrawer.setAttribute('aria-hidden', 'true');
  }
  if (feedDrawer.classList.contains('open') && !feedDrawer.contains(e.target) && !e.target.closest('#feedToggleBtn')) {
    feedDrawer.classList.remove('open');
    feedDrawer.setAttribute('aria-hidden', 'true');
  }
});
document.getElementById('cardCloseBtn').addEventListener('click', closeCard);
document.getElementById('cardLayer').addEventListener('click', (e) => {
  if (e.target.id === 'cardLayer') closeCard();
});

stopBtn.addEventListener('click', () => cut());
micBtn.addEventListener('click', toggleMic);

document.getElementById('commandBar').addEventListener('submit', (e) => {
  e.preventDefault();
  const val = promptInput.value;
  promptInput.value = '';
  ask(val);
});

document.querySelectorAll('[data-stage]').forEach((btn) => {
  btn.addEventListener('click', () => {
    switchStage(btn.dataset.stage);
    menuDrawer.classList.remove('open');
  });
});

document.querySelectorAll('[data-pal]').forEach((btn) => {
  btn.addEventListener('click', () => switchPalette(btn.dataset.pal));
});

brainSelect.addEventListener('change', () => handleBrainSwitch(brainSelect.value));

dspToggleBtn.addEventListener('click', () => {
  _dspOn = !_dspOn;
  setDspEnabled(_dspOn);
  dspToggleBtn.textContent = `N.O.V.A. Voice DSP: ${_dspOn ? 'ON' : 'OFF'}`;
  savePref({ dspEnabled: _dspOn });
});

muteToggleBtn.addEventListener('click', () => {
  setMuted(!isMuted());
  muteToggleBtn.textContent = `Audio Output: ${isMuted() ? 'MUTED' : 'ON'}`;
  savePref({ muted: isMuted() });
});

projectorBtn?.addEventListener('click', () => {
  applyProjectorMode(!_projectorMode);
  savePref({ projectorMode: _projectorMode });
});

openskyAutoBtn?.addEventListener('click', async () => {
  const next = !_openskyAuto;
  const r = await fetch('/api/opensky/mode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ autoRun: next }),
  });
  const j = await r.json();
  _openskyAuto = Boolean(j.autoRun);
  openskyAutoBtn.textContent = `Opensky Auto-Run: ${_openskyAuto ? 'ON' : 'OFF'}`;
  showCaption(_openskyAuto
    ? 'Opensky Auto-Run ON — N.O.V.A. controls desktop straight from chat (hands off mouse while acting).'
    : 'Opensky Auto-Run OFF — asks for approval before desktop actions.');
});

gestureBtn.addEventListener('click', async () => {
  if (gestureBtn.classList.contains('active')) {
    stopGestures();
    gestureBtn.classList.remove('active');
    gestureBtn.textContent = 'HANDS: OFF';
  } else {
    gestureBtn.textContent = 'HANDS: …';
    const ok = await startGestures(document.getElementById('gestureVideo'), (msg) => postStage(msg));
    if (ok) {
      gestureBtn.classList.add('active');
      gestureBtn.textContent = 'HANDS: ON';
    } else {
      gestureBtn.textContent = 'HANDS: OFF';
      showCaption('Hand gestures need webcam permission.');
    }
  }
});

// Listen for clicks inside Orb / Humanoid iframes (Memory Orb cards)
addEventListener('message', (e) => {
  if (e.origin !== location.origin || !e.data) return;
  if (e.data.openMemoryCard) {
    showMemoryCard(e.data.openMemoryCard, deleteMemory);
  }
});

// Boot cleanly
(async () => {
  await refreshConfig();
  await refreshMemories();
  try {
    const prefs = await (await fetch('/api/prefs')).json();
    if (prefs.stage && prefs.stage !== _stage) switchStage(prefs.stage, false);
    if (prefs.palette && prefs.palette !== _palette) switchPalette(prefs.palette, false);
    if (typeof prefs.dspEnabled === 'boolean') {
      _dspOn = prefs.dspEnabled;
      setDspEnabled(_dspOn);
      dspToggleBtn.textContent = `N.O.V.A. Voice DSP: ${_dspOn ? 'ON' : 'OFF'}`;
    }
    if (typeof prefs.projectorMode === 'boolean') applyProjectorMode(prefs.projectorMode);
    _openskyAuto = Boolean(prefs.openskyAutoRun);
    if (openskyAutoBtn) openskyAutoBtn.textContent = `Opensky Auto-Run: ${_openskyAuto ? 'ON' : 'OFF'}`;
  } catch {}
  stageFrame.addEventListener('load', () => {
    postStage({ palette: _palette, memories: _memories, state: 'idle' });
  });
  postStage({ palette: _palette, memories: _memories, state: 'idle' });
})();
