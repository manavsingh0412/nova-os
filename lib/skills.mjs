/**
 * Unified Skill & Tool Router for N.O.V.A. (single autonomous agent).
 *
 * Every capability is declared here as a typed skill. N.O.V.A. herself decides which
 * backend capability to invoke via decideSkill(), can chain up to MAX_ROUTER_STEPS safe
 * read/action steps, and synthesizes one crisp natural reply with honest `model` and
 * `tool` receipts. Approval-gated capabilities (Opensky, Runner, Self-Evolve) never
 * auto-execute — they return an explicit pendingApproval payload for an inline OK.
 */
import os from 'node:os';
import { askBrain, getBrainSpec, getActiveBrainId } from './brain.mjs';
import { addNote, searchNotes, listMemories } from './memory.mjs';
import { searchGithubRepos } from './scout.mjs';
import { fetchAllFeeds } from './feeds.mjs';
import { proposeCommand } from './runner.mjs';
import { getOpenskyStatus, isOpenskyAutoRun, runOpenskyTask } from './opensky.mjs';
import { listSims, findSimByQuery, buildSimWithBrain } from './simlab.mjs';
import { listInvoices, createInvoice } from './invoices.mjs';
import { proposeSelfEdit } from './evolve.mjs';
import { getConfig } from './config.mjs';

export const MAX_ROUTER_STEPS = 4;

export const SKILLS = [
  {
    id: 'chat',
    name: 'Direct Conversation',
    category: 'core',
    risk: 'safe',
    description: 'Answer general questions, brainstorm, explain concepts, or chat naturally.',
    whenToUse: 'Default when no external tool, memory write, repo search, news feed, or desktop action is needed.',
  },
  {
    id: 'memory_search',
    name: 'Memory Vault Search',
    category: 'memory',
    risk: 'safe',
    description: 'Search saved Markdown notes in notes/ and notes/captures/.',
    whenToUse: 'User asks what you remember, asks about past notes, or references saved personal info.',
  },
  {
    id: 'memory_save',
    name: 'Memory Vault Save',
    category: 'memory',
    risk: 'safe',
    description: 'Write a real Markdown note to notes/captures/ and sync Memory Orbs live.',
    whenToUse: 'User asks you to remember, save, or note down a fact or preference.',
  },
  {
    id: 'github_scout',
    name: 'GitHub Repo Scout',
    category: 'research',
    risk: 'safe',
    description: 'Search public GitHub repositories for open-source features, tools, or libraries.',
    whenToUse: 'User wants to explore GitHub, find open-source repos, or discover integrations.',
  },
  {
    id: 'rss_brief',
    name: 'World Briefing (RSS)',
    category: 'research',
    risk: 'safe',
    description: 'Fetch latest headline-only RSS/Atom news (tech, world, science).',
    whenToUse: 'User asks for latest news, headlines, tech updates, or a briefing.',
  },
  {
    id: 'vitals',
    name: 'System Vitals',
    category: 'system',
    risk: 'safe',
    description: 'Read live OS RAM, CPU cores, Node.js version, memory note count, sim count, and Opensky status.',
    whenToUse: 'User asks about PC stats, RAM, CPU, system health, or what modules are installed.',
  },
  {
    id: 'sim_lookup',
    name: 'Simulation Lab Shelf',
    category: 'labs',
    risk: 'safe',
    description: 'List or look up saved interactive simulations in the Sealed Sim Lab.',
    whenToUse: 'User asks about saved simulations or wants to pull up an existing sim.',
  },
  {
    id: 'sim_build',
    name: 'Simulation Lab Builder',
    category: 'labs',
    risk: 'safe',
    description: 'Build a brand-new interactive simulation from a description (single-file HTML, sealed sandbox).',
    whenToUse: 'User wants a new interactive simulation built from scratch.',
  },
  {
    id: 'invoice_status',
    name: 'Invoice Ledger',
    category: 'office',
    risk: 'safe',
    description: 'Check recent invoices stored locally in invoices/ledger.json.',
    whenToUse: 'User asks about invoices, billing ledger, or totals.',
  },
  {
    id: 'invoice_create',
    name: 'Invoice Creator',
    category: 'office',
    risk: 'safe',
    description: 'Create a local invoice with client, line items, and totals recomputed deterministically in code.',
    whenToUse: 'User wants to generate or write a new invoice/billing document.',
  },
  {
    id: 'compare_brains',
    name: 'Brain Scoreboard',
    category: 'core',
    risk: 'safe',
    description: 'Run one prompt through two brains side by side and compare the answers.',
    whenToUse: 'User wants to compare brains or "ask both brains" the same question.',
  },
  {
    id: 'eyes_screen',
    name: 'Eyes: Screen',
    category: 'vision',
    risk: 'safe',
    description: 'One-shot ephemeral screen capture — describes what is on screen, never saved to disk or history.',
    whenToUse: 'User wants N.O.V.A. to look at the current screen.',
  },
  {
    id: 'eyes_camera',
    name: 'Eyes: Camera',
    category: 'vision',
    risk: 'safe',
    description: 'One-shot ephemeral camera frame — describes what the camera sees, never saved.',
    whenToUse: 'User wants N.O.V.A. to look through the camera.',
  },
  {
    id: 'clipboard_rewrite',
    name: 'Clipboard Rewrite',
    category: 'system',
    risk: 'safe',
    description: 'Rewrite clipboard text cleanly — ephemeral, capped at 6,000 chars, never written to disk.',
    whenToUse: 'User wants clipboard text cleaned up or rewritten.',
  },
  {
    id: 'opensky_task',
    name: 'Opensky Desktop Control',
    category: 'desktop',
    risk: 'approval',
    description: 'Control desktop apps, folders, mouse, and windows via Opensky (open-source Skydive).',
    whenToUse: 'User wants to open a desktop folder/app, click/type on screen, or automate a GUI task.',
  },
  {
    id: 'runner_propose',
    name: 'Approval-Gated Installer',
    category: 'system',
    risk: 'approval',
    description: 'Queue an allow-listed npm, python venv/pip, or GitHub git clone inside extensions/<workspace>/.',
    whenToUse: 'User asks to install a package, clone a GitHub repo, or run a safe dev setup command.',
  },
  {
    id: 'self_evolve',
    name: 'Self-Evolve Studio',
    category: 'agent',
    risk: 'approval',
    description: 'Draft a validated {find, replace} patch via proposeSelfEdit using AGENTS.md laws, with diff preview, backup, and preflight auto-rollback.',
    whenToUse: 'User asks N.O.V.A. to upgrade, refactor, fix, or add features to its own code.',
  },
];

export function listSkills() {
  return SKILLS.map(({ id, name, category, risk, description, whenToUse }) => ({
    id, name, category, risk, description, whenToUse,
  }));
}

function skillMeta(id) {
  return SKILLS.find((s) => s.id === id) || SKILLS[0];
}

function buildSelectorPrompt() {
  const lines = SKILLS.map((s) => `- ${s.id} [${s.risk}]: ${s.description} Use when: ${s.whenToUse}`).join('\n');
  return [
    'You are N.O.V.A.\'s Skill & Tool Router.',
    'Choose the SINGLE best skill for the user request from this exact list:',
    lines,
    '',
    'If the user\'s request is already fully answered by earlier tool results, choose "chat".',
    'If several steps are needed, pick the next SINGLE step only — the router calls you again after each result.',
    'Return ONLY a strict JSON object (no markdown fences):',
    '{"skill":"<id>","arg":"<concise query/text/task>","reason":"<short 1-line reason>","bin":"npm|python|git","args":["..."],"workspace":"slug"}',
    'Only include bin/args/workspace when skill is "runner_propose".',
    'Prefer "chat" for normal conversation, jokes, explanations, or math.',
  ].join('\n');
}

function parseJsonChoice(text) {
  const clean = String(text || '').replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(clean); } catch {}
  const m = clean.match(/\{[\s\S]*\}/);
  if (m) {
    try { return JSON.parse(m[0]); } catch {}
  }
  return null;
}

/**
 * Fast zero-LLM pre-check for super obvious intents (saves free quota & cuts latency to 0 ms).
 */
export function fastSelectSkill(text) {
  const s = String(text || '').trim();
  const low = s.toLowerCase();
  if (/\b(?:improve|upgrade|refactor|rewrite|evolve)\s+(?:yourself|your\s+(?:own\s+)?code|nova)\b/i.test(low)) {
    return { skill: 'self_evolve', arg: s, reason: 'Self-evolution request (approval + preflight required)', via: 'fast-rule' };
  }
  if (/\b(?:do you have|got|is|what is|which)\b.*\bopensky\b|\bopensky\b.*\b(?:installed|ready|working|or nah|available)\b/i.test(low)) {
    return { skill: 'chat', arg: s, reason: 'Status question about Opensky — answer naturally from live self-awareness', via: 'fast-rule' };
  }
  if (/^(?:what(?:'s| is) my (?:ram|memory|cpu|specs|status|vitals)|system (?:vitals|status|specs))/.test(low)) {
    return { skill: 'vitals', arg: '', reason: 'Direct system vitals query', via: 'fast-rule' };
  }
  if (/^(?:latest|today'?s?|show|get|give)(?:\s+me)?\s+(?:the\s+)?(?:tech|world|science)?\s*(?:news|headlines|briefing)\b/.test(low)) {
    const cat = /\btech\b/.test(low) ? 'tech' : (/\bscience\b/.test(low) ? 'science' : (/\bworld\b/.test(low) ? 'world' : ''));
    return { skill: 'rss_brief', arg: cat, reason: 'Direct headline briefing request', via: 'fast-rule' };
  }
  const rem = s.match(/^(?:remember(?:\s+that)?|save\s+(?:this|note|memory)[:\s]+)\s*(.+)$/i);
  if (rem) return { skill: 'memory_save', arg: rem[1].trim(), reason: 'Explicit remember request', via: 'fast-rule' };
  if (/\b(?:what do you remember|search (?:my )?memory|check (?:my )?(?:memory|notes))\b/.test(low)) {
    return { skill: 'memory_search', arg: s, reason: 'Memory Vault recall request', via: 'fast-rule' };
  }
  const gh = s.match(/\b(?:find|search|explore|scout)\s+(?:me\s+)?(?:some\s+)?(?:github\s+)?(?:repos?|projects?)\s+(?:for|about|on)\s+(.+)$/i);
  if (gh) return { skill: 'github_scout', arg: gh[1].trim(), reason: 'GitHub discovery request', via: 'fast-rule' };
  if (/\b(?:build|create|make)\s+(?:a\s+|an\s+)?(?:\w+\s+){0,3}(?:sim|simulation)\b/i.test(low)) {
    return { skill: 'sim_build', arg: s, reason: 'Build a new simulation request', via: 'fast-rule' };
  }
  if (/\bcreate\s+(?:an\s+)?invoice\b|\binvoice\s+(?:for|to)\b/i.test(low)) {
    return { skill: 'invoice_create', arg: s, reason: 'Invoice creation request', via: 'fast-rule' };
  }
  if (/\b(?:ask\s+both\s+brains|compare\s+(?:both\s+)?brains|brain\s+scoreboard)\b/i.test(low)) {
    return { skill: 'compare_brains', arg: s, reason: 'Side-by-side brain comparison', via: 'fast-rule' };
  }
  if (/\b(?:look\s+at|inspect|see|read)\s+(?:my\s+)?(?:screen|display)\b/i.test(low)) {
    return { skill: 'eyes_screen', arg: s, reason: 'One-shot ephemeral screen inspection', via: 'fast-rule' };
  }
  if (/\b(?:look\s+through|check|use|open)\s+(?:my\s+)?camera\b/i.test(low)) {
    return { skill: 'eyes_camera', arg: s, reason: 'One-shot ephemeral camera inspection', via: 'fast-rule' };
  }
  if (/\b(?:rewrite|clean\s+up|fix)\s+(?:my\s+)?clipboard\b|\bclipboard\b.*\b(?:rewrite|clean\s+up|fix)\b/i.test(low)) {
    return { skill: 'clipboard_rewrite', arg: s, reason: 'Clipboard rewrite request', via: 'fast-rule' };
  }
  const osMatch = s.match(/^(?:open|launch|focus)\s+(?:the\s+)?(?:downloads|documents|desktop|pictures|notepad|calculator|explorer|spotify|chrome|edge|vscode|settings)(?:\s+folder|\s+app)?$/i);
  if (osMatch || /\busing\s+opensky\b/i.test(low)) {
    return { skill: 'opensky_task', arg: s, reason: 'Desktop control request routed to Opensky (approval required)', via: 'fast-rule' };
  }
  return null;
}

// Only invoke the extra LLM skill-selector call when a message actually hints at a tool!
// Normal chat/questions skip the selector and go straight to chat (2x faster!).
const TOOL_HINT_RE = /\b(github|repo|repos|news|headline|headlines|briefing|feed|feeds|ram|cpu|vital|vitals|spec|specs|remember|memory|memories|note|notes|vault|sim|simulation|build|invoice|invoices|billing|install|clone|npm|pip|python|git|open|launch|click|type|scroll|folder|downloads|documents|desktop|pictures|app|window|opensky|plan|steps|improve|upgrade|refactor|rewrite|evolve|compare|brain|screen|camera|clipboard)\b/i;

export async function decideSkill(prompt, brainId = null) {
  const fast = fastSelectSkill(prompt);
  if (fast) return fast;

  if (!TOOL_HINT_RE.test(String(prompt || ''))) {
    return { skill: 'chat', arg: prompt, reason: 'Direct fast-path conversation', via: 'fast-chat' };
  }

  const sel = await askBrain({
    prompt,
    brainId,
    system: buildSelectorPrompt(),
    temperature: 0.1,
    maxTokens: 160,
    includeMemory: false,
  });
  if (!sel.ok) return { skill: 'chat', arg: prompt, reason: 'Router fallback to chat', via: 'fallback' };
  const parsed = parseJsonChoice(sel.text);
  const valid = parsed && SKILLS.some((sk) => sk.id === parsed.skill);
  if (!valid) return { skill: 'chat', arg: prompt, reason: 'Default conversational reply', via: sel.model };
  return {
    skill: parsed.skill,
    arg: String(parsed.arg || prompt).trim(),
    reason: String(parsed.reason || '').slice(0, 140),
    bin: parsed.bin,
    args: Array.isArray(parsed.args) ? parsed.args : undefined,
    workspace: parsed.workspace,
    via: sel.model,
  };
}

/* ------------------------------------------------------------------ */
/* Skill executors                                                    */
/* ------------------------------------------------------------------ */

async function extractInvoiceFields(text, brainId) {
  const res = await askBrain({
    prompt: `Extract invoice fields from: "${String(text || '')}". Return ONLY JSON: {"client":"...","currency":"USD","items":[{"description":"","qty":1,"rate":0}],"taxRate":0,"discount":0}. Missing fields: client defaults to "Client", one item "Service" qty 1 rate 0.`,
    system: 'You are a precise data extractor. Output ONLY strict JSON, no markdown fences.',
    brainId,
    temperature: 0.2,
    maxTokens: 400,
    includeMemory: false,
  });
  if (!res.ok) return { ok: false, error: res.error, model: res.model };
  let parsed;
  try {
    const clean = String(res.text || '').replace(/^```json\s*/i, '').replace(/```$/, '').trim();
    parsed = JSON.parse(clean);
  } catch { parsed = null; }
  if (!parsed || !Array.isArray(parsed.items) || !parsed.items.length) {
    parsed = { client: 'Client', currency: 'USD', items: [{ description: 'Service', qty: 1, rate: 0 }], taxRate: 0, discount: 0 };
  }
  return {
    ok: true,
    fields: {
      client: String(parsed.client || 'Client'),
      currency: String(parsed.currency || 'USD').slice(0, 6),
      items: parsed.items.map((it) => ({
        description: String(it.description || 'Service').slice(0, 140),
        qty: Math.max(0, Number(it.qty ?? it.quantity ?? 1) || 1),
        rate: Math.max(0, Number(it.rate ?? it.price ?? 0) || 0),
      })),
      taxRate: Math.max(0, Math.min(100, Number(parsed.taxRate) || 0)),
      discount: Math.max(0, Math.min(100, Number(parsed.discount) || 0)),
    },
    model: res.model,
  };
}

async function executeSkill(choice, { prompt, history, brainId, toneOverride }) {
  const { skill, arg, bin, args, workspace } = choice;
  const stepStarted = Date.now();

  // Safe Tool: Direct Conversation (handled outside the loop — break to synthesis)
  if (skill === 'chat') return { skill: 'chat' };

  // Safe Tool: System Vitals
  if (skill === 'vitals') {
    const total = os.totalmem();
    const free = os.freemem();
    const usedPct = Math.round(((total - free) / total) * 100);
    const osSt = getOpenskyStatus();
    const memCount = listMemories().length;
    const simCount = listSims().length;
    const text = `RAM is at ${usedPct}% (${(free / 1073741824).toFixed(1)} GB free of ${(total / 1073741824).toFixed(1)} GB) across ${os.cpus().length} CPU threads. Memory Vault has ${memCount} notes, Sim Lab has ${simCount} saved sims, and Opensky CLI is ${osSt.cliInstalled ? 'installed' : 'not cloned yet'}.`;
    return { ok: true, text, model: 'tool:vitals', ms: Date.now() - stepStarted };
  }

  // Safe Tool: Memory Search
  if (skill === 'memory_search') {
    const hits = searchNotes(choice.arg || prompt).slice(0, 6);
    const text = hits.length
      ? `Found ${hits.length} matching note${hits.length === 1 ? '' : 's'}: ${hits.map((h) => `${h.title} (${h.text.slice(0, 100)})`).join('; ')}.`
      : 'I searched your Memory Vault and found no matching notes yet.';
    return { ok: true, text, model: 'tool:memory_search', ms: Date.now() - stepStarted, data: { count: hits.length } };
  }

  // Safe Tool: Memory Save
  if (skill === 'memory_save') {
    try {
      const rec = addNote({ text: choice.arg || prompt, category: 'memory' });
      return {
        ok: true,
        text: `Remembered. Saved "${rec.title}" to your Memory Vault.`,
        model: 'tool:memory_save',
        ms: Date.now() - stepStarted,
        memory: rec,
        memories: listMemories(),
      };
    } catch (err) {
      return { ok: false, error: err.message, model: 'tool:memory_save', ms: Date.now() - stepStarted };
    }
  }

  // Safe Tool: GitHub Repo Scout
  if (skill === 'github_scout') {
    const data = await searchGithubRepos({ query: choice.arg || prompt, limit: 4 });
    if (!data.ok) {
      return { ok: false, error: data.error, model: 'tool:github_scout', ms: Date.now() - stepStarted };
    }
    const text = data.repos.length
      ? `Top GitHub matches for "${data.query}": ${data.repos.map((r) => `${r.fullName} (${r.stars} stars, ${r.license})`).join(', ')}.`
      : `No GitHub repositories matched "${data.query}".`;
    return { ok: true, text, model: 'tool:github_scout', ms: Date.now() - stepStarted, data: { kind: 'github', repos: data.repos, query: data.query } };
  }

  // Safe Tool: RSS Headlines Briefing
  if (skill === 'rss_brief') {
    const data = await fetchAllFeeds({ category: choice.arg || '', perFeed: 2 });
    const top = data.items.slice(0, 5);
    const text = top.length
      ? `Latest headlines: ${top.map((i) => `${i.source} reports ${i.title.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")}`).join('. ')}.`
      : 'Could not pull RSS headlines right now.';
    return { ok: true, text, model: 'tool:rss_brief', ms: Date.now() - stepStarted };
  }

  // Safe Tool: Sim Lab Lookup
  if (skill === 'sim_lookup') {
    const sims = listSims();
    const match = choice.arg ? findSimByQuery(choice.arg) : null;
    const text = match
      ? `Found simulation "${match.title}" on your Sealed Sim Lab shelf (built with ${match.model}). Open Sim Lab to launch it.`
      : (sims.length ? `You have ${sims.length} saved simulations: ${sims.slice(0, 4).map((x) => x.title).join(', ')}.` : 'Your Sealed Sim Lab shelf is empty right now.');
    return { ok: true, text, model: 'tool:sim_lookup', ms: Date.now() - stepStarted };
  }

  // Safe Tool: Sim Lab Build (builds a new sealed simulation via buildSimWithBrain)
  if (skill === 'sim_build') {
    const out = await buildSimWithBrain({ prompt: choice.arg || prompt, title: '', brainId });
    if (!out.ok) return { ok: false, error: out.error, model: out.model, ms: Date.now() - stepStarted };
    return {
      ok: true,
      text: `Built simulation "${out.sim.title}" and saved it to the Sealed Sim Lab.`,
      model: out.model,
      ms: out.ms,
      data: { kind: 'sim', sim: { id: out.sim.id, title: out.sim.title } },
    };
  }

  // Safe Tool: Invoice Ledger Status
  if (skill === 'invoice_status') {
    const invs = listInvoices();
    const text = invs.length
      ? `You have ${invs.length} invoice${invs.length === 1 ? '' : 's'} on the ledger. Latest: ${invs[0].number} for ${invs[0].client} (${invs[0].currency} ${Number(invs[0].total).toFixed(2)}).`
      : 'Your invoice ledger is empty.';
    return { ok: true, text, model: 'tool:invoice_status', ms: Date.now() - stepStarted };
  }

  // Safe Tool: Invoice Creator (JS math override — totals recomputed in code, never LLM math)
  if (skill === 'invoice_create') {
    const extracted = await extractInvoiceFields(choice.arg || prompt, brainId);
    if (!extracted.ok) return { ok: false, error: extracted.error, model: extracted.model, ms: Date.now() - stepStarted };
    const inv = await createInvoice({
      client: extracted.fields.client,
      currency: extracted.fields.currency,
      items: extracted.fields.items,
      taxRate: extracted.fields.taxRate,
      discount: extracted.fields.discount,
    });
    return {
      ok: true,
      text: `Invoice ${inv.number} created for ${inv.client} — ${inv.currency} ${inv.total.toFixed(2)} (totals recomputed in code, LLM math overridden).`,
      model: 'tool:invoice_create',
      ms: Date.now() - stepStarted,
      data: { kind: 'invoice', invoice: inv },
    };
  }

  // Safe Tool: Brain Scoreboard (same prompt, two brains side by side)
  if (skill === 'compare_brains') {
    const cfg = getConfig();
    const ids = Object.keys(cfg.brains || {});
    const active = getActiveBrainId();
    const brainA = active || ids[0];
    const brainB = ids.find((id) => id !== brainA) || brainA;
    const specA = getBrainSpec(brainA);
    const specB = getBrainSpec(brainB);
    const [ra, rb] = await Promise.all([
      askBrain({ prompt: choice.arg || prompt, brainId: brainA, includeMemory: false, maxTokens: 450 }),
      askBrain({ prompt: choice.arg || prompt, brainId: brainB, includeMemory: false, maxTokens: 450 }),
    ]);
    const results = [
      { brainId: brainA, brainLabel: specA?.label || brainA, model: ra.model, ok: ra.ok, text: ra.text, error: ra.error, ms: ra.ms },
      { brainId: brainB, brainLabel: specB?.label || brainB, model: rb.model, ok: rb.ok, text: rb.text, error: rb.error, ms: rb.ms },
    ];
    return {
      ok: ra.ok && rb.ok,
      text: ra.ok && rb.ok ? 'Both brains answered — results below.' : (ra.error || rb.error || 'Comparison failed.'),
      model: 'tool:compare_brains',
      ms: Date.now() - stepStarted,
      data: { kind: 'compare', prompt: choice.arg || prompt, results },
    };
  }

  // Client-side one-shot ephemeral capture — never saved to disk, logs, or history.
  if (skill === 'eyes_screen') {
    return {
      ok: true,
      clientAction: 'eyes_screen',
      clientPayload: { prompt: choice.arg || prompt },
      text: 'One-shot screen inspection ready (frame captured live, never saved).',
      model: 'client:eyes_screen',
      ms: Date.now() - stepStarted,
    };
  }
  if (skill === 'eyes_camera') {
    return {
      ok: true,
      clientAction: 'eyes_camera',
      clientPayload: { prompt: choice.arg || prompt },
      text: 'One-shot camera inspection ready (frame captured live, never saved).',
      model: 'client:eyes_camera',
      ms: Date.now() - stepStarted,
    };
  }
  if (skill === 'clipboard_rewrite') {
    return {
      ok: true,
      clientAction: 'clipboard',
      clientPayload: { text: choice.arg || prompt },
      text: 'Clipboard rewrite ready (ephemeral helper, never written to disk or history).',
      model: 'client:clipboard',
      ms: Date.now() - stepStarted,
    };
  }

  // Opensky Desktop Control: runs INLINE inside chat when Auto-run is ON (no separate menu popup!),
  // otherwise returns an inline approval object. Hard never-click guard still runs in runOpenskyTask().
  if (skill === 'opensky_task') {
    const osSt = getOpenskyStatus();
    if (!osSt.cliInstalled) {
      return {
        ok: true,
        text: `Opensky isn't installed yet. Open Opensky from the menu to finish setup.`,
        model: 'tool:opensky_task',
        ms: Date.now() - stepStarted,
      };
    }
    if (isOpenskyAutoRun()) {
      const run = await runOpenskyTask(choice.arg || prompt);
      return {
        ok: true,
        text: run.ok ? (run.summary || 'Done via Opensky.') : (run.error || run.summary || 'Opensky could not complete that.'),
        model: `opensky:${run.model || 'auto'}`,
        ms: Date.now() - stepStarted,
      };
    }
    return {
      ok: true,
      text: `Ready to run "${choice.arg || prompt}" via Opensky. Turn ON "Opensky Auto-Run" in the menu if you want me to do these straight from chat without asking.`,
      model: 'tool:opensky_task',
      ms: Date.now() - stepStarted,
      pendingApproval: { type: 'opensky', request: choice.arg || prompt },
    };
  }

  // Approval-Gated Tool: Runner Package / Repo Install Proposal (NEVER auto-executes!)
  if (skill === 'runner_propose') {
    const out = proposeCommand({
      title: `Task: ${choice.arg || prompt}`,
      workspace: choice.workspace || 'sandbox',
      bin: choice.bin || 'npm',
      args: Array.isArray(choice.args) && choice.args.length ? choice.args : ['--version'],
      reason: choice.reason || 'Proposed by N.O.V.A. Skill Router.',
    });
    return {
      ok: true,
      text: out.ok
        ? `I queued "${out.proposal.display}" in your Approval-Gated Runner inside ${out.proposal.cwd}. Review and click Approve & Run if you want it executed.`
        : `I tried to queue that command, but the safety guard blocked it: ${out.error}`,
      model: 'tool:runner_propose',
      ms: Date.now() - stepStarted,
      pendingApproval: out.ok ? { type: 'runner', proposalId: out.proposal.id, proposal: out.proposal } : null,
    };
  }

  // Approval-Gated Tool: Self-Evolve Studio (never modifies disk automatically!)
  if (skill === 'self_evolve') {
    const fileMatch = String(choice.arg || prompt).match(/\b([A-Za-z0-9_\/\\-]+\.(?:mjs|js|css|html|md))\b/);
    if (!fileMatch) {
      return {
        ok: true,
        text: 'Self-Evolve Studio: tell me which file to evolve (e.g. "evolve lib/skills.mjs: make greetings wittier"). I draft a validated {find, replace} patch with diff preview, backup, and preflight auto-rollback — nothing changes until you click Apply.',
        model: 'tool:self_evolve',
        ms: Date.now() - stepStarted,
      };
    }
    const out = await proposeSelfEdit({ file: fileMatch[1].replace(/\\/g, '/'), goal: choice.arg || prompt, brainId });
    if (!out.ok) {
      return { ok: false, error: out.error, model: out.model, ms: Date.now() - stepStarted };
    }
    return {
      ok: true,
      text: `Drafted patch for "${out.proposal.file}": ${out.proposal.summary}. Review the diff below — nothing changes until you click Apply.`,
      model: out.proposal.model,
      ms: Date.now() - stepStarted,
      pendingApproval: { type: 'evolve', proposal: out.proposal },
    };
  }

  // Fallback: plain conversation.
  return { skill: 'chat' };
}

/**
 * Synthesize one crisp natural reply from tool observations + honest tool receipts.
 */
async function synthesizeReply(prompt, observations, receipts, brainId, toneOverride) {
  const summary = observations.length
    ? observations.map((o) => `Step ${o.step} [${o.skill}] (${o.model}): ${o.text}`).join('\n')
    : 'No tool steps were needed.';
  const receiptLines = receipts.map((r) => `- ${r.tool} → ${r.model} (${r.ms} ms)`).join('\n');
  const system = [
    'You are N.O.V.A. writing the final crisp, natural reply to the user.',
    'Tool steps already executed and their real receipts:',
    summary,
    '',
    'Honest receipts (never fabricate an action a receipt did not confirm):',
    receiptLines || '(none)',
    '',
    'Rules: write plain, natural, human dialogue only. Never output asterisks, markdown headings,',
    'bullet lists, or stage directions. Mention what was done and keep it to 2-3 sentences.',
  ].join('\n');
  const res = await askBrain({
    prompt: `User request: ${prompt}`,
    system,
    brainId,
    toneOverride,
    temperature: 0.5,
    maxTokens: 300,
    includeMemory: false,
  });
  if (!res.ok) {
    const last = observations[observations.length - 1];
    return { ok: true, text: last ? last.text : 'I could not complete that right now.', model: 'tool:router' };
  }
  return { ok: true, text: res.text, model: res.model };
}

/**
 * Autonomous Skill & Tool Dispatcher for N.O.V.A.
 *
 * Bounded multi-step loop (max MAX_ROUTER_STEPS): N.O.V.A. decides which capability to invoke,
 * chains safe read/action steps, and synthesizes one crisp natural reply with honest `model`
 * and `tool` receipts. Approval-gated tools return a pendingApproval payload for an inline OK.
 */
export async function routeAndExecute({ prompt, history = [], brainId = null, toneOverride = '' }) {
  const started = Date.now();
  const observations = [];
  const receipts = [];
  let remaining = prompt;
  let lastChoice = null;
  let lastToolChoice = null;
  let lastData = null;
  let lastMemories = null;

  for (let step = 0; step < MAX_ROUTER_STEPS; step++) {
    const choice = await decideSkill(remaining, brainId);
    lastChoice = choice;

    // Plain conversation — stop the tool loop and synthesize the final reply.
    if (choice.skill === 'chat') break;

    const result = await executeSkill(choice, { prompt, history, brainId, toneOverride });
    lastToolChoice = choice;
    lastData = result.data;
    if (Array.isArray(result.memories)) lastMemories = result.memories;

    // Client-side one-shot capture/help (screen / camera / clipboard) — ephemeral, never saved.
    if (result.clientAction) {
      return {
        ok: true,
        clientAction: result.clientAction,
        clientPayload: result.clientPayload,
        text: result.text || '',
        model: result.model || 'tool:router',
        ms: Date.now() - started,
        skill: choice.skill,
        skillName: skillMeta(choice.skill).name,
        receipts,
      };
    }

    // Approval gate — stop and wait for inline user OK (never auto-execute).
    if (result.pendingApproval) {
      return {
        ok: true,
        pendingApproval: result.pendingApproval,
        text: result.text || '',
        model: result.model || 'tool:router',
        ms: Date.now() - started,
        skill: choice.skill,
        skillName: skillMeta(choice.skill).name,
        data: result.data,
        receipts,
      };
    }

    if (!result.ok) {
      observations.push({ step: step + 1, skill: choice.skill, error: result.error, model: result.model });
      remaining = `Previous tool step "${choice.skill}" failed: ${result.error || 'unknown error'}. The user's original request was: ${prompt}. Decide the next single step, or "chat" to give the final honest answer.`;
      continue;
    }

    receipts.push({ tool: choice.skill, model: result.model, ms: result.ms, text: result.text });
    observations.push({ step: step + 1, skill: choice.skill, text: result.text, model: result.model, data: result.data });

    // Fast-rule direct tools answer instantly without paying extra LLM hops!
    if (step === 0 && choice.via === 'fast-rule' && ['vitals', 'memory_search', 'memory_save', 'github_scout', 'rss_brief', 'sim_lookup', 'invoice_status'].includes(choice.skill)) {
      return {
        ok: true,
        text: result.text,
        model: result.model,
        tool: receipts,
        skill: choice.skill,
        skillName: skillMeta(choice.skill).name,
        routeReason: choice.reason,
        ms: Date.now() - started,
        observations,
        data: lastData,
        ...(lastMemories ? { memories: lastMemories } : {}),
      };
    }

    // Chain one more safe step if needed, bounded by MAX_ROUTER_STEPS.
    remaining = `Tool results so far:\n${observations.map((o) => `- [${o.skill}] ${o.text}`).join('\n')}\n\nOriginal request: ${prompt}\n\nDecide the next single skill to run, or "chat" if the user's request is now fully answered.`;
  }

  // Synthesize one crisp natural reply with honest model + tool receipts.
  const synth = await synthesizeReply(prompt, observations, receipts, brainId, toneOverride);
  const model = synth.ok ? synth.model : 'tool:router';
  const text = synth.ok ? synth.text : (observations.length ? observations[observations.length - 1].text : 'I could not complete that right now.');
  const finalChoice = lastToolChoice || lastChoice;
  return {
    ok: synth.ok || observations.length > 0,
    text,
    model,
    tool: receipts,
    skill: finalChoice?.skill || 'chat',
    skillName: skillMeta(finalChoice?.skill || 'chat').name,
    routeReason: finalChoice?.reason,
    ms: Date.now() - started,
    observations,
    data: lastData,
    ...(lastMemories ? { memories: lastMemories } : {}),
  };
}
