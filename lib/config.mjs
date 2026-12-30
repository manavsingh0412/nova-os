import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIG_PATH = path.join(ROOT, 'config.json');
export const EXAMPLE_CONFIG_PATH = path.join(ROOT, 'config.example.json');
export const ENV_PATH = path.join(ROOT, '.env');

function loadDotEnv() {
  if (!fs.existsSync(ENV_PATH)) return;
  const raw = fs.readFileSync(ENV_PATH, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq <= 0) continue;
    const k = t.slice(0, eq).trim();
    let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

function readJsonSafe(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

export function isPlaceholderKey(k) {
  if (!k || typeof k !== 'string') return true;
  const t = k.trim();
  if (!t) return true;
  return /^(PUT_YOUR_|YOUR_|REPLACE_|CHANGEME|XXX)/i.test(t);
}

let _cfg = null;
let _hasLocalConfig = false;

export function loadConfig() {
  loadDotEnv();
  const example = readJsonSafe(EXAMPLE_CONFIG_PATH) || {};
  const local = fs.existsSync(CONFIG_PATH) ? readJsonSafe(CONFIG_PATH) : null;
  _hasLocalConfig = Boolean(local);
  const merged = {
    ...example,
    ...(local || {}),
    persona: { ...(example.persona || {}), ...((local && local.persona) || {}) },
    voice: { ...(example.voice || {}), ...((local && local.voice) || {}) },
    telegram: { ...(example.telegram || {}), ...((local && local.telegram) || {}) },
    hands: { ...(example.hands || {}), ...((local && local.hands) || {}) },
    optional_paths: { ...(example.optional_paths || {}), ...((local && local.optional_paths) || {}) },
    brains: { ...(example.brains || {}), ...((local && local.brains) || {}) },
  };

  // Optional .env key overrides (keeps secrets completely out of JSON if user prefers)
  const envBrainKeys = {
    freellmapi: 'FREELLMAPI_KEY',
    freellmapi_fast: 'FREELLMAPI_KEY',
    freellmapi_smart: 'FREELLMAPI_KEY',
    openrouter_free: 'OPENROUTER_API_KEY',
    groq: 'GROQ_API_KEY',
    gemini_free: 'GEMINI_API_KEY',
  };
  for (const [id, envVar] of Object.entries(envBrainKeys)) {
    if (merged.brains[id] && process.env[envVar]) {
      merged.brains[id] = { ...merged.brains[id], api_key: process.env[envVar] };
    }
  }
  if (process.env.FREELLMAPI_BASE_URL) {
    for (const id of ['freellmapi', 'freellmapi_fast', 'freellmapi_smart']) {
      if (merged.brains[id]) {
        merged.brains[id] = { ...merged.brains[id], base_url: process.env.FREELLMAPI_BASE_URL };
      }
    }
  }
  if (process.env.TELEGRAM_BOT_TOKEN) {
    merged.telegram.bot_token = process.env.TELEGRAM_BOT_TOKEN;
  }
  if (process.env.TELEGRAM_ALLOWED_CHAT_ID) {
    merged.telegram.allowed_chat_id = process.env.TELEGRAM_ALLOWED_CHAT_ID;
  }

  if (process.env.NOVA_PORT) {
    const p = Number(process.env.NOVA_PORT);
    if (Number.isInteger(p) && p > 0 && p < 65536) merged.port = p;
  }

  _cfg = merged;
  return _cfg;
}

export function getConfig() {
  return _cfg || loadConfig();
}

export function hasLocalConfigFile() {
  return _hasLocalConfig;
}

// Scrub secret key-shaped strings from any outgoing text / logs / errors.
const KEY_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bfreellmapi-[A-Za-z0-9_-]{12,}\b/gi,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bgsk_[A-Za-z0-9_-]{16,}\b/g,
  /\bghp_[A-Za-z0-9]{20,}\b/g,
  /\b\d{8,12}:[A-Za-z0-9_-]{28,}\b/g, // Telegram bot tokens
];

export function scrubSecrets(text) {
  let out = String(text ?? '');
  for (const re of KEY_PATTERNS) {
    out = out.replace(re, '[REDACTED]');
  }
  const cfg = getConfig();
  const knownSecrets = [];
  for (const b of Object.values(cfg.brains || {})) {
    if (b?.api_key && !isPlaceholderKey(b.api_key) && b.api_key !== 'ollama' && b.api_key.length >= 10) {
      knownSecrets.push(b.api_key);
    }
  }
  if (cfg.telegram?.bot_token && cfg.telegram.bot_token.length >= 10) {
    knownSecrets.push(cfg.telegram.bot_token);
  }
  for (const s of knownSecrets) {
    out = out.split(s).join('[REDACTED]');
  }
  return out;
}

export function getPublicConfig(activeBrainId) {
  const cfg = getConfig();
  const brains = Object.entries(cfg.brains || {}).map(([id, b]) => {
    const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(b.base_url || '');
    const keySet = b.api_key === 'ollama' || (!isPlaceholderKey(b.api_key));
    return {
      id,
      label: b.label || id,
      spoken_name: b.spoken_name || b.label || id,
      spoken_names: Array.isArray(b.spoken_names) ? b.spoken_names : [],
      model: b.model || 'auto',
      vision: Boolean(b.vision),
      local: isLocal,
      configured: keySet,
      base_host: (() => {
        try { return new URL(b.base_url).host; } catch { return ''; }
      })(),
    };
  });
  return {
    assistant_name: cfg.assistant_name || 'N.O.V.A.',
    boot_brain: cfg.boot_brain || brains[0]?.id || 'freellmapi',
    active_brain: activeBrainId || cfg.boot_brain || brains[0]?.id || 'freellmapi',
    has_config_file: _hasLocalConfig,
    persona: {
      tone: cfg.persona?.tone,
      user_title: cfg.persona?.user_title,
      timezone: cfg.persona?.timezone || 'UTC',
    },
    voice: {
      dsp_enabled: cfg.voice?.dsp_enabled !== false,
      finish_ms: Number(cfg.voice?.finish_ms) || 900,
    },
    hands: {
      enabled: Boolean(cfg.hands?.enabled),
      fake_mode: cfg.hands?.fake_mode !== false,
      max_steps: Number(cfg.hands?.max_steps) || 12,
      max_seconds: Number(cfg.hands?.max_seconds) || 90,
      mouse_abort_px: Number(cfg.hands?.mouse_abort_px) || 90,
    },
    telegram: {
      enabled: Boolean(cfg.telegram?.enabled && cfg.telegram?.bot_token),
    },
    optional: {
      sculta_configured: Boolean(cfg.optional_paths?.sculta_dir),
      gods_eye_url: cfg.optional_paths?.gods_eye_url || '',
    },
    brains,
  };
}
