import { spawn } from 'node:child_process';
import path from 'node:path';
import { ROOT, getConfig } from './config.mjs';

export const NEVER_CLICK_WORDS = [
  'send', 'pay', 'post', 'buy', 'order', 'purchase', 'checkout',
  'delete', 'remove', 'confirm', 'approve', 'transfer', 'sign',
  'password', 'passcode', 'cvv', 'credit card', 'debit card', 'bank',
];

export function isForbiddenTarget(labelOrText) {
  const s = String(labelOrText || '').toLowerCase();
  for (const w of NEVER_CLICK_WORDS) {
    if (new RegExp(`\\b${w.replace(/\s+/g, '\\s+')}\\b`, 'i').test(s)) {
      return { forbidden: true, word: w };
    }
  }
  return { forbidden: false, word: null };
}

/**
 * Enforce the 5 careful-driver stop rules cleanly in code (used by both live and fake-hands tests).
 */
export function evaluateStopRules({
  stopRequested = false,
  mouseDriftPx = 0,
  step = 0,
  elapsedSec = 0,
  consecutiveErrors = 0,
  maxSteps = 12,
  maxSeconds = 90,
  mouseAbortPx = 90,
  targetLabel = '',
} = {}) {
  if (stopRequested) return { stop: true, reason: 'User said stop.' };
  if (mouseDriftPx > mouseAbortPx) return { stop: true, reason: `Mouse moved ${Math.round(mouseDriftPx)}px (> ${mouseAbortPx}px safety abort).` };
  if (step >= maxSteps) return { stop: true, reason: `Reached step limit (${maxSteps}).` };
  if (elapsedSec >= maxSeconds) return { stop: true, reason: `Reached time limit (${maxSeconds}s).` };
  if (consecutiveErrors >= 2) return { stop: true, reason: 'Stopped after 2 consecutive errors.' };
  const f = isForbiddenTarget(targetLabel);
  if (f.forbidden) return { stop: true, reason: `Blocked by never-click safety list ("${f.word}").` };
  return { stop: false, reason: null };
}

const HANDS_PY = path.join(ROOT, 'hands.py');

export function runHandsAction(payload, { fakeMode = null } = {}) {
  const cfg = getConfig();
  const useFake = fakeMode !== null ? Boolean(fakeMode) : (cfg.hands?.fake_mode !== false || !cfg.hands?.enabled);

  // Structural never-click enforcement before calling Python.
  const forbid = isForbiddenTarget(payload?.label || payload?.text || '');
  if (forbid.forbidden && ['click', 'type', 'key'].includes(payload?.action)) {
    return Promise.resolve({
      ok: false,
      blocked: true,
      fake: useFake,
      error: `Refused "${payload.action}" on "${payload.label || payload.text}" — matches never-click guard ("${forbid.word}").`,
    });
  }

  return new Promise((resolve) => {
    const req = { ...payload, fake: useFake };
    const py = spawn('python', [HANDS_PY], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { py.kill(); } catch {}
      resolve({ ok: false, error: 'hands.py timed out.' });
    }, 10000);
    py.stdout.on('data', (d) => { stdout += d.toString(); });
    py.stderr.on('data', (d) => { stderr += d.toString(); });
    py.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, error: `Python unavailable: ${err.message}` });
    });
    py.on('close', () => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(stdout.trim()));
      } catch {
        resolve({ ok: false, error: stderr.trim() || stdout.trim() || 'Invalid hands.py response' });
      }
    });
    py.stdin.write(JSON.stringify(req) + '\n');
    py.stdin.end();
  });
}
