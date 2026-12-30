import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { ROOT, scrubSecrets } from './config.mjs';

export const EXT_DIR = path.join(ROOT, 'extensions');
export const QUEUE_PATH = path.join(ROOT, 'data', 'runner_queue.json');
const MAX_OUTPUT_BYTES = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 60_000;

let _activeProc = null;
let _activeId = null;

function ensureDirs() {
  fs.mkdirSync(EXT_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(QUEUE_PATH), { recursive: true });
}

export function listProposals() {
  ensureDirs();
  if (!fs.existsSync(QUEUE_PATH)) return [];
  try {
    const arr = JSON.parse(fs.readFileSync(QUEUE_PATH, 'utf8'));
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveProposals(items) {
  ensureDirs();
  fs.writeFileSync(QUEUE_PATH, JSON.stringify(items.slice(0, 40), null, 2), 'utf8');
}

export function safeWorkspaceName(name) {
  const clean = String(name || 'sandbox')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return clean || 'sandbox';
}

export function resolveWorkspaceDir(workspace) {
  ensureDirs();
  const safe = safeWorkspaceName(workspace);
  const full = path.resolve(EXT_DIR, safe);
  if (!full.startsWith(EXT_DIR + path.sep)) {
    throw new Error('Workspace path escapes extensions/ sandbox.');
  }
  return { name: safe, full };
}

// Strict structural deny check across binary + every arg.
const FORBIDDEN_ARG_RE = /(?:config(?:\.example)?\.json|\.env\b|\.ssh\b|system32|appdata|powershell|cmd\.exe|\bbash\b|\bsh\b|sudo|runas|invoke-expression|\biex\b|rm\s+-rf|remove-item|\bdel\b|\berase\b|\bformat\b|\breg\b|curl|wget|\.\.[\\/]|[;&|`$<>])/i;
const SAFE_PKG_RE = /^(@[a-z0-9._-]+\/)?[a-z0-9._-]+(@[a-z0-9.^~>=<*-]+)?$/i;

const SECRET_ENV_KEYS = new Set([
  'FREELLMAPI_KEY', 'OPENROUTER_API_KEY', 'GROQ_API_KEY',
  'GEMINI_API_KEY', 'GITHUB_TOKEN', 'TELEGRAM_BOT_TOKEN',
  'ANTHROPIC_API_KEY', 'OPENAI_API_KEY',
]);

export function buildSanitizedEnv(baseEnv = process.env) {
  const clean = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (SECRET_ENV_KEYS.has(k.toUpperCase())) continue;
    if (/(KEY|TOKEN|SECRET|PASSWORD)/i.test(k)) continue;
    clean[k] = v;
  }
  return clean;
}

/**
 * Validate a command structurally (binary + args array, shell: false).
 * Returns { ok, error, bin, args, riskNote, display }.
 */
export function validateCommand({ bin, args = [] }) {
  const rawBin = String(bin || '').trim().toLowerCase();
  if (!Array.isArray(args)) {
    return { ok: false, error: 'Command arguments must be an array.' };
  }
  const cleanArgs = args.map((a) => String(a ?? '').trim()).filter(Boolean);
  if (cleanArgs.length > 16) {
    return { ok: false, error: 'Too many arguments (max 16).' };
  }

  for (const a of cleanArgs) {
    if (FORBIDDEN_ARG_RE.test(a) || a.includes('..')) {
      return { ok: false, error: `Blocked unsafe argument: "${a}".` };
    }
    if (a.includes('\n') || a.includes('\r') || a.includes('\0')) {
      return { ok: false, error: 'Control characters are not allowed in arguments.' };
    }
  }

  if (rawBin === 'npm') {
    const sub = (cleanArgs[0] || '').toLowerCase();
    if (!['install', 'list', 'ls', 'view', '--version'].includes(sub)) {
      return { ok: false, error: `npm subcommand "${sub}" is not in the allow-list (install, list, view, --version).` };
    }
    if (sub === 'install') {
      const pkgs = cleanArgs.slice(1).filter((x) => !x.startsWith('-'));
      if (pkgs.some((p) => !SAFE_PKG_RE.test(p))) {
        return { ok: false, error: 'Invalid npm package name.' };
      }
      if (cleanArgs.some((x) => /^-g$|^--global$/i.test(x))) {
        return { ok: false, error: 'Global npm installs are blocked; packages stay inside extensions/.' };
      }
    }
    const npmCandidates = [
      path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
      path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    ];
    const npmCli = npmCandidates.find((p) => fs.existsSync(p));
    const execBin = npmCli ? process.execPath : (process.platform === 'win32' ? 'npm.cmd' : 'npm');
    const execArgs = npmCli ? [npmCli, ...cleanArgs] : cleanArgs;
    return {
      ok: true,
      bin: rawBin,
      execBin,
      execArgs,
      args: cleanArgs,
      riskNote: sub === 'install'
        ? 'Downloads npm packages into isolated extensions/<workspace>/ (runs npm lifecycle scripts only inside that folder; API keys stripped from env).'
        : 'Read-only npm command.',
      display: `npm ${cleanArgs.join(' ')}`,
    };
  }

  if (rawBin === 'python') {
    const joined = cleanArgs.join(' ').toLowerCase();
    if (joined === '--version') {
      return { ok: true, bin: rawBin, execBin: 'python', args: cleanArgs, riskNote: 'Read-only version check.', display: `python ${cleanArgs.join(' ')}` };
    }
    if (cleanArgs[0] === '-m' && cleanArgs[1] === 'venv' && cleanArgs.length === 3 && /^[a-z0-9_-]+$/i.test(cleanArgs[2])) {
      return { ok: true, bin: rawBin, execBin: 'python', args: cleanArgs, riskNote: 'Creates an isolated Python virtual environment inside extensions/<workspace>/.', display: `python ${cleanArgs.join(' ')}` };
    }
    if (cleanArgs[0] === '-m' && cleanArgs[1] === 'pip' && ['install', 'list', 'show'].includes(cleanArgs[2])) {
      const rest = cleanArgs.slice(3).filter((x) => !x.startsWith('-'));
      if (cleanArgs[2] === 'install' && rest.some((p) => !SAFE_PKG_RE.test(p))) {
        return { ok: false, error: 'Invalid pip package name.' };
      }
      return {
        ok: true,
        bin: rawBin,
        execBin: 'python',
        args: cleanArgs,
        riskNote: cleanArgs[2] === 'install'
          ? 'Installs Python packages (API keys stripped from env). Prefer creating a venv first.'
          : 'Read-only pip inspection.',
        display: `python ${cleanArgs.join(' ')}`,
      };
    }
    return { ok: false, error: 'Only python --version, python -m venv <name>, and python -m pip install/list/show are allowed.' };
  }

  if (rawBin === 'git') {
    const sub = (cleanArgs[0] || '').toLowerCase();
    if (sub === 'clone') {
      const urlArg = cleanArgs.find((a) => /^https:\/\/github\.com\//i.test(a));
      if (!urlArg || cleanArgs.some((a) => /^http:|^ssh:|^git:/i.test(a))) {
        return { ok: false, error: 'Only HTTPS clones from https://github.com/ are allowed.' };
      }
      return {
        ok: true,
        bin: rawBin,
        execBin: 'git',
        args: cleanArgs,
        riskNote: 'Clones a public GitHub repo into extensions/<workspace>/ (does NOT run or install any code inside it).',
        display: `git ${cleanArgs.join(' ')}`,
      };
    }
    if (['status', '--version'].includes(sub)) {
      return { ok: true, bin: rawBin, execBin: 'git', args: cleanArgs, riskNote: 'Read-only git command.', display: `git ${cleanArgs.join(' ')}` };
    }
    return { ok: false, error: `git subcommand "${sub}" is not in the allow-list (clone https://github.com/..., status, --version).` };
  }

  if (rawBin === 'node' && cleanArgs.length === 1 && cleanArgs[0] === '--version') {
    return { ok: true, bin: rawBin, execBin: 'node', args: cleanArgs, riskNote: 'Read-only version check.', display: 'node --version' };
  }

  return { ok: false, error: `Binary "${rawBin}" is not in the allow-list (allowed: npm, python, git, node --version).` };
}

/**
 * Create a PENDING proposal — executes NOTHING until user explicitly calls approveProposal().
 */
export function proposeCommand({ title = '', workspace = 'sandbox', bin, args = [], reason = '' }) {
  const check = validateCommand({ bin, args });
  if (!check.ok) return { ok: false, error: check.error };
  const ws = resolveWorkspaceDir(workspace);
  const rec = {
    id: crypto.randomBytes(6).toString('hex'),
    title: scrubSecrets(String(title || check.display).slice(0, 100)),
    workspace: ws.name,
    cwd: `extensions/${ws.name}`,
    bin: check.bin,
    args: check.args,
    display: check.display,
    reason: scrubSecrets(String(reason || '').slice(0, 240)),
    riskNote: check.riskNote,
    status: 'pending',
    createdAt: new Date().toISOString(),
    exitCode: null,
    stdout: '',
    stderr: '',
    ms: null,
  };
  const items = listProposals();
  items.unshift(rec);
  saveProposals(items);
  return { ok: true, proposal: rec, proposals: items };
}

export function denyProposal(id) {
  const items = listProposals();
  const target = items.find((x) => x.id === id);
  if (!target) return { ok: false, error: 'Proposal not found.' };
  if (target.status !== 'pending') return { ok: false, error: `Proposal is already ${target.status}.` };
  target.status = 'denied';
  target.finishedAt = new Date().toISOString();
  saveProposals(items);
  return { ok: true, proposal: target, proposals: items };
}

export function cancelActiveCommand() {
  if (_activeProc) {
    try { _activeProc.kill(); } catch {}
    return { ok: true, cancelledId: _activeId };
  }
  return { ok: false, error: 'No command is currently running.' };
}

/**
 * Execute an explicitly approved pending proposal inside extensions/<workspace>/ with shell: false.
 */
export async function approveAndRunProposal(id, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (_activeProc) {
    return { ok: false, error: 'Another approved command is already running. Wait or cancel it first.' };
  }
  const items = listProposals();
  const target = items.find((x) => x.id === id);
  if (!target) return { ok: false, error: 'Proposal not found.' };
  if (target.status !== 'pending') return { ok: false, error: `Proposal is already ${target.status}.` };

  // Re-validate right before execution (never trust stored state blindly).
  const check = validateCommand({ bin: target.bin, args: target.args });
  if (!check.ok) {
    target.status = 'blocked';
    target.stderr = check.error;
    saveProposals(items);
    return { ok: false, error: check.error, proposal: target };
  }

  const ws = resolveWorkspaceDir(target.workspace);
  fs.mkdirSync(ws.full, { recursive: true });
  target.status = 'running';
  target.startedAt = new Date().toISOString();
  saveProposals(items);

  const started = Date.now();
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const proc = spawn(check.execBin, check.execArgs || check.args, {
      cwd: ws.full,
      shell: false,
      env: buildSanitizedEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    _activeProc = proc;
    _activeId = target.id;

    const timer = setTimeout(() => {
      timedOut = true;
      try { proc.kill(); } catch {}
    }, Math.max(2000, Math.min(180_000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS)));

    proc.stdout.on('data', (d) => {
      if (stdout.length < MAX_OUTPUT_BYTES) stdout += d.toString().slice(0, MAX_OUTPUT_BYTES - stdout.length);
    });
    proc.stderr.on('data', (d) => {
      if (stderr.length < MAX_OUTPUT_BYTES) stderr += d.toString().slice(0, MAX_OUTPUT_BYTES - stderr.length);
    });

    const finish = (code, errMsg = '') => {
      clearTimeout(timer);
      _activeProc = null;
      _activeId = null;
      const latest = listProposals();
      const rec = latest.find((x) => x.id === target.id);
      if (rec) {
        rec.exitCode = code;
        rec.stdout = scrubSecrets(stdout);
        rec.stderr = scrubSecrets(stderr || errMsg);
        rec.ms = Date.now() - started;
        rec.finishedAt = new Date().toISOString();
        rec.status = timedOut ? 'timed_out' : (code === 0 ? 'completed' : 'failed');
        saveProposals(latest);
        resolve({ ok: rec.status === 'completed', proposal: rec, proposals: latest });
      } else {
        resolve({ ok: code === 0, exitCode: code });
      }
    };

    proc.on('error', (err) => finish(-1, err.message));
    proc.on('close', (code) => finish(code ?? -1));
  });
}
