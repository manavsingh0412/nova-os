/**
 * Direct smooth 2D MediaPipe hand gestures for N.O.V.A. (using reused tracking.js + worker).
 * - Click-only camera start (never turns on automatically).
 * - One hand pinch + drag -> smooth orbit of Orb / Humanoid.
 * - Two-hand pinch spread/close -> smooth zoom (and dive straight into Memory Vault!).
 */
import { hands, startTracking, setCameraEnabled, setStageSize } from './tracking.js';

let _raf = 0;
let _running = false;
let _started = false;
let _prevX = null;
let _prevY = null;
let _prevSpan = null;
let _post = () => {};

function tick() {
  if (!_running) return;
  _raf = requestAnimationFrame(tick);

  const h0 = hands[0];
  const h1 = hands[1];
  const twoPinch = h0.visible && h1.visible && h0.pinching && h1.pinching;
  const onePinch = (h0.visible && h0.pinching) || (h1.visible && h1.pinching);

  if (twoPinch) {
    const span = Math.hypot(h0.x - h1.x, h0.y - h1.y);
    if (_prevSpan && span > 20) {
      const ratio = span / _prevSpan;
      if (Math.abs(ratio - 1) > 0.008) {
        _post({ handZoom: { ratio } });
      }
    }
    _prevSpan = span;
    _prevX = null;
    _prevY = null;
    return;
  }

  _prevSpan = null;
  if (onePinch) {
    const h = h0.visible && h0.pinching ? h0 : h1;
    if (_prevX !== null && _prevY !== null) {
      const dx = h.x - _prevX;
      const dy = h.y - _prevY;
      if (Math.abs(dx) + Math.abs(dy) > 1.2) {
        _post({ handOrbit: { dx, dy } });
      }
    }
    _prevX = h.x;
    _prevY = h.y;
    return;
  }

  // Open palm drift gently orbits too (like classic working gesture build)
  _prevX = null;
  _prevY = null;
}

export async function startGestures(videoEl, onPostMessage) {
  _post = onPostMessage || (() => {});
  setStageSize(innerWidth, innerHeight);
  try {
    if (_started) {
      await setCameraEnabled(true);
    } else {
      await startTracking(videoEl);
      _started = true;
    }
    _running = true;
    _prevX = _prevY = _prevSpan = null;
    _raf = requestAnimationFrame(tick);
    return true;
  } catch {
    _running = false;
    return false;
  }
}

export function stopGestures() {
  _running = false;
  if (_raf) cancelAnimationFrame(_raf);
  _raf = 0;
  _prevX = _prevY = _prevSpan = null;
  try { setCameraEnabled(false); } catch {}
}
