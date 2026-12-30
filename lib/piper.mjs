import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, getConfig } from './config.mjs';

let _proc = null;
let _ready = false;
let _available = null;
let _nextId = 1;
const _pending = new Map();
let _buf = '';

function modelPaths() {
  const cfg = getConfig();
  const model = path.resolve(ROOT, cfg.voice?.piper_model || 'models/piper/en_GB-jarvis-high.onnx');
  const config = path.resolve(ROOT, cfg.voice?.piper_config || 'models/piper/en_GB-jarvis-high.onnx.json');
  return { model, config };
}

export function isPiperModelPresent() {
  const { model, config } = modelPaths();
  return fs.existsSync(model) && fs.existsSync(config) && fs.existsSync(path.join(ROOT, 'piper_worker.py'));
}

export function getPiperStatus() {
  return {
    modelPresent: isPiperModelPresent(),
    ready: _ready,
    available: _available,
  };
}

function startWorker() {
  if (_proc) return;
  if (!isPiperModelPresent()) {
    _available = false;
    return;
  }
  const { model, config } = modelPaths();
  try {
    _proc = spawn('python', [path.join(ROOT, 'piper_worker.py'), model, config], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch {
    _available = false;
    _proc = null;
    return;
  }
  _buf = '';
  _ready = false;
  _proc.stdout.on('data', (chunk) => {
    _buf += chunk.toString();
    let nl;
    while ((nl = _buf.indexOf('\n')) !== -1) {
      const line = _buf.slice(0, nl).trim();
      _buf = _buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.ready) {
        _ready = true;
        _available = true;
        continue;
      }
      const p = _pending.get(msg.id);
      if (p) {
        clearTimeout(p.timer);
        _pending.delete(msg.id);
        p.resolve(msg);
      }
    }
  });
  _proc.on('close', () => {
    _ready = false;
    _proc = null;
    for (const p of _pending.values()) {
      clearTimeout(p.timer);
      p.resolve({ error: 'Piper worker exited.' });
    }
    _pending.clear();
  });
  _proc.on('error', () => {
    _ready = false;
    _available = false;
    _proc = null;
  });
}

export function warmPiper() {
  if (isPiperModelPresent() && !_proc) startWorker();
}

export async function synthesizeWithPiper(text) {
  if (!isPiperModelPresent()) return null;
  if (!_proc) startWorker();
  // Wait briefly if worker is still loading ONNX into RAM.
  const deadline = Date.now() + 8000;
  while (!_ready && _proc && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 80));
  }
  if (!_ready || !_proc) return null;
  const id = _nextId++;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      _pending.delete(id);
      resolve(null);
    }, 12000);
    _pending.set(id, {
      timer,
      resolve: (msg) => {
        if (msg?.b64) resolve({ b64: msg.b64, ms: msg.ms || 0, engine: 'piper-jarvis' });
        else resolve(null);
      },
    });
    try {
      _proc.stdin.write(JSON.stringify({ id, text }) + '\n');
    } catch {
      clearTimeout(timer);
      _pending.delete(id);
      resolve(null);
    }
  });
}
