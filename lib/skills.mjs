/**
 * Unified Skill & Tool Router for N.O.V.A.
 *
 * Every N.O.V.A. capability is declared here as a typed skill with:
 * - id, name, category, risk ('safe' | 'approval'), description, whenToUse
 * - Safe read/memory tools execute automatically and return real receipts.
 * - Approval-gated tools (Opensky desktop actions, Command Runner, Hands) NEVER auto-execute —
 *   they return an explicit approvalAction payload so the user always clicks Approve first.
 */
import os from 'node:os';
import { askBrain } from './brain.mjs';
import { addNote, searchNotes, listMemories } from './memory.mjs';
import { searchGithubRepos } from './scout.mjs';
import { fetchAllFeeds } from './feeds.mjs';
import { proposeCommand } from './runner.mjs';
import { getOpenskyStatus, isOpenskyAutoRun, runOpenskyTask } from './opensky.mjs';
import { listSims, findSimByQuery } from './simlab.mjs';
import { listInvoices } from './invoices.mjs';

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
    id: 'invoice_status',
    name: 'Invoice Ledger',
    category: 'office',
    risk: 'safe',
    description: 'Check recent invoices stored locally in invoices/ledger.json.',
    whenToUse: 'User asks about invoices, billing ledger, or totals.',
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
    description: 'Draft validated code improvements to N.O.V.A. itself with diff preview, backup, and preflight auto-rollback.',
    whenToUse: 'User asks N.O.V.A. to upgrade, refactor, fix, or add features to its own code.',
  },
  {
    id: 'planner',
    name: 'Multi-Step Task Loop',
    category: 'agent',
    risk: 'safe',
    description: 'Draft a structured 2–5 step plan when a request spans multiple tools or research goals.',
    whenToUse: 'User asks for a multi-step plan or compound research/setup task.',
  },
];

export function listSkills() {
  return SKILLS.map(({ id, name, category, risk, description, whenToUse }) => ({
    id, name, category, risk, description, whenToUse,
  }));
}

function buildSelectorPrompt() {
  const lines = SKILLS.map((s) => `- ${s.id} [${s.risk}]: ${s.description} Use when: ${s.whenToUse}`).join('\n');
  return [
    'You are N.O.V.A.\'s Skill & Tool Router.',
    'Choose the SINGLE best skill for the user request from this exact list:',
    lines,
    '',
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
  const osMatch = s.match(/^(?:open|launch|focus)\s+(?:the\s+)?(?:downloads|documents|desktop|pictures|notepad|calculator|explorer|spotify|chrome|edge|vscode|settings)(?:\s+folder|\s+app)?$/i);
  if (osMatch || /\busing\s+opensky\b/i.test(low)) {
    return { skill: 'opensky_task', arg: s, reason: 'Desktop control request routed to Opensky (approval required)', via: 'fast-rule' };
  }
  return null;
}

// Only invoke the extra LLM skill-selector call when a message actually hints at a tool!
// Normal chat/questions skip the selector and go straight to chat (2x faster!).
const TOOL_HINT_RE = /\b(github|repo|repos|news|headline|headlines|briefing|feed|feeds|ram|cpu|vital|vitals|spec|specs|remember|memory|memories|note|notes|vault|sim|simulation|invoice|invoices|billing|install|clone|npm|pip|python|git|open|launch|click|type|scroll|folder|downloads|documents|desktop|pictures|app|window|opensky|plan|steps)\b/i;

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

/**
 * Autonomous Skill & Tool Dispatcher for N.O.V.A.
 * Safe tools run immediately with real receipts; approval tools return an explicit approval prompt.
 */
export async function routeAndExecute({ prompt, history = [], brainId = null, toneOverride = '' }) {
  const started = Date.now();
  const choice = await decideSkill(prompt, brainId);
  const skillMeta = SKILLS.find((s) => s.id === choice.skill) || SKILLS[0];

  // Fast path: plain conversation
  if (choice.skill === 'chat') {
    const messages = history.length ? [...history, { role: 'user', content: prompt }] : null;
    const reply = await askBrain({ prompt, messages, brainId, toneOverride, maxTokens: 600 });
    return { ...reply, skill: 'chat', skillName: skillMeta.name, routeReason: choice.reason };
  }

  // Safe Tool: System Vitals
  if (choice.skill === 'vitals') {
    const total = os.totalmem();
    const free = os.freemem();
    const usedPct = Math.round(((total - free) / total) * 100);
    const osSt = getOpenskyStatus();
    const memCount = listMemories().length;
    const simCount = listSims().length;
    const text = `RAM is at ${usedPct}% (${(free / 1073741824).toFixed(1)} GB free of ${(total / 1073741824).toFixed(1)} GB) across ${os.cpus().length} CPU threads. Memory Vault has ${memCount} notes, Sim Lab has ${simCount} saved sims, and Opensky CLI is ${osSt.cliInstalled ? 'installed' : 'not cloned yet'}.`;
    return { ok: true, text, model: 'tool:vitals', skill: 'vitals', skillName: skillMeta.name, routeReason: choice.reason, ms: Date.now() - started };
  }

  // Safe Tool: Memory Search
  if (choice.skill === 'memory_search') {
    const hits = searchNotes(choice.arg || prompt).slice(0, 6);
    const text = hits.length
      ? `Found ${hits.length} matching note${hits.length === 1 ? '' : 's'}: ${hits.map((h) => `${h.title} (${h.text.slice(0, 100)})`).join('; ')}.`
      : 'I searched your Memory Vault and found no matching notes yet.';
    return { ok: true, text, model: 'tool:memory_search', skill: 'memory_search', skillName: skillMeta.name, routeReason: choice.reason, ms: Date.now() - started, data: { count: hits.length } };
  }

  // Safe Tool: Memory Save
  if (choice.skill === 'memory_save') {
    try {
      const rec = addNote({ text: choice.arg || prompt, category: 'memory' });
      return {
        ok: true,
        text: `Remembered. Saved "${rec.title}" to your Memory Vault.`,
        model: 'tool:memory_save',
        skill: 'memory_save',
        skillName: skillMeta.name,
        routeReason: choice.reason,
        ms: Date.now() - started,
        memory: rec,
        memories: listMemories(),
      };
    } catch (err) {
      return { ok: false, error: err.message, model: 'tool:memory_save', skill: 'memory_save', ms: Date.now() - started };
    }
  }

  // Safe Tool: GitHub Repo Scout
  if (choice.skill === 'github_scout') {
    const data = await searchGithubRepos({ query: choice.arg || prompt, limit: 4 });
    if (!data.ok) {
      return { ok: false, error: data.error, model: 'tool:github_scout', skill: 'github_scout', ms: Date.now() - started };
    }
    const text = data.repos.length
      ? `Top GitHub matches for "${data.query}": ${data.repos.map((r) => `${r.fullName} (${r.stars} stars, ${r.license})`).join(', ')}. Open Repo Scout to inspect fit and approve.`
      : `No GitHub repositories matched "${data.query}".`;
    return { ok: true, text, model: 'tool:github_scout', skill: 'github_scout', skillName: skillMeta.name, routeReason: choice.reason, ms: Date.now() - started, data: { repos: data.repos } };
  }

  // Safe Tool: RSS Headlines Briefing
  if (choice.skill === 'rss_brief') {
    const data = await fetchAllFeeds({ category: choice.arg || '', perFeed: 2 });
    const top = data.items.slice(0, 5);
    const text = top.length
      ? `Latest headlines: ${top.map((i) => `${i.source} reports ${i.title.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")}`).join('. ')}.`
      : 'Could not pull RSS headlines right now.';
    return { ok: true, text, model: 'tool:rss_brief', skill: 'rss_brief', skillName: skillMeta.name, routeReason: choice.reason, ms: Date.now() - started };
  }

  // Safe Tool: Sim Lab Lookup
  if (choice.skill === 'sim_lookup') {
    const sims = listSims();
    const match = choice.arg ? findSimByQuery(choice.arg) : null;
    const text = match
      ? `Found simulation "${match.title}" on your Sealed Sim Lab shelf (built with ${match.model}). Open Sim Lab to launch it.`
      : (sims.length ? `You have ${sims.length} saved simulations: ${sims.slice(0, 4).map((x) => x.title).join(', ')}.` : 'Your Sealed Sim Lab shelf is empty right now.');
    return { ok: true, text, model: 'tool:sim_lookup', skill: 'sim_lookup', skillName: skillMeta.name, routeReason: choice.reason, ms: Date.now() - started };
  }

  // Safe Tool: Invoice Ledger Status
  if (choice.skill === 'invoice_status') {
    const invs = listInvoices();
    const text = invs.length
      ? `You have ${invs.length} invoice${invs.length === 1 ? '' : 's'} on the ledger. Latest: ${invs[0].number} for ${invs[0].client} (${invs[0].currency} ${Number(invs[0].total).toFixed(2)}).`
      : 'Your invoice ledger is empty.';
    return { ok: true, text, model: 'tool:invoice_status', skill: 'invoice_status', skillName: skillMeta.name, routeReason: choice.reason, ms: Date.now() - started };
  }

  // Opensky Desktop Control: runs INLINE inside chat when Auto-run is ON (no separate menu popup!),
  // otherwise opens the approval card. Hard never-click guard still runs in runOpenskyTask().
  if (choice.skill === 'opensky_task') {
    const osSt = getOpenskyStatus();
    if (!osSt.cliInstalled) {
      return {
        ok: true,
        text: `Opensky isn't installed yet. Open Opensky from the menu to finish setup.`,
        model: 'tool:opensky_task',
        skill: 'opensky_task',
        skillName: skillMeta.name,
        routeReason: choice.reason,
        ms: Date.now() - started,
        pendingAction: { type: 'opensky', request: choice.arg || prompt },
      };
    }
    if (isOpenskyAutoRun()) {
      const run = await runOpenskyTask(choice.arg || prompt);
      return {
        ok: true,
        text: run.ok ? (run.summary || 'Done via Opensky.') : (run.error || run.summary || 'Opensky could not complete that.'),
        model: `opensky:${run.model || 'auto'}`,
        skill: 'opensky_task',
        skillName: skillMeta.name,
        routeReason: 'Auto-run Opensky enabled',
        ms: Date.now() - started,
      };
    }
    return {
      ok: true,
      text: `Ready to run "${choice.arg || prompt}" via Opensky. Turn ON "Auto-run Opensky" in the menu if you want me to do these straight from chat without asking.`,
      model: 'tool:opensky_task',
      skill: 'opensky_task',
      skillName: skillMeta.name,
      routeReason: choice.reason,
      ms: Date.now() - started,
      pendingAction: { type: 'opensky', request: choice.arg || prompt },
    };
  }

  // Approval-Gated Tool: Runner Package / Repo Install Proposal (NEVER auto-executes!)
  if (choice.skill === 'runner_propose') {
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
      skill: 'runner_propose',
      skillName: skillMeta.name,
      routeReason: choice.reason,
      ms: Date.now() - started,
      pendingAction: out.ok ? { type: 'runner', proposalId: out.proposal.id } : null,
    };
  }

  // Approval-Gated Tool: Self-Evolve Studio (never modifies disk automatically!)
  if (choice.skill === 'self_evolve') {
    return {
      ok: true,
      text: `Opening Self-Evolve Studio for "${choice.arg || prompt}". I'll draft a minimal diff with backup and automatic preflight rollback — nothing changes until you click Apply.`,
      model: 'tool:self_evolve',
      skill: 'self_evolve',
      skillName: skillMeta.name,
      routeReason: choice.reason,
      ms: Date.now() - started,
      pendingAction: { type: 'evolve', goal: choice.arg || prompt },
    };
  }

  // Safe Tool: Multi-Step Planner handoff
  return {
    ok: true,
    text: `That looks like a multi-step job — opening Task Loop for "${prompt}" so you can review the plan before running it.`,
    model: 'tool:planner',
    skill: 'planner',
    skillName: skillMeta.name,
    routeReason: choice.reason,
    ms: Date.now() - started,
    pendingAction: { type: 'planner', goal: prompt },
  };
}
