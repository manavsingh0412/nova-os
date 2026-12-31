# N.O.V.A.

**N.O.V.A.** (*Neural Operations & Virtual Assistant*) is a free (**$0**), zero-dependency Node.js, GitHub-ready personal AI assistant — **inspired by J.A.R.V.I.S.** and modern holographic AI interfaces.

It pairs an interactive **3D Neural Orb** and **Humanoid Sentinel** GUI (with pure **Memory Orbs** inside the core/head) with multi-provider free LLM routing via [**FreeLLMAPI**](https://github.com/tashfeenahmed/freellmapi), a **Sealed Simulation Lab**, privacy-first **Eyes & Clipboard**, a **Careful-Driver Hands** safety protocol, **headline-only RSS briefing**, and a **local PDF invoice ledger**.

> **Zero paid APIs required.** No Anthropic key, no OpenAI key, no Retell, no ElevenLabs, no Higgsfield, no Venice.ai.

## Highlights

- **Original 3D HUD (`Orb` & `Humanoid`)**: Zoom anywhere into the core or head to explore your **pure Memory Orbs** vault (labels stay hidden until hovered or zoomed close). Switch between **Nova Cyan** and **Crimson Core** palettes. Clean collapsible `☰` menu, zero legacy clutter, zero keyboard shortcuts.
- **Single-Door Multi-Brain Shelf (`config.json`)**: All LLM calls flow through one OpenAI-compatible `askBrain()` door:
  - **FreeLLMAPI** (`auto`, `auto:fast`, `auto:smart`) — default unified proxy across free tiers
  - **OpenRouter `:free`**, **Groq free tier**, **Gemini free tier (OpenAI-compat)**
  - **Ollama local offline** (`qwen3.5:4b`)
  - Instant voice switching (`"switch to fast"`, `"switch to local"`, `"switch back"`) with exact real `model` receipt chips on every reply.
- **Real Markdown Memory Vault (`notes/captures/`)**: Say `"remember that ..."` to write a real Markdown file on disk and spawn a new Memory Orb immediately.
- **Sealed Simulation Lab (`/sim`)**: Builds and edits single-file HTML5 simulations inside a strict `sandbox="allow-scripts allow-pointer-lock"` iframe with `connect-src 'none'` CSP and a reusable local shelf (`nova-lab/`).
- **Privacy-First Eyes & Clipboard**: Screen share (`getDisplayMedia`) and click-only camera (`getUserMedia`) send a single ephemeral frame and immediately stop tracks. Clipboard rewriter caps at 6,000 chars with 1-step undo. Neither is ever written to disk or chat history.
- **Careful-Driver Hands & Jigsaw Proof (`/puzzle`)**: Optional Windows `Pillow` + `ctypes SendInput` driver running in **fake mode by default**, enforcing plan-first approval, 5 stop rules (`stop`, mouse drift > 90 px, step cap, time cap, 2 consecutive errors), and a hard never-click list (`send`, `pay`, `buy`, `delete`, `confirm`, `password`, etc.).
- **Free Built-In Extras**:
  - **World Briefing (`feeds.json`)**: Headlines-only RSS/Atom parser (never fetches full pages, HTML-escaped, `http/https` only).
  - **GitHub Repo Scout**: Explores public GitHub repos for potential new N.O.V.A. features, analyzes license & fit, and queues them for your explicit **Approve / Dismiss** — never clones or executes external code automatically.
  - **Approval-Gated Command Runner**: Sandboxed inside `extensions/<workspace>/` with `shell: false`, strict binary allow-list (`npm`, `python -m venv/pip`, `git clone https://github.com/...`, `node --version`), API keys stripped from env, and explicit **Approve & Run** receipts.
  - **Self-Evolve Studio**: Approval-gated code improver (`lib/evolve.mjs`) that reads target code + `AGENTS.md` laws, drafts strict `{ find, replace }` patches via your smartest brain, previews a clean diff, backs up first, runs `npm run preflight`, and **auto-rolls back** if any test fails.
  - **True SSE Streaming & Projector Mode**: Streams tokens live into captions, persists preferences (`data/prefs.json`), adds auto-dimming idle HUD & larger contrast typography for wall projectors, and includes GitHub Actions CI (`preflight.yml`).
  - **Autonomous Skill & Tool Router**: Every command passes through `lib/skills.mjs` — N.O.V.A. picks the right tool automatically (Memory, Vitals, Repo Scout, Headlines, Sim Lab, Invoices, Task Loop, Opensky, or Runner). Safe tools execute with real receipts; approval-gated tools open their card for your click.
  - **Opensky Integration (Open-Source Skydive)**: Bridges N.O.V.A. to [**Opensky**](https://github.com/saadkamal/opensky) (`--provider custom`) using your active FreeLLMAPI brain via `OPENSKY_CUSTOM_BASE_URL` / `OPENSKY_CUSTOM_API_KEY` strictly in-process, behind an explicit approval gate.
  - **Standalone Desktop App Mode**: Includes `manifest.webmanifest`, `icon.svg`, and Windows windowless launcher (`NOVA.vbs` + `launch-nova.ps1`) to run N.O.V.A. in a borderless desktop app window (zero browser tabs/bar).
  - **$0 PDF Invoice Engine**: Editorial cream/emerald HTML & headless-Chrome PDF invoices with deterministic arithmetic recomputed in code (`INV-2026-001` ledger).
  - **Brain Scoreboard (`npm run compare`)**: Side-by-side comparison of any two configured brains.
  - **Optional Telegram Bot**: Free `@BotFather` hook for sending updates.
  - **Optional Local Piper Voice**: Warm persistent ONNX voice worker through Web Audio DSP, with seamless browser UK `speechSynthesis` fallback when `models/` isn't installed.

## Quick Start

Requires **Node.js `>= 20`** (no `npm install` needed).

```bash
git clone https://github.com/manavsingh0412/nova-os.git
cd nova-os
cp config.example.json config.json
npm start
```

Open **http://127.0.0.1:4820** in Chrome or Edge.

### Connect FreeLLMAPI ($0 Multi-Provider Free Routing)

1. Install & run [**FreeLLMAPI**](https://github.com/tashfeenahmed/freellmapi) locally (Windows Microsoft Store desktop app default: `http://127.0.0.1:31415/v1`, or Docker/server: `http://127.0.0.1:3001/v1`).
2. Copy its unified API key into your **gitignored** `config.json` (or `.env` as `FREELLMAPI_KEY=...`).
3. Keep `boot_brain` set to `"freellmapi"` — N.O.V.A. automatically routes `auto`, `auto:fast`, and `auto:smart` across your free providers.

> Prefer completely offline? Install [Ollama](https://ollama.com), run `ollama pull qwen3.5:4b`, and switch to `ollama` in the menu or by saying `"switch to local"`.

### Optional Add-Ons (All $0)

- **Offline Piper Voice**: Place a local ONNX voice model (e.g., `en_GB-jarvis-high.onnx` + `.json`) in `models/piper/` (gitignored) and install Python `piper-tts`. Without it, N.O.V.A. automatically falls back to your browser's UK voice.
- **Hands Screen Pointer**: Install Python `pillow` (`pip install pillow`). Fake mode stays ON until you explicitly change `hands.fake_mode` to `false` in `config.json`.
- **God's Eye View** (external optional MIT viewer): Requires **Node.js `>= 24.14`**. Set `optional_paths.gods_eye_url` in `config.json` if installed separately.
- **Sculta 3D CAD Bench** (external optional GPL-3.0-or-later tool): Keep in its own separate folder outside this MIT repo and set `optional_paths.sculta_dir` in `config.json`.

## Verification

Run the built-in end-to-end preflight suite anytime:

```bash
npm run preflight
```

## Security & GitHub Safety

- `config.json`, `.env`, `notes/captures/`, `data/`, `nova-lab/`, `invoices/`, and `models/` are all **gitignored**.
- Direct HTTP access to `config.json`, `.env`, `lib/`, `notes/`, `data/`, and internal scripts returns `403 Forbidden`.
- Never commit API keys or paste passwords, card numbers, or SSNs into chat.

## Inspiration, Credits & Third-Party Licenses

**N.O.V.A.** is an original project inspired by **J.A.R.V.I.S.** (Iron Man), built to run 100% free ($0). Proper credit to the open-source projects, creators, and references that inspired or supplied components:

| Project / Author | Role in N.O.V.A. | License |
| --- | --- | --- |
| [**OpenUltron**](https://github.com/codeWithNitish01/OpenUltron) by `codeWithNitish01` (built on Stanford's *OpenJarvis*) | Visual inspiration & foundation for the 3D Neural Orb and Humanoid Sentinel particle presence | Apache-2.0 |
| [**FreeLLMAPI**](https://github.com/tashfeenahmed/freellmapi) by Tashfeen Ahmed | Default OpenAI-compatible free multi-provider LLM router (`auto` / `auto:fast` / `auto:smart`) | MIT |
| [**Opensky**](https://github.com/saadkamal/opensky) by Saad Kamal | Optional open-source Skydive alternative integrated via `OPENSKY_CUSTOM_BASE_URL` (desktop control, approval-gated) | MIT |
| **Volvex AI** (`ai-interactive-interface`) | Base off-thread MediaPipe hand-tracking helper (`public/js/tracking.js`, `public/v8hands/hand-worker.js`) | Free to use & modify for personal projects |
| [**Google MediaPipe**](https://developers.google.com/mediapipe) (`@mediapipe/tasks-vision`) | Bundled Hand Landmarker WASM & task model in `public/vendor/` (unmodified) | Apache-2.0 ([notice](public/vendor/LICENSE-APACHE-2.0.txt)) |
| [**Three.js**](https://threejs.org/) | WebGL 3D rendering for the Neural Orb, Humanoid Sentinel & Memory Vault | MIT |
| [**Piper TTS**](https://github.com/rhasspy/piper) | Optional local offline speech synthesis engine (`piper_worker.py`) | GPL-3.0 (external runtime) |
| **`en_GB-jarvis` Piper checkpoint** by **Praharsh Bhatt** (`praharshbhatt/jarvis-piper-checkpoints`) | Optional local voice model (not bundled in git; `models/` is gitignored) | Personal, non-commercial use only |
| **Zubair Trabzada · AI Workshop** | Architectural inspiration for single-door `askBrain()`, Sealed Simulation Lab CSP, Careful-Driver stop rules, headline-only RSS, local PDF invoices, and privacy-first Eyes/Clipboard | Conceptual design adaptation (reimplemented from scratch) |
| [**God's Eye View**](https://github.com/bilawalsidhu/gods-eye-view) by Bilawal Sidhu *(optional external)* | Optional standalone globe viewer (requires Node `>= 24.14`, not bundled) | MIT |
| [**Sculta**](https://github.com/wrong-nebula/sculta) by `wrong-nebula` *(optional external)* | Optional standalone WASM 3D modelling bench (kept outside this repo) | GPL-3.0-or-later |

> **Important licensing note:** Because the optional `tracking.js` / `hand-worker.js` base is from Volvex AI (personal use) and optional Piper checkpoints carry personal/non-commercial terms, keep this project free/personal unless you replace those components with MIT/Apache equivalents.

## License

MIT License for original N.O.V.A. code — see [LICENSE](LICENSE). Third-party files and inspirations retain their respective licenses listed above.
