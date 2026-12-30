import { askBrain } from './brain.mjs';
import { searchNotes, addNote } from './memory.mjs';
import { searchGithubRepos } from './scout.mjs';
import { fetchAllFeeds } from './feeds.mjs';
import { proposeCommand } from './runner.mjs';

export const MAX_PLAN_STEPS = 5;
const ALLOWED_TOOLS = new Set([
  'memory_search',
  'github_scout',
  'rss_brief',
  'think',
  'memory_save',
  'runner_propose',
]);

/**
 * Validate and clamp an LLM-generated plan strictly in code.
 */
export function sanitizePlan(rawSteps) {
  if (!Array.isArray(rawSteps)) return [];
  const out = [];
  for (const s of rawSteps) {
    if (out.length >= MAX_PLAN_STEPS) break;
    if (!s || typeof s !== 'object') continue;
    const tool = String(s.tool || 'think').trim().toLowerCase();
    if (!ALLOWED_TOOLS.has(tool)) continue;
    out.push({
      step: out.length + 1,
      tool,
      title: String(s.title || tool).slice(0, 90),
      input: String(s.input || '').slice(0, 260),
      bin: s.bin ? String(s.bin) : undefined,
      args: Array.isArray(s.args) ? s.args.slice(0, 10).map((x) => String(x)) : undefined,
      workspace: s.workspace ? String(s.workspace) : undefined,
      requiresApproval: tool === 'runner_propose',
    });
  }
  return out;
}

const PLAN_SYSTEM = [
  'You are N.O.V.A.\'s lightweight task planner.',
  `Break the user's goal into 2 to ${MAX_PLAN_STEPS} concrete steps using ONLY these tools:`,
  '- memory_search: search local Memory Vault (input = search keywords)',
  '- github_scout: search public GitHub repos (input = search query)',
  '- rss_brief: read latest headline-only RSS feeds (input = optional category: tech, world, science)',
  '- think: analyze or synthesize results from earlier steps (input = short instruction)',
  '- memory_save: save a concise takeaway into Memory Vault (input = text to remember)',
  '- runner_propose: ONLY queue (never run!) a safe command proposal (bin: npm|python|git, args: string[], workspace: short-slug)',
  'Return ONLY a strict JSON array of step objects: [{"tool":"...","title":"...","input":"..."}]. No markdown fences or extra text.',
].join('\n');

export async function createPlan(goal, brainId = null) {
  const cleanGoal = String(goal || '').trim();
  if (!cleanGoal) return { ok: false, error: 'Goal is empty.' };

  const res = await askBrain({
    prompt: `Goal: ${cleanGoal}`,
    brainId,
    system: PLAN_SYSTEM,
    temperature: 0.25,
    maxTokens: 550,
    includeMemory: false,
  });
  if (!res.ok) return { ok: false, error: res.error, model: res.model };

  const jsonText = res.text.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/, '').trim();
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    const match = jsonText.match(/\[[\s\S]*\]/);
    if (match) {
      try { parsed = JSON.parse(match[0]); } catch { parsed = null; }
    }
  }
  const steps = sanitizePlan(parsed);
  if (!steps.length) {
    return {
      ok: true,
      goal: cleanGoal,
      model: res.model,
      ms: res.ms,
      steps: [
        { step: 1, tool: 'memory_search', title: 'Check existing memory notes', input: cleanGoal, requiresApproval: false },
        { step: 2, tool: 'think', title: 'Draft concise action summary', input: cleanGoal, requiresApproval: false },
      ],
    };
  }
  return { ok: true, goal: cleanGoal, steps, model: res.model, ms: res.ms };
}

/**
 * Execute an approved plan step-by-step (max 5 steps).
 * runner_propose ONLY queues a pending proposal in the Approval-Gated Runner — never executes!
 */
export async function executePlan({ goal = '', steps = [], brainId = null }) {
  const safeSteps = sanitizePlan(steps);
  if (!safeSteps.length) return { ok: false, error: 'No valid steps to execute.' };

  const receipts = [];
  const contextLines = [];

  for (const s of safeSteps) {
    const t0 = Date.now();
    try {
      if (s.tool === 'memory_search') {
        const hits = searchNotes(s.input || goal).slice(0, 5);
        const summary = hits.length
          ? hits.map((h) => `${h.title}: ${h.text.slice(0, 120)}`).join(' | ')
          : 'No matching notes found.';
        receipts.push({ ...s, ok: true, ms: Date.now() - t0, receipt: summary });
        contextLines.push(`Step ${s.step} (memory_search): ${summary}`);
      } else if (s.tool === 'github_scout') {
        const data = await searchGithubRepos({ query: s.input || goal, limit: 4 });
        const summary = data.ok && data.repos.length
          ? data.repos.map((r) => `${r.fullName} (★${r.stars}, ${r.license}): ${r.description.slice(0, 90)}`).join(' | ')
          : (data.error || 'No repos found.');
        receipts.push({ ...s, ok: data.ok, ms: Date.now() - t0, receipt: summary });
        contextLines.push(`Step ${s.step} (github_scout): ${summary}`);
      } else if (s.tool === 'rss_brief') {
        const data = await fetchAllFeeds({ category: s.input || '', perFeed: 2 });
        const summary = data.items.length
          ? data.items.slice(0, 5).map((i) => `[${i.source}] ${i.title}`).join(' | ')
          : 'No RSS headlines fetched.';
        receipts.push({ ...s, ok: true, ms: Date.now() - t0, receipt: summary });
        contextLines.push(`Step ${s.step} (rss_brief): ${summary}`);
      } else if (s.tool === 'memory_save') {
        const rec = addNote({ title: s.title || 'Planner Note', text: s.input || contextLines.slice(-1)[0] || goal, category: 'plan' });
        const summary = `Saved "${rec.title}" (${rec.file})`;
        receipts.push({ ...s, ok: true, ms: Date.now() - t0, receipt: summary });
        contextLines.push(`Step ${s.step} (memory_save): ${summary}`);
      } else if (s.tool === 'runner_propose') {
        const out = proposeCommand({
          title: s.title,
          workspace: s.workspace || 'task-sandbox',
          bin: s.bin || 'npm',
          args: s.args || ['--version'],
          reason: `Proposed by N.O.V.A. Task Loop for goal: ${goal}`,
        });
        const summary = out.ok
          ? `Queued for your approval in Runner: "${out.proposal.display}" (NOT executed).`
          : `Blocked proposal: ${out.error}`;
        receipts.push({ ...s, ok: out.ok, ms: Date.now() - t0, receipt: summary, pendingApproval: out.ok });
        contextLines.push(`Step ${s.step} (runner_propose): ${summary}`);
      } else {
        const ai = await askBrain({
          prompt: [
            `Goal: ${goal}`,
            `Instruction: ${s.input || 'Summarize findings concisely in 2-3 plain-English sentences.'}`,
            contextLines.length ? `Findings so far:\n${contextLines.join('\n')}` : '',
          ].filter(Boolean).join('\n\n'),
          brainId,
          includeMemory: false,
          maxTokens: 320,
        });
        const summary = ai.ok ? ai.text : `Error: ${ai.error}`;
        receipts.push({ ...s, ok: ai.ok, ms: Date.now() - t0, model: ai.model, receipt: summary });
        contextLines.push(`Step ${s.step} (think): ${summary}`);
      }
    } catch (err) {
      receipts.push({ ...s, ok: false, ms: Date.now() - t0, receipt: err.message });
    }
  }

  const finalStep = receipts.filter((r) => r.tool === 'think').slice(-1)[0];
  return {
    ok: true,
    goal,
    receipts,
    summary: finalStep?.receipt || receipts[receipts.length - 1]?.receipt || 'Task loop completed.',
  };
}
