"""
Persistent warm Piper TTS worker for STARK-HOLO Studio.
Loads en_GB-jarvis-high.onnx once in memory so every sentence synthesizes in ~150-300 ms
instead of paying Python + ONNX cold-start on every line.

Protocol: JSON lines on stdin/stdout.
  -> {"id": 1, "text": "All systems nominal, sir."}
  <- {"id": 1, "b64": "<base64 WAV>", "ms": 182}
"""
import base64
import io
import json
import re
import sys
import time
import wave
from pathlib import Path

from piper_tts import PiperVoice
from piper_tts.config import SynthesisConfig

MODEL_PATH = Path(sys.argv[1])
CONFIG_PATH = Path(sys.argv[2])

_ACTION_RE = re.compile(r"\[\[ACTION:[\s\S]*?\]\]", re.IGNORECASE)
_CODEBLOCK_RE = re.compile(r"```[\s\S]*?```")
_MDLINK_RE = re.compile(r"\[([^\]]+)\]\([^)]+\)")
_URL_RE = re.compile(r"https?://\S+", re.IGNORECASE)
_STAGE_DIR_RE = re.compile(r"\*(?:pauses?|sighs?|chuckles?|laughs?|smiles?|clears throat|whispers?|grins?|nods?|blinks?|thinks?|beat|silence)\*", re.IGNORECASE)
_EMOJI_RE = re.compile(
    "[\U0001F300-\U0001FAFF\U00002600-\U000027BF\U0000FE0F\U0000200D]+"
)


def sanitize_for_speech(text: str) -> str:
    s = str(text or "")
    s = _ACTION_RE.sub(" ", s)
    s = _CODEBLOCK_RE.sub(" ", s)
    s = _MDLINK_RE.sub(r"\1", s)
    s = _URL_RE.sub("", s)
    s = _STAGE_DIR_RE.sub(" ", s)
    # Strip markdown headers and bullets at line starts
    s = re.sub(r"(?m)^\s*(?:#{1,6}\s+|[-*•+]\s+|\d+[.)]\s+)", "", s)
    # Unwrap bold / italic / inline code / underline formatting
    s = re.sub(r"\*{1,3}([^*\n]+?)\*{1,3}", r"\1", s)
    s = re.sub(r"_{1,3}([^_\n]+?)_{1,3}", r"\1", s)
    s = re.sub(r"~~([^~\n]+?)~~", r"\1", s)
    s = re.sub(r"`+([^`\n]*?)`+", r"\1", s)
    # Natural replacements for symbols
    s = s.replace("\u2014", ", ").replace("\u2013", ", ").replace("--", ", ")
    s = s.replace("->", " to ").replace("\u2192", " to ")
    s = s.replace("&", " and ")
    s = s.replace("\u2018", "'").replace("\u2019", "'")
    s = s.replace("\u201c", "").replace("\u201d", "")
    # Remove any leftover raw markdown/code/bracket symbols and emojis
    s = _EMOJI_RE.sub("", s)
    s = re.sub(r"[*`#~^<>\\|{}\[\]]+", "", s)
    s = s.replace("_", " ")
    # Collapse duplicate punctuation & whitespace
    s = re.sub(r"\s*,\s*,+", ", ", s)
    s = re.sub(r"\s+([,.!?;:])", r"\1", s)
    s = re.sub(r"\.{2,}", ".", s)
    s = re.sub(r"\s+", " ", s).strip()
    if not re.search(r"[A-Za-z0-9]", s):
        return ""
    return s


t0 = time.perf_counter()
voice = PiperVoice.load(str(MODEL_PATH), config_path=str(CONFIG_PATH))
syn_cfg = SynthesisConfig(
    length_scale=1.00,
    noise_scale=0.58,
    noise_w_scale=0.72,
    normalize_audio=True,
    sentence_silence=0.12,
)
load_ms = int((time.perf_counter() - t0) * 1000)
sys.stdout.write(json.dumps({"ready": True, "loadMs": load_ms, "sampleRate": voice.config.sample_rate}) + "\n")
sys.stdout.flush()

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    req_id = None
    try:
        req = json.loads(line)
        req_id = req.get("id")
        text = sanitize_for_speech(req.get("text") or "")
        if not text:
            sys.stdout.write(json.dumps({"id": req_id, "error": "empty text"}) + "\n")
            sys.stdout.flush()
            continue
        ts = time.perf_counter()
        bio = io.BytesIO()
        with wave.open(bio, "wb") as wf:
            voice.synthesize_wav(text, wf, syn_config=syn_cfg)
        wav_bytes = bio.getvalue()
        ms = int((time.perf_counter() - ts) * 1000)
        sys.stdout.write(json.dumps({
            "id": req_id,
            "b64": base64.b64encode(wav_bytes).decode("ascii"),
            "ms": ms,
        }) + "\n")
        sys.stdout.flush()
    except Exception as exc:
        sys.stdout.write(json.dumps({"id": req_id, "error": str(exc)}) + "\n")
        sys.stdout.flush()
