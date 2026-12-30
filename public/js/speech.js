/**
 * ONE Mouth (speak + cut) for N.O.V.A.
 * - Honors ?mute=1 inside speak() so automated/background tests are always silent.
 * - Uses optional local Piper J.A.R.V.I.S. ONNX through jarvisDsp.js; falls back cleanly to UK speechSynthesis.
 * - Sanitizes markdown/asterisks/stage directions so speech always sounds human.
 */
import { playBufferWithJarvisDsp, stopJarvisAudio } from './jarvisDsp.js';

export const FINISH_MS = 900;

const urlMuted = new URLSearchParams(location.search).get('mute') === '1';
let _userMuted = urlMuted;
let _dspEnabled = true;
let _speaking = false;
let _onState = () => {};

export function setSpeechCallbacks({ onState } = {}) {
  if (onState) _onState = onState;
}

export function isMuted() {
  return urlMuted || _userMuted;
}

export function setMuted(m) {
  _userMuted = Boolean(m);
  if (_userMuted) cut();
}

export function setDspEnabled(on) {
  _dspEnabled = Boolean(on);
}

export function isSpeaking() {
  return _speaking;
}

export function sanitizeForSpeech(text) {
  let s = String(text || '');
  s = s.replace(/```[\s\S]*?```/g, ' ');
  s = s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  s = s.replace(/https?:\/\/\S+/gi, '');
  s = s.replace(/\*(?:pauses?|sighs?|chuckles?|laughs?|smiles?|clears throat|whispers?|grins?|nods?|blinks?|thinks?|beat|silence)\*/gi, ' ');
  s = s.replace(/^\s*(?:#{1,6}\s+|[-*•+]\s+|\d+[.)]\s+)/gm, '');
  s = s.replace(/\*{1,3}([^*\n]+?)\*{1,3}/g, '$1');
  s = s.replace(/_{1,3}([^_\n]+?)_{1,3}/g, '$1');
  s = s.replace(/`+([^`\n]*?)`+/g, '$1');
  s = s.replace(/[—–]|--/g, ', ');
  s = s.replace(/->|→/g, ' to ');
  s = s.replace(/&/g, ' and ');
  s = s.replace(/[*`#~^<>\\|{}\[\]]+/g, '');
  s = s.replace(/_/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  return /[A-Za-z0-9]/.test(s) ? s : '';
}

export function cut() {
  try { stopJarvisAudio(); } catch {}
  try { window.speechSynthesis?.cancel(); } catch {}
  if (_speaking) {
    _speaking = false;
    _onState('idle', 0);
  }
}

function pickUkVoice() {
  const voices = window.speechSynthesis?.getVoices?.() || [];
  return voices.find((v) => /en-GB/i.test(v.lang) && /male|george|daniel|oliver|arthur|ryan|libby/i.test(v.name))
    || voices.find((v) => /en-GB/i.test(v.lang))
    || voices.find((v) => /^en/i.test(v.lang))
    || null;
}

function speakWithBrowser(cleanText) {
  return new Promise((resolve) => {
    if (!window.speechSynthesis) return resolve();
    const u = new SpeechSynthesisUtterance(cleanText);
    const v = pickUkVoice();
    if (v) u.voice = v;
    u.lang = v?.lang || 'en-GB';
    u.rate = 0.98;
    u.pitch = 0.92;
    u.onstart = () => { _speaking = true; _onState('speaking', 0.65); };
    u.onend = () => { _speaking = false; _onState('idle', 0); resolve(); };
    u.onerror = () => { _speaking = false; _onState('idle', 0); resolve(); };
    window.speechSynthesis.speak(u);
  });
}

function b64ToArrayBuffer(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

/**
 * Single speak() door — EVERY spoken line in N.O.V.A. goes through here.
 */
export async function speak(text) {
  const clean = sanitizeForSpeech(text);
  if (!clean) return;
  if (isMuted()) return; // ?mute=1 silence law enforced inside speak()!

  cut();
  try {
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: clean }),
    });
    const data = await res.json();
    if (data?.ok && data.b64) {
      await playBufferWithJarvisDsp(b64ToArrayBuffer(data.b64), {
        preset: _dspEnabled ? 'jarvis' : 'clean',
        onStart: () => { _speaking = true; _onState('speaking', 0.72); },
        onEnd: () => { _speaking = false; _onState('idle', 0); },
      });
      return;
    }
  } catch {
    // Graceful fallback to browser UK voice when local Piper isn't available
  }
  await speakWithBrowser(clean);
}
