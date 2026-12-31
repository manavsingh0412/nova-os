import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.mjs';

export const PREFS_PATH = path.join(ROOT, 'data', 'prefs.json');

const DEFAULTS = {
  stage: 'orb',
  palette: 'jarvis',
  dspEnabled: true,
  muted: false,
  openskyAutoRun: false,
  projectorMode: false,
  autoHideHud: false,
};

let _prefs = null;

function ensureDir() {
  fs.mkdirSync(path.dirname(PREFS_PATH), { recursive: true });
}

export function loadPrefs() {
  ensureDir();
  let stored = {};
  if (fs.existsSync(PREFS_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(PREFS_PATH, 'utf8'));
      if (parsed && typeof parsed === 'object') stored = parsed;
    } catch {}
  }
  _prefs = {
    stage: stored.stage === 'sentinel' ? 'sentinel' : DEFAULTS.stage,
    palette: stored.palette === 'ultron' ? 'ultron' : DEFAULTS.palette,
    dspEnabled: typeof stored.dspEnabled === 'boolean' ? stored.dspEnabled : DEFAULTS.dspEnabled,
    muted: typeof stored.muted === 'boolean' ? stored.muted : DEFAULTS.muted,
    openskyAutoRun: typeof stored.openskyAutoRun === 'boolean' ? stored.openskyAutoRun : DEFAULTS.openskyAutoRun,
    projectorMode: typeof stored.projectorMode === 'boolean' ? stored.projectorMode : DEFAULTS.projectorMode,
    autoHideHud: typeof stored.autoHideHud === 'boolean' ? stored.autoHideHud : DEFAULTS.autoHideHud,
  };
  return _prefs;
}

export function getPrefs() {
  return _prefs || loadPrefs();
}

export function updatePrefs(patch = {}) {
  const cur = { ...getPrefs() };
  if (patch.stage === 'orb' || patch.stage === 'sentinel') cur.stage = patch.stage;
  if (patch.palette === 'jarvis' || patch.palette === 'ultron') cur.palette = patch.palette;
  if (typeof patch.dspEnabled === 'boolean') cur.dspEnabled = patch.dspEnabled;
  if (typeof patch.muted === 'boolean') cur.muted = patch.muted;
  if (typeof patch.openskyAutoRun === 'boolean') cur.openskyAutoRun = patch.openskyAutoRun;
  if (typeof patch.projectorMode === 'boolean') cur.projectorMode = patch.projectorMode;
  if (typeof patch.autoHideHud === 'boolean') cur.autoHideHud = patch.autoHideHud;
  _prefs = cur;
  ensureDir();
  fs.writeFileSync(PREFS_PATH, JSON.stringify(_prefs, null, 2), 'utf8');
  return _prefs;
}
