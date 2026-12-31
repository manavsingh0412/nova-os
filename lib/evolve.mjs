/**
 * N.O.V.A. Self-Evolve Studio (Approval-Gated Code Improver).
 *
 * Implements a strict senior-engineer edit loop right inside the Obsidian GUI:
 * 1. Reads the target file + AGENTS.md design/security laws (never reads secrets!).
 * 2. Asks the smartest configured brain (freellmapi_smart) for exact { find, replace } patches.
 * 3. Shows a crystal-clear diff preview & waits for explicit user Approve click.
 * 4. Creates a timestamped backup in data/evolve_backups/ (gitignored) BEFORE touching disk.
 * 5. Runs `node preflight.mjs` immediately after patching — AUTO-ROLLS BACK if any test fails!
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { ROOT, scrubSecrets } from './config.mjs';
import { askBrain, getBrainSpec } from './brain.mjs';
import { applyValidatedEdits } from './simlab.mjs';

export const QUEUE_PATH = path.join(ROOT, 'data', 'evolve_queue.json');
export const BACKUP_DIR = path.join(ROOT, 'data', 'evolve_backups');

const ALLOWED_ROOTS = ['lib/', 'public/js/', 'public/css/', 'public/index.html', 'public/sim.html', 'server.mjs', 'README.md'];
const FORBIDDEN_FILES = /(?:^|\/)(?:config(?:\.example)?\.json|\.env|lib\/config\.mjs|lib\/evolve\.mjs|preflight\.mjs|\.git|data\/|models\/|extensions\/|notes\/captures\/|invoices\/)/i;

function ensureDirs() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(QUEUE_PATH), { recursive: true });
}

export function listEvolveProposals() {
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
  fs.writeFileSync(QUEUE_PATH, JSON.stringify(items.slice(0, 30), null, 2), 'utf8');
}

export function validateEditablePath(relPath) {
  const norm = String(relPath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!norm || norm.includes('..') || norm.includes('\0')) {
    return { ok: false, error: 'Invalid file path.' };
  }
  if (FORBIDDEN_FILES.test(norm)) {
    return { ok: false, error: `Protected file cannot be self-edited: "${norm}".` };
  }
  const allowed = ALLOWED_ROOTS.some((r) => (r.endsWith('/') ? norm.startsWith(r) : norm === r));
  if (!allowed) {
    return { ok: false, error: `File "${norm}" is outside editable roots (${ALLOWED_ROOTS.join(', ')}).` };
  }
  if (!/\.(mjs|js|css|html|md)$/i.test(norm)) {
    return { ok: false, error: 'Only .mjs, .js, .css, .html, and .md files can be evolved.' };
  }
  const full = path.resolve(ROOT, norm);
  if (!full.startsWith(ROOT + path.sep)) {
    return { ok: false, error: 'Path escapes repository root.' };
  }
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    return { ok: false, error: `File not found: "${norm}".` };
  }
  return { ok: true, rel: norm, full };
}

export function listEditableFiles() {
  const out = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      const rel = path.relative(ROOT, full).replace(/\\/g, '/');
      if (ent.isDirectory()) {
        if (rel === 'public/orb' || rel === 'public/sentinel' || rel === 'public/vendor' || rel === 'public/v8hands') continue;
        walk(full);
      } else if (ent.isFile() && validateEditablePath(rel).ok) {
        out.push(rel);
      }
    }
  };
  walk(path.join(ROOT, 'lib'));
  walk(path.join(ROOT, 'public', 'js'));
  walk(path.join(ROOT, 'public', 'css'));
  for (const single of ['public/index.html', 'public/sim.html', 'server.mjs', 'README.md']) {
    if (validateEditablePath(single).ok) out.push(single);
  }
  return [...new Set(out)].sort();
}

function readLaws() {
  const p = path.join(ROOT, 'AGENTS.md');
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8').slice(0, 2600) : '';
}

function buildDiffPreview(edits) {
  return edits.map((e, i) => {
    const rm = String(e.find).split(/\r?\n/).map((l) => `- ${l}`).join('\n');
    const add = String(e.replace).split(/\r?\n/).map((l) => `+ ${l}`).join('\n');
    return `@@ Patch #${i + 1} @@\n${rm}\n${add}`;
  }).join('\n\n');
}

function pickSmartBrainId(preferred) {
  if (preferred) return preferred;
  return getBrainSpec('freellmapi_smart') ? 'freellmapi_smart' : null;
}

/**
 * Draft a strict, validated { find, replace } self-edit proposal. NEVER writes to disk.
 */
export async function proposeSelfEdit({ file, goal, brainId = null, lastError = '' }) {
  const check = validateEditablePath(file);
  if (!check.ok) return { ok: false, error: check.error };
  const cleanGoal = String(goal || '').trim();
  if (!cleanGoal) return { ok: false, error: 'Describe what you want improved or added.' };

  const source = fs.readFileSync(check.full, 'utf8');
  if (source.length > 48_000) {
    return { ok: false, error: `File "${check.rel}" is too large (${source.length} bytes) for a single safe patch.` };
  }

  const sys = [
    'You are a principal software engineer improving N.O.V.A. in place.',
    'Follow every architecture, GUI, and security law below strictly:',
    readLaws(),
    '',
    'Output rules:',
    '- Make minimal, clean, rock-solid edits that preserve the exact Obsidian glass GUI (NO full-height sidebars, NO keyboard shortcuts, NO paid deps).',
    '- Return ONLY a strict JSON object (no markdown fences):',
    '{"summary":"<1-2 sentence explanation>","edits":[{"find":"<exact unique substring from file>","replace":"<replacement>"}]}',
    '- Every "find" string MUST appear EXACTLY ONCE in the provided file.',
  ].join('\n');

  const prompt = [
    `Target file: ${check.rel}`,
    `Goal: ${cleanGoal}`,
    lastError ? `Previous attempt failed preflight with:\n${lastError}\nFix it cleanly.` : '',
    'Current file contents:',
    source,
  ].filter(Boolean).join('\n\n');

  const ai = await askBrain({
    prompt,
    brainId: pickSmartBrainId(brainId),
    system: sys,
    temperature: 0.2,
    maxTokens: 2800,
    timeoutMs: 65000,
    includeMemory: false,
  });
  if (!ai.ok) return { ok: false, error: ai.error, model: ai.model };

  const jsonText = ai.text.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/, '').trim();
  let parsed;
  try { parsed = JSON.parse(jsonText); } catch {
    const m = jsonText.match(/\{[\s\S]*\}/);
    if (m) try { parsed = JSON.parse(m[0]); } catch { parsed = null; }
  }
  if (!parsed || !Array.isArray(parsed.edits) || !parsed.edits.length) {
    return { ok: false, error: 'Model did not return valid JSON edits.', model: ai.model };
  }

  const dryRun = applyValidatedEdits(source, parsed.edits);
  if (!dryRun.ok) {
    return { ok: false, error: `Patch validation failed (nothing modified): ${dryRun.error}`, model: ai.model };
  }

  const rec = {
    id: crypto.randomBytes(6).toString('hex'),
    file: check.rel,
    goal: scrubSecrets(cleanGoal.slice(0, 260)),
    summary: scrubSecrets(String(parsed.summary || '').slice(0, 320)),
    edits: parsed.edits,
    diff: scrubSecrets(buildDiffPreview(parsed.edits)),
    model: ai.model,
    ms: ai.ms,
    status: 'pending',
    createdAt: new Date().toISOString(),
    preflightOutput: '',
    backupFile: null,
  };
  const items = listEvolveProposals();
  items.unshift(rec);
  saveProposals(items);
  return { ok: true, proposal: rec, proposals: items };
}

function runPreflightCheck() {
  return new Promise((resolve) => {
    execFile(process.execPath, [path.join(ROOT, 'preflight.mjs')], { cwd: ROOT, timeout: 30000 }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        output: scrubSecrets(`${stdout || ''}\n${stderr || ''}`.trim()).slice(-1800),
      });
    });
  });
}

export function rejectEvolveProposal(id) {
  const items = listEvolveProposals();
  const target = items.find((x) => x.id === id);
  if (!target) return { ok: false, error: 'Proposal not found.' };
  if (target.status !== 'pending') return { ok: false, error: `Proposal is already ${target.status}.` };
  target.status = 'rejected';
  saveProposals(items);
  return { ok: true, proposal: target, proposals: items };
}

/**
 * Apply an explicitly approved patch -> backup -> run preflight.mjs -> AUTO-ROLLBACK on failure!
 */
export async function applyEvolveProposal(id, { runVerify = true } = {}) {
  const items = listEvolveProposals();
  const target = items.find((x) => x.id === id);
  if (!target) return { ok: false, error: 'Proposal not found.' };
  if (target.status !== 'pending') return { ok: false, error: `Proposal is already ${target.status}.` };

  const check = validateEditablePath(target.file);
  if (!check.ok) return { ok: false, error: check.error };

  const original = fs.readFileSync(check.full, 'utf8');
  const patched = applyValidatedEdits(original, target.edits);
  if (!patched.ok) {
    target.status = 'failed';
    target.preflightOutput = `Patch no longer matches current file: ${patched.error}`;
    saveProposals(items);
    return { ok: false, error: target.preflightOutput, proposal: target };
  }

  ensureDirs();
  const backupName = `${target.id}-${Date.now()}.bak`;
  const backupFull = path.join(BACKUP_DIR, backupName);
  fs.writeFileSync(backupFull, original, 'utf8');
  fs.writeFileSync(check.full, patched.html, 'utf8');

  let verify = { ok: true, output: 'Skipped verification.' };
  if (runVerify) {
    verify = await runPreflightCheck();
  }

  if (!verify.ok) {
    // AUTOMATIC ROLLBACK — never leave N.O.V.A. in a broken state!
    fs.writeFileSync(check.full, original, 'utf8');
    target.status = 'rolled_back';
    target.backupFile = backupName;
    target.preflightOutput = verify.output;
    saveProposals(items);
    return { ok: false, rolledBack: true, error: 'Preflight failed — automatically rolled back!', proposal: target, proposals: items };
  }

  target.status = 'applied';
  target.backupFile = backupName;
  target.preflightOutput = verify.output;
  target.appliedAt = new Date().toISOString();
  saveProposals(items);
  return { ok: true, proposal: target, proposals: items };
}

export function rollbackEvolveProposal(id) {
  const items = listEvolveProposals();
  const target = items.find((x) => x.id === id);
  if (!target || !target.backupFile) return { ok: false, error: 'No backup available for this proposal.' };
  const check = validateEditablePath(target.file);
  if (!check.ok) return { ok: false, error: check.error };
  const backupFull = path.join(BACKUP_DIR, path.basename(target.backupFile));
  if (!fs.existsSync(backupFull)) return { ok: false, error: 'Backup file missing.' };
  fs.writeFileSync(check.full, fs.readFileSync(backupFull, 'utf8'), 'utf8');
  target.status = 'rolled_back';
  saveProposals(items);
  return { ok: true, proposal: target, proposals: items };
}
