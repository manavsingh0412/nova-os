/**
 * Web Audio API J.A.R.V.I.S. DSP Chain & Workshop Chimes for STARK-HOLO Studio.
 *
 * Applies broadcast-grade vocal shaping to ANY audio stream (Gemini Live 24 kHz PCM,
 * Piper J.A.R.V.I.S. ONNX WAV, or Gemini 3.8 Flash TTS WAV) so it carries that
 * unmistakable crisp British HUD / workshop presence instead of raw flat audio.
 */

export const VOICE_FX_PRESETS = [
  { id: 'jarvis',   label: 'J.A.R.V.I.S. HUD (Default)' },
  { id: 'intercom', label: 'Helmet Intercom (Mk VII)' },
  { id: 'ultron',   label: 'ULTRON Deep (Dark)' },
  { id: 'clean',    label: 'Studio Clean (Bypass)' },
];

function createMetallicImpulse(ctx, duration = 0.24, decay = 2.6) {
  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.floor(sr * duration));
  const buf = ctx.createBuffer(2, len, sr);
  const L = buf.getChannelData(0);
  const R = buf.getChannelData(1);
  // Seeded-ish pseudo-random so impulse feels consistent & smooth
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 1073741824) - 1;
  };
  for (let i = 0; i < len; i++) {
    const t = i / len;
    const env = Math.pow(1 - t, decay);
    // Subtle early reflection spikes give a sleek glass-walled Malibu workshop sheen
    const early = (i === Math.floor(sr * 0.011) || i === Math.floor(sr * 0.023)) ? 0.55 : 0;
    L[i] = (rand() * 0.42 + early) * env;
    R[i] = (rand() * 0.42 + early * 0.85) * env;
  }
  return buf;
}

function createSoftExciterCurve(amount = 1.6) {
  const n = 1024;
  const curve = new Float32Array(n);
  const norm = Math.tanh(amount);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * amount) / norm;
  }
  return curve;
}

/**
 * Build a live-switchable DSP voice-changer chain inside `ctx` (0 ms added latency).
 * Combines baritone/RP formant shaping, subtle harmonic exciter, holographic micro-comb
 * sheen, broadcast compression, and glass-workshop early reflections.
 * Returns `{ input, output, setPreset(id), dispose() }`.
 */
export function createJarvisDsp(ctx, initialPreset = 'jarvis') {
  const input = ctx.createGain();
  const output = ctx.createGain();

  // Clean bypass path
  const bypassGain = ctx.createGain();
  input.connect(bypassGain);
  bypassGain.connect(output);

  // Processed chain: HP -> LowShelf -> MudCut -> FormantPeak -> PresencePeak -> HighShelf -> LP -> Exciter -> Comp
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';

  const lowShelf = ctx.createBiquadFilter();
  lowShelf.type = 'lowshelf';

  const mudCut = ctx.createBiquadFilter();
  mudCut.type = 'peaking';

  const formantPeak = ctx.createBiquadFilter();
  formantPeak.type = 'peaking';

  const midPeak = ctx.createBiquadFilter();
  midPeak.type = 'peaking';

  const highShelf = ctx.createBiquadFilter();
  highShelf.type = 'highshelf';

  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';

  // Parallel harmonic exciter for subtle synthetic sheen
  const exciterDry = ctx.createGain();
  const exciterWet = ctx.createGain();
  const exciter = ctx.createWaveShaper();
  exciter.curve = createSoftExciterCurve(1.85);
  exciter.oversample = '2x';
  const exciterSum = ctx.createGain();

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -22;
  comp.knee.value = 9;
  comp.ratio.value = 5;
  comp.attack.value = 0.002;
  comp.release.value = 0.18;

  const makeup = ctx.createGain();

  // Dry + holographic micro-comb shimmer + slapback delay + subtle metallic room convolver
  const dryGain = ctx.createGain();

  const combDelay = ctx.createDelay(0.05);
  const combFilter = ctx.createBiquadFilter();
  combFilter.type = 'bandpass';
  combFilter.frequency.value = 2800;
  combFilter.Q.value = 1.1;
  const combWet = ctx.createGain();

  const delay = ctx.createDelay(0.25);
  const delayFeedback = ctx.createGain();
  const delayFilter = ctx.createBiquadFilter();
  delayFilter.type = 'bandpass';
  delayFilter.frequency.value = 2400;
  delayFilter.Q.value = 0.9;
  const delayWet = ctx.createGain();

  const convolver = ctx.createConvolver();
  convolver.buffer = createMetallicImpulse(ctx, 0.24, 2.9);
  const verbWet = ctx.createGain();

  // Wire processed graph
  input.connect(hp);
  hp.connect(lowShelf);
  lowShelf.connect(mudCut);
  mudCut.connect(formantPeak);
  formantPeak.connect(midPeak);
  midPeak.connect(highShelf);
  highShelf.connect(lp);

  lp.connect(exciterDry);
  exciterDry.connect(exciterSum);
  lp.connect(exciter);
  exciter.connect(exciterWet);
  exciterWet.connect(exciterSum);

  exciterSum.connect(comp);
  comp.connect(makeup);

  makeup.connect(dryGain);
  dryGain.connect(output);

  makeup.connect(combDelay);
  combDelay.connect(combFilter);
  combFilter.connect(combWet);
  combWet.connect(output);

  makeup.connect(delay);
  delay.connect(delayFilter);
  delayFilter.connect(delayFeedback);
  delayFeedback.connect(delay);
  delayFilter.connect(delayWet);
  delayWet.connect(output);

  makeup.connect(convolver);
  convolver.connect(verbWet);
  verbWet.connect(output);

  let currentPreset = 'jarvis';

  function setPreset(id = 'jarvis') {
    currentPreset = VOICE_FX_PRESETS.some((p) => p.id === id) ? id : 'jarvis';
    const t = ctx.currentTime;
    const set = (param, v) => param.setTargetAtTime(v, t, 0.025);

    if (currentPreset === 'clean') {
      set(bypassGain.gain, 1.0);
      set(dryGain.gain, 0.0);
      set(combWet.gain, 0.0);
      set(delayWet.gain, 0.0);
      set(verbWet.gain, 0.0);
      return;
    }

    set(bypassGain.gain, 0.0);

    if (currentPreset === 'intercom') {
      // Crisp Mk VII helmet visor / comms channel
      set(hp.frequency, 280);
      set(lowShelf.frequency, 200);
      set(lowShelf.gain, -4.5);
      set(mudCut.frequency, 360);
      set(mudCut.Q, 1.2);
      set(mudCut.gain, -3.5);
      set(formantPeak.frequency, 1950);
      set(formantPeak.Q, 1.3);
      set(formantPeak.gain, 3.5);
      set(midPeak.frequency, 2850);
      set(midPeak.Q, 1.4);
      set(midPeak.gain, 5.8);
      set(highShelf.frequency, 5200);
      set(highShelf.gain, -1.5);
      set(lp.frequency, 6000);
      set(exciterDry.gain, 0.72);
      set(exciterWet.gain, 0.28);
      set(makeup.gain, 1.38);
      set(dryGain.gain, 0.88);
      set(combDelay.delayTime, 0.0072);
      set(combFilter.frequency, 2400);
      set(combWet.gain, 0.22);
      set(delay.delayTime, 0.024);
      set(delayFeedback.gain, 0.22);
      set(delayFilter.frequency, 2200);
      set(delayWet.gain, 0.20);
      set(verbWet.gain, 0.14);
    } else if (currentPreset === 'ultron') {
      // Darker, heavier cinematic AI weight
      set(hp.frequency, 72);
      set(lowShelf.frequency, 145);
      set(lowShelf.gain, 6.8);
      set(mudCut.frequency, 310);
      set(mudCut.Q, 1.0);
      set(mudCut.gain, -2.5);
      set(formantPeak.frequency, 1250);
      set(formantPeak.Q, 1.0);
      set(formantPeak.gain, 2.5);
      set(midPeak.frequency, 2250);
      set(midPeak.Q, 0.9);
      set(midPeak.gain, 3.5);
      set(highShelf.frequency, 5500);
      set(highShelf.gain, -1.0);
      set(lp.frequency, 6400);
      set(exciterDry.gain, 0.7);
      set(exciterWet.gain, 0.3);
      set(makeup.gain, 1.28);
      set(dryGain.gain, 0.84);
      set(combDelay.delayTime, 0.014);
      set(combFilter.frequency, 1500);
      set(combWet.gain, 0.22);
      set(delay.delayTime, 0.052);
      set(delayFeedback.gain, 0.26);
      set(delayFilter.frequency, 1200);
      set(delayWet.gain, 0.24);
      set(verbWet.gain, 0.22);
    } else {
      // Default: signature J.A.R.V.I.S. holographic British AI voice-changer timbre
      set(hp.frequency, 118);
      set(lowShelf.frequency, 130);
      set(lowShelf.gain, 1.6);
      set(mudCut.frequency, 275);
      set(mudCut.Q, 1.15);
      set(mudCut.gain, -2.4);
      set(formantPeak.frequency, 1850);
      set(formantPeak.Q, 1.15);
      set(formantPeak.gain, 2.6);
      set(midPeak.frequency, 3350);
      set(midPeak.Q, 1.3);
      set(midPeak.gain, 5.2);
      set(highShelf.frequency, 6800);
      set(highShelf.gain, 1.8);
      set(lp.frequency, 9200);
      set(exciterDry.gain, 0.82);
      set(exciterWet.gain, 0.18);
      set(makeup.gain, 1.32);
      set(dryGain.gain, 0.90);
      set(combDelay.delayTime, 0.0085);
      set(combFilter.frequency, 2800);
      set(combWet.gain, 0.18);
      set(delay.delayTime, 0.026);
      set(delayFeedback.gain, 0.14);
      set(delayFilter.frequency, 2500);
      set(delayWet.gain, 0.13);
      set(verbWet.gain, 0.14);
    }
  }

  setPreset(initialPreset);

  return {
    input,
    output,
    get preset() { return currentPreset; },
    setPreset,
    dispose() {
      try {
        input.disconnect();
        output.disconnect();
        combDelay.disconnect();
        delay.disconnect();
        convolver.disconnect();
      } catch {}
    },
  };
}

let sharedFxCtx = null;
let sharedFxDsp = null;
let sharedFxSource = null;

function ensureSharedFx(preset = 'jarvis') {
  if (!sharedFxCtx || sharedFxCtx.state === 'closed') {
    sharedFxCtx = new (window.AudioContext || window.webkitAudioContext)();
    sharedFxDsp = createJarvisDsp(sharedFxCtx, preset);
    sharedFxDsp.output.connect(sharedFxCtx.destination);
  } else if (sharedFxDsp) {
    sharedFxDsp.setPreset(preset);
  }
  if (sharedFxCtx.state === 'suspended') {
    sharedFxCtx.resume().catch(() => {});
  }
  return { ctx: sharedFxCtx, dsp: sharedFxDsp };
}

export function stopJarvisAudio() {
  if (sharedFxSource) {
    try { sharedFxSource.stop(); } catch {}
    sharedFxSource = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

/**
 * Play a WAV/MP3 ArrayBuffer through the live J.A.R.V.I.S. DSP chain.
 * Optional `onEnergy` callback receives smoothed 0..1 level for HUD reactivity.
 */
export async function playBufferWithJarvisDsp(arrayBuffer, { preset = 'jarvis', onStart, onEnd } = {}) {
  stopJarvisAudio();
  const { ctx, dsp } = ensureSharedFx(preset);
  const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
  const src = ctx.createBufferSource();
  src.buffer = audioBuffer;
  src.connect(dsp.input);
  sharedFxSource = src;
  src.onended = () => {
    if (sharedFxSource === src) sharedFxSource = null;
    onEnd?.();
  };
  onStart?.();
  src.start(0);
  return audioBuffer.duration;
}

/**
 * Subtle harmonic Stark HUD / Arc Reactor boot chime.
 */
export function playJarvisChime(kind = 'online') {
  try {
    const { ctx } = ensureSharedFx('clean');
    const t = ctx.currentTime;
    const notes = kind === 'offline'
      ? [587.33, 392.0]
      : (kind === 'alert' ? [880.0, 1174.66] : [523.25, 659.25, 987.77]);

    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t + i * 0.055);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.006, t + i * 0.055 + 0.24);
      gain.gain.setValueAtTime(0.0001, t + i * 0.055);
      gain.gain.exponentialRampToValueAtTime(0.045, t + i * 0.055 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.055 + 0.34);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t + i * 0.055);
      osc.stop(t + i * 0.055 + 0.38);
    });
  } catch {}
}
