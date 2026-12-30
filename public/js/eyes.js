/**
 * Privacy-first one-shot Eyes for N.O.V.A.
 * - Screen share (getDisplayMedia) and Camera (getUserMedia) ONLY fire on explicit user click/command.
 * - Captures a single frame, sends straight to /api/see, immediately stops all tracks.
 * - Never writes frames to disk, logs, or chat history.
 */

function grabFrameFromStream(stream, maxWidth = 1024) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    video.onloadedmetadata = async () => {
      try {
        await video.play();
        await new Promise((r) => setTimeout(r, 180));
        const w = video.videoWidth || 640;
        const h = video.videoHeight || 360;
        const scale = Math.min(1, maxWidth / w);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      } catch (err) {
        reject(err);
      } finally {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
    video.onerror = () => {
      stream.getTracks().forEach((t) => t.stop());
      reject(new Error('Failed to read frame from media stream.'));
    };
  });
}

export async function inspectScreen(prompt = 'Tell me what is on this screen in 2 crisp sentences.') {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    return { ok: false, error: 'Screen sharing is not supported in this browser.' };
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    const imageDataUrl = await grabFrameFromStream(stream);
    const res = await fetch('/api/see', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageDataUrl, prompt }),
    });
    return await res.json();
  } catch (err) {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    return { ok: false, error: err?.name === 'NotAllowedError' ? 'Screen share cancelled.' : (err?.message || 'Screen capture failed.') };
  }
}

export async function inspectCamera(prompt = 'Briefly describe what you see in front of the camera in 2 crisp sentences.') {
  if (!navigator.mediaDevices?.getUserMedia) {
    return { ok: false, error: 'Camera access is not supported in this browser.' };
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
    const imageDataUrl = await grabFrameFromStream(stream);
    const res = await fetch('/api/see', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageDataUrl, prompt }),
    });
    return await res.json();
  } catch (err) {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    return { ok: false, error: err?.name === 'NotAllowedError' ? 'Camera permission denied.' : (err?.message || 'Camera capture failed.') };
  }
}
