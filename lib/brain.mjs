import { getConfig, isPlaceholderKey, scrubSecrets } from './config.mjs';
import { getMemorySummary } from './memory.mjs';

let _activeBrainId = null;
let _selfInfoProvider = null;

export function setSelfInfoProvider(fn) {
  _selfInfoProvider = typeof fn === 'function' ? fn : null;
}

export function getActiveBrainId() {
  const cfg = getConfig();
  if (_activeBrainId && cfg.brains?.[_activeBrainId]) return _activeBrainId;
  _activeBrainId = cfg.boot_brain && cfg.brains?.[cfg.boot_brain]
    ? cfg.boot_brain
    : Object.keys(cfg.brains || {})[0] || 'freellmapi';
  return _activeBrainId;
}

export function resetBrainToBoot() {
  const cfg = getConfig();
  _activeBrainId = cfg.boot_brain || Object.keys(cfg.brains || {})[0] || 'freellmapi';
  return getBrainSpec(_activeBrainId);
}

export function getBrainSpec(id) {
  const cfg = getConfig();
  const key = id || getActiveBrainId();
  const b = cfg.brains?.[key];
  if (!b) return null;
  return { id: key, ...b };
}

export function findBrainBySpoken(phrase) {
  const cfg = getConfig();
  const p = String(phrase || '').toLowerCase().trim();
  if (!p) return null;
  if (p === 'back' || p === 'default' || p === 'boot' || p === 'original') {
    return getBrainSpec(cfg.boot_brain);
  }
  for (const [id, b] of Object.entries(cfg.brains || {})) {
    if (p === id.toLowerCase()) return { id, ...b };
    if (b.label && p.includes(b.label.toLowerCase())) return { id, ...b };
    if (b.spoken_name && p.includes(b.spoken_name.toLowerCase())) return { id, ...b };
    if (Array.isArray(b.spoken_names)) {
      for (const alias of b.spoken_names) {
        if (alias && p.includes(alias.toLowerCase())) return { id, ...b };
      }
    }
  }
  return null;
}

export function switchBrain(targetIdOrPhrase) {
  const spec = findBrainBySpoken(targetIdOrPhrase);
  if (!spec) return { ok: false, error: `No brain matched "${targetIdOrPhrase}".` };
  _activeBrainId = spec.id;
  const lines = Array.isArray(spec.swap_lines) && spec.swap_lines.length
    ? spec.swap_lines
    : [`Switched to ${spec.spoken_name || spec.label}, sir.`];
  const line = lines[Math.floor(Math.random() * lines.length)];
  return {
    ok: true,
    id: spec.id,
    label: spec.label,
    spoken_name: spec.spoken_name || spec.label,
    model: spec.model,
    line,
  };
}

// Security law: deny sensitive personal data BEFORE it ever reaches any model.
const SENSITIVE_CHECKS = [
  { name: 'Social Security Number', re: /\b\d{3}-\d{2}-\d{4}\b/ },
  { name: 'credit or debit card number', re: /\b(?:\d[ -]*?){13,19}\b/ },
  { name: 'password credential', re: /\b(?:my\s+)?password\s*(?:is|:|=)\s*\S+/i },
  { name: 'API key or token', re: /\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|gsk_[A-Za-z0-9_-]{16,}|freellmapi-[A-Za-z0-9_-]{12,})\b/i },
];

function luhnCheck(digits) {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

export function checkSensitiveInput(text) {
  const s = String(text || '');
  for (const c of SENSITIVE_CHECKS) {
    const m = s.match(c.re);
    if (!m) continue;
    if (c.name === 'credit or debit card number') {
      const digits = m[0].replace(/\D/g, '');
      if (digits.length < 13 || digits.length > 19 || !luhnCheck(digits)) continue;
    }
    return { blocked: true, reason: c.name };
  }
  return { blocked: false, reason: null };
}

export function buildSystemPrompt({ brain, toneOverride = '', extraSystem = '', includeMemory = true } = {}) {
  const cfg = getConfig();
  const tz = cfg.persona?.timezone || 'UTC';
  let localClock = '';
  try {
    localClock = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
      hour: 'numeric', minute: '2-digit', hour12: true,
    }).format(new Date());
  } catch {
    localClock = new Date().toISOString();
  }

  const parts = [
    `You are ${cfg.assistant_name || 'N.O.V.A.'}, an original personal AI companion (inspired by J.A.R.V.I.S.) with a ${cfg.persona?.tone || 'calm, dry-witted, sharp'} voice.`,
    `Address the user naturally${cfg.persona?.user_title ? ` as "${cfg.persona.user_title}" sparingly (never in every sentence)` : ' without overusing honorifics'}.`,
    `Current local date and time (${tz}): ${localClock}.`,
    `Hard speech rules: write plain, natural, human dialogue only. Never output asterisks, markdown headings, bullet lists, stage directions like *sighs*, or internal thinking text. Keep replies concise (${cfg.persona?.max_sentences || 3} sentences max unless asked for detail).`,
    `Honesty rule: never claim an action was completed unless a tool receipt confirmed it. Never ask the user to paste passwords, API keys, card numbers, or SSNs.`,
  ];

  if (_selfInfoProvider) {
    try {
      const info = _selfInfoProvider();
      if (info) parts.push(info);
    } catch {}
  }

  if (includeMemory) {
    const mem = getMemorySummary(14);
    if (mem) parts.push(`Known facts from the user's Memory Vault:\n${mem}`);
  }
  if (brain?.system_suffix) parts.push(brain.system_suffix);
  if (toneOverride) parts.push(`Single-turn tone override: ${toneOverride}`);
  if (extraSystem) parts.push(extraSystem);
  return parts.join('\n\n');
}

function normalizeChatUrl(baseUrl) {
  const clean = String(baseUrl || '').replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(clean)) return clean;
  return `${clean}/chat/completions`;
}

function explainBrainFailure(brain, status, rawText) {
  const host = (() => { try { return new URL(brain.base_url).host; } catch { return brain.base_url; } })();
  if (status === 401 || status === 403) {
    return `${brain.label} rejected the API key (${status}). Put your key in config.json (gitignored) or .env and try again.`;
  }
  if (status === 429) {
    return `${brain.label} hit its free rate limit right now (429). Wait a moment or say "switch to fast" / "switch to local".`;
  }
  if (status === 404) {
    return `${brain.label} could not find model "${brain.model}" at ${host}. Check the model name in config.json.`;
  }
  const snippet = scrubSecrets(rawText || '').slice(0, 180).replace(/\s+/g, ' ').trim();
  return `${brain.label} returned HTTP ${status}${snippet ? `: ${snippet}` : '.'}`;
}

/**
 * ONE Brain Door — all LLM calls in N.O.V.A. flow through askBrain().
 * Supports OpenAI-compatible FreeLLMAPI, OpenRouter :free, Groq, Gemini free, and local Ollama.
 */
export async function askBrain({
  prompt,
  messages = null,
  brainId = null,
  imageDataUrl = null,
  system = null,
  extraSystem = '',
  toneOverride = '',
  temperature = 0.65,
  maxTokens = 700,
  timeoutMs = 35000,
  skipSensitiveCheck = false,
  includeMemory = true,
} = {}) {
  const started = Date.now();
  const brain = getBrainSpec(brainId);
  if (!brain) {
    return { ok: false, error: 'No brain configured in config.json.', model: 'none', brainId: 'none', ms: 0 };
  }

  // Deny sensitive values BEFORE anything leaves the machine.
  if (!skipSensitiveCheck) {
    const checkText = prompt || (Array.isArray(messages) ? messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join(' ') : '');
    const guard = checkSensitiveInput(checkText);
    if (guard.blocked) {
      return {
        ok: true,
        text: `I caught what looks like a ${guard.reason} and blocked it before sending anything to the AI. Please keep secrets out of chat, sir.`,
        model: 'local-security-guard',
        brainId: 'guard',
        brainLabel: 'Local Security Guard',
        ms: Date.now() - started,
        blocked: true,
      };
    }
  }

  const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(brain.base_url || '');
  const key = brain.api_key || '';
  if (!isLocal && isPlaceholderKey(key)) {
    return {
      ok: false,
      error: `${brain.label} needs a free API key in config.json (copy config.example.json to config.json, or set FREELLMAPI_KEY in .env). Nothing paid is required.`,
      model: brain.model,
      brainId: brain.id,
      brainLabel: brain.label,
      ms: Date.now() - started,
      needsKey: true,
    };
  }
  if (isLocal && isPlaceholderKey(key) && !/11434/.test(brain.base_url || '')) {
    return {
      ok: false,
      error: `FreeLLMAPI isn't configured with its local key yet. Start FreeLLMAPI, copy its unified key into config.json (gitignored), and restart — or switch to "ollama" for offline replies.`,
      model: brain.model,
      brainId: brain.id,
      brainLabel: brain.label,
      ms: Date.now() - started,
      needsKey: true,
    };
  }

  const sysContent = system !== null
    ? system
    : buildSystemPrompt({ brain, toneOverride, extraSystem, includeMemory });

  const builtMessages = [{ role: 'system', content: sysContent }];
  if (Array.isArray(messages) && messages.length) {
    for (const m of messages) {
      if (!m || !m.role) continue;
      builtMessages.push({ role: m.role, content: m.content });
    }
  } else {
    if (imageDataUrl) {
      if (!brain.vision) {
        return {
          ok: false,
          error: `${brain.label} (${brain.model}) is marked non-vision in config.json. Switch to FreeLLMAPI Auto, Gemini Free, or OpenRouter Free to inspect images.`,
          model: brain.model,
          brainId: brain.id,
          brainLabel: brain.label,
          ms: Date.now() - started,
        };
      }
      builtMessages.push({
        role: 'user',
        content: [
          { type: 'text', text: String(prompt || 'Describe what you see briefly.') },
          { type: 'image_url', image_url: { url: imageDataUrl } },
        ],
      });
    } else {
      builtMessages.push({ role: 'user', content: String(prompt || '') });
    }
  }

  const body = {
    model: brain.model || 'auto',
    messages: builtMessages,
    temperature,
    max_tokens: maxTokens,
    ...(brain.extra_body && typeof brain.extra_body === 'object' ? brain.extra_body : {}),
  };

  const headers = { 'Content-Type': 'application/json' };
  if (key && !isPlaceholderKey(key)) {
    headers.Authorization = `Bearer ${key}`;
  }
  if (/openrouter\.ai/i.test(brain.base_url || '')) {
    headers['HTTP-Referer'] = 'http://127.0.0.1:4820';
    headers['X-Title'] = 'NOVA';
  }

  const url = normalizeChatUrl(brain.base_url);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const raw = await res.text();
      if (!res.ok && (res.status === 429 || res.status >= 500) && brain.id === 'freellmapi' && !brainId) {
        const fb = getBrainSpec('freellmapi_fast');
        if (fb && fb.id !== brain.id && !isPlaceholderKey(fb.api_key)) {
          return askBrain({
            prompt, messages, brainId: 'freellmapi_fast', imageDataUrl,
            system, extraSystem, toneOverride, temperature, maxTokens,
            timeoutMs, skipSensitiveCheck: true, includeMemory,
          });
        }
      }
      if (!res.ok) {
        return {
          ok: false,
          error: explainBrainFailure(brain, res.status, raw),
          model: brain.model,
          brainId: brain.id,
          brainLabel: brain.label,
          status: res.status,
          ms: Date.now() - started,
        };
      }
    let data;
    try { data = JSON.parse(raw); } catch {
      return {
        ok: false,
        error: `${brain.label} returned non-JSON output.`,
        model: brain.model,
        brainId: brain.id,
        brainLabel: brain.label,
        ms: Date.now() - started,
      };
    }
    const content = data?.choices?.[0]?.message?.content;
    const text = Array.isArray(content)
      ? content.map((c) => (typeof c === 'string' ? c : c?.text || '')).join('')
      : String(content || '');
    const realModel = String(data?.model || brain.model || 'unknown');
    const cleanText = scrubSecrets(text.trim());
    return {
      ok: true,
      text: cleanText,
      model: realModel,
      brainId: brain.id,
      brainLabel: brain.label,
      usage: data?.usage || null,
      ms: Date.now() - started,
    };
  } catch (err) {
    const msg = err?.name === 'AbortError'
      ? `${brain.label} timed out after ${Math.round(timeoutMs / 1000)}s.`
      : (isLocal
        ? `Could not reach ${brain.label} at ${brain.base_url}. Make sure FreeLLMAPI (or Ollama) is running, or switch brains in config.json.`
        : `Network error reaching ${brain.label}: ${scrubSecrets(err?.message || String(err))}`);
    return {
      ok: false,
      error: msg,
      model: brain.model,
      brainId: brain.id,
      brainLabel: brain.label,
      ms: Date.now() - started,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Streaming SSE version of askBrain() — yields real tokens as FreeLLMAPI produces them
 * so the UI displays and speaks the first sentence in ~1-2 seconds instead of waiting.
 */
export async function askBrainStream({
  prompt,
  messages = null,
  brainId = null,
  toneOverride = '',
  maxTokens = 600,
  timeoutMs = 45000,
  onDelta = () => {},
} = {}) {
  const started = Date.now();
  const brain = getBrainSpec(brainId);
  if (!brain) return { ok: false, error: 'No brain configured.', model: 'none', ms: 0 };

  const checkText = prompt || (Array.isArray(messages) ? messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join(' ') : '');
  const guard = checkSensitiveInput(checkText);
  if (guard.blocked) {
    const msg = `I caught what looks like a ${guard.reason} and blocked it before sending anything to the AI. Please keep secrets out of chat.`;
    onDelta(msg);
    return { ok: true, text: msg, model: 'local-security-guard', brainId: 'guard', blocked: true, ms: Date.now() - started };
  }

  const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(brain.base_url || '');
  const key = brain.api_key || '';
  if (isPlaceholderKey(key) && !(isLocal && /11434/.test(brain.base_url || ''))) {
    return { ok: false, error: `${brain.label} needs a free API key in config.json.`, model: brain.model, ms: Date.now() - started, needsKey: true };
  }

  const builtMessages = [{ role: 'system', content: buildSystemPrompt({ brain, toneOverride }) }];
  if (Array.isArray(messages) && messages.length) {
    for (const m of messages) if (m?.role) builtMessages.push({ role: m.role, content: m.content });
  } else {
    builtMessages.push({ role: 'user', content: String(prompt || '') });
  }

  const headers = { 'Content-Type': 'application/json', Accept: 'text/event-stream' };
  if (key && !isPlaceholderKey(key)) headers.Authorization = `Bearer ${key}`;
  if (/openrouter\.ai/i.test(brain.base_url || '')) {
    headers['HTTP-Referer'] = 'http://127.0.0.1:4820';
    headers['X-Title'] = 'NOVA';
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let fullText = '';
  let realModel = brain.model || 'auto';
  try {
    const res = await fetch(normalizeChatUrl(brain.base_url), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: brain.model || 'auto',
        messages: builtMessages,
        temperature: 0.65,
        max_tokens: maxTokens,
        stream: true,
        ...(brain.extra_body && typeof brain.extra_body === 'object' ? brain.extra_body : {}),
      }),
      signal: ctrl.signal,
    });
    if (!res.ok || !res.body) {
      // Fallback transparently to non-streaming askBrain() (also covers auto -> auto:fast failover)
      const fallback = await askBrain({ prompt, messages, brainId, toneOverride, maxTokens, timeoutMs, skipSensitiveCheck: true });
      if (fallback.ok && fallback.text) onDelta(fallback.text);
      return fallback;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') continue;
        let parsed;
        try { parsed = JSON.parse(payload); } catch { continue; }
        if (parsed.model) realModel = String(parsed.model);
        const delta = parsed?.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta) {
          fullText += delta;
          onDelta(scrubSecrets(delta));
        }
      }
    }
    if (!fullText.trim()) {
      const fallback = await askBrain({ prompt, messages, brainId, toneOverride, maxTokens, timeoutMs, skipSensitiveCheck: true });
      if (fallback.ok && fallback.text) onDelta(fallback.text);
      return fallback;
    }
    return {
      ok: true,
      text: scrubSecrets(fullText.trim()),
      model: realModel,
      brainId: brain.id,
      brainLabel: brain.label,
      ms: Date.now() - started,
      streamed: true,
    };
  } catch (err) {
    if (fullText.trim()) {
      return { ok: true, text: scrubSecrets(fullText.trim()), model: realModel, brainId: brain.id, ms: Date.now() - started, streamed: true };
    }
    const fallback = await askBrain({ prompt, messages, brainId, toneOverride, maxTokens, timeoutMs: 25000, skipSensitiveCheck: true });
    if (fallback.ok && fallback.text) onDelta(fallback.text);
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}
