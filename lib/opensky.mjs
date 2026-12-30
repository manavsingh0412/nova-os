/**
 * Opensky (saadkamal/opensky, MIT) Integration Bridge for N.O.V.A.
 * - Detects installed Opensky desktop app or local CLI checkout inside extensions/opensky/.
 * - Passes FreeLLMAPI (or active OpenAI-compatible brain) via OPENSKY_CUSTOM_BASE_URL / OPENSKY_CUSTOM_API_KEY
 *   strictly in-process without ever logging, printing, or exposing keys to the browser.
 * - Runs headless desktop tasks ONLY when user explicitly approves (approval gate!).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, getConfig, isPlaceholderKey, scrubSecrets } from './config.mjs';
import { getActiveBrainId, getBrainSpec } from './brain.mjs';

const OPENSKY_DIR = path.join(ROOT, 'extensions', 'opensky');
const OPENSKY_CLI = path.join(OPENSKY_DIR, 'bin', 'opensky-cli.js');
const OPENSKY_PKG = path.join(OPENSKY_DIR, 'package.json');

const DESKTOP_CANDIDATES = [
  path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Opensky', 'Opensky.exe'),
  path.join(process.env.LOCALAPPDATA || '', 'Opensky', 'Opensky.exe'),
  'C:\\Program Files\\Opensky\\Opensky.exe',
  '/Applications/Opensky.app',
];

let _activeProc = null;

export function findOpenskyDesktop() {
  return DESKTOP_CANDIDATES.find((p) => p && fs.existsSync(p)) || null;
}

export function getOpenskyStatus() {
  const desktopExe = findOpenskyDesktop();
  const cliInstalled = fs.existsSync(OPENSKY_CLI);
  let version = null;
  if (cliInstalled && fs.existsSync(OPENSKY_PKG)) {
    try {
      version = JSON.parse(fs.readFileSync(OPENSKY_PKG, 'utf8')).version || null;
    } catch {}
  }
  const brain = getBrainSpec(getActiveBrainId());
  const hasUsableKey = brain && (brain.api_key === 'ollama' || !isPlaceholderKey(brain.api_key));
  return {
    installed: Boolean(desktopExe || cliInstalled),
    desktopInstalled: Boolean(desktopExe),
    cliInstalled,
    desktopPath: desktopExe ? path.basename(desktopExe) : null,
    cliVersion: version,
    running: Boolean(_activeProc),
    brainReady: Boolean(hasUsableKey),
    brainLabel: brain?.label || null,
    brainModel: brain?.model || null,
    repoUrl: 'https://github.com/saadkamal/opensky',
    releaseUrl: 'https://github.com/saadkamal/opensky/releases/latest',
  };
}

export function buildOpenskyEnv() {
  const cfg = getConfig();
  const brain = getBrainSpec(cfg.boot_brain || getActiveBrainId());
  const env = { ...process.env };
  if (brain && brain.base_url) {
    env.OPENSKY_CUSTOM_BASE_URL = brain.base_url;
    if (brain.api_key && !isPlaceholderKey(brain.api_key)) {
      env.OPENSKY_CUSTOM_API_KEY = brain.api_key;
    }
  }
  return { env, model: brain?.model || 'auto', label: brain?.label || 'custom' };
}

export function launchOpenskyDesktop() {
  const exe = findOpenskyDesktop();
  if (!exe) {
    return {
      ok: false,
      error: 'Opensky desktop app is not installed yet. Download Opensky from GitHub Releases or clone the CLI via Approval-Gated Runner.',
    };
  }
  const { env, label } = buildOpenskyEnv();
  try {
    const child = spawn(exe, [], {
      env,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.unref();
    return { ok: true, launched: path.basename(exe), wiredBrain: label };
  } catch (err) {
    return { ok: false, error: scrubSecrets(err?.message || 'Failed to launch Opensky.') };
  }
}

export function cancelOpenskyTask() {
  if (_activeProc) {
    try { _activeProc.kill(); } catch {}
    _activeProc = null;
    return { ok: true };
  }
  return { ok: false, error: 'No Opensky task is currently running.' };
}

/**
 * Run a single explicitly approved task through Opensky's headless CLI wired to N.O.V.A.'s active brain.
 */
export function runOpenskyTask(requestText, { timeoutMs = 90_000 } = {}) {
  const prompt = String(requestText || '').trim();
  if (!prompt) return Promise.resolve({ ok: false, error: 'Request text is empty.' });
  if (!fs.existsSync(OPENSKY_CLI)) {
    return Promise.resolve({
      ok: false,
      error: 'Opensky CLI is not installed inside extensions/opensky/ yet. Queue it in Runner from the Opensky card and click Approve & Run.',
    });
  }
  if (_activeProc) {
    return Promise.resolve({ ok: false, error: 'An Opensky task is already running. Cancel or wait for it first.' });
  }

  const { env, model, label } = buildOpenskyEnv();
  const started = Date.now();
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const proc = spawn(process.execPath, [OPENSKY_CLI, '--provider', 'custom', '--model', model, '--json', prompt], {
      cwd: OPENSKY_DIR,
      env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    _activeProc = proc;

    const timer = setTimeout(() => {
      timedOut = true;
      try { proc.kill(); } catch {}
    }, timeoutMs);

    proc.stdout.on('data', (d) => {
      if (stdout.length < 48_000) stdout += d.toString();
    });
    proc.stderr.on('data', (d) => {
      if (stderr.length < 24_000) stderr += d.toString();
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      _activeProc = null;
      resolve({ ok: false, error: scrubSecrets(err.message), ms: Date.now() - started });
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      _activeProc = null;
      resolve({
        ok: !timedOut && code === 0,
        timedOut,
        exitCode: code ?? -1,
        brain: label,
        model,
        stdout: scrubSecrets(stdout),
        stderr: scrubSecrets(stderr),
        ms: Date.now() - started,
      });
    });
  });
}
