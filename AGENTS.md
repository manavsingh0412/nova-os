# N.O.V.A. — Engineering Guide (`AGENTS.md` / `CLAUDE.md`)

**N.O.V.A.** (*Neural Operations & Virtual Assistant*) is a free ($0), zero-dependency Node.js (`>= 20`) modular AI assistant inspired by J.A.R.V.I.S. and OpenUltron.

## Architecture Laws (Preserve These)
1. **Single Brain Door (`lib/brain.mjs`):** All LLM calls flow through `askBrain()` or `askBrainStream()` (OpenAI-compatible `/v1/chat/completions`, FreeLLMAPI default). Always include honest `model` and `ms` receipts.
2. **Single Mouth (`public/js/speech.js`):** All speech goes through `speak(text)` / `cut()`. `?mute=1` MUST stay enforced inside `speak()`. Sanitize markdown/asterisks/stage directions before speaking.
3. **Single Memory Door (`lib/memory.mjs`):** All memories write real Markdown into `notes/captures/` and push live updates to Orb/Humanoid iframes.
4. **Keep the GUI Aesthetic:** Obsidian glass (`#07080a`, 1px hairline borders, `Chakra Petch` + `IBM Plex Mono`, compact floating popovers — NO full-height sidebars, NO `HOLO/CAM/ULTRON` tabs, **ZERO keyboard shortcuts**). Inside the Orb core and Humanoid head: **pure Memory Orbs only**, labels hidden until hovered/zoomed close.
5. **Security & Honesty:**
   - Never read, print, return, or commit `config.json`, `.env`, `models/`, `data/`, `extensions/`, `nova-lab/`, `invoices/`, or `notes/captures/`.
   - Block HTTP access (`403`) to all sensitive/internal paths via `BLOCKED_PATH_RE` in `server.mjs`.
   - Keep `shell: false`, explicit allow-lists, and approval gates on `lib/runner.mjs`, `lib/opensky.mjs` (default OFF), and `lib/evolve.mjs`.
   - Never claim an action or test succeeded unless verified with a real receipt.
6. **Zero Paid Dependencies:** Never require paid APIs (Anthropic, OpenAI, Retell, ElevenLabs, Higgsfield, Venice.ai).

## Verification Law
Always run before finishing or pushing any edit:
```bash
npm run preflight
```
Every test must pass (`N pass, 0 fail`). For UI changes, verify in browser with `?mute=1` (`0` console errors, `0` failed requests).

## Git Hygiene
- Use GitHub noreply email (`git config user.email`) — never commit private emails.
- Never commit secrets or personal data.
