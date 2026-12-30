/**
 * Side-by-side brain scoreboard CLI for N.O.V.A.
 * Usage: node compare.mjs "Explain quantum entanglement in 2 sentences" freellmapi ollama
 */
import { loadConfig, getConfig } from './lib/config.mjs';
import { askBrain } from './lib/brain.mjs';

loadConfig();
const cfg = getConfig();
const args = process.argv.slice(2);
const prompt = args[0] || 'Explain why the sky is blue in two crisp, human sentences.';
const brainKeys = Object.keys(cfg.brains || {});
const brainA = args[1] || cfg.boot_brain || brainKeys[0];
const brainB = args[2] || brainKeys.find((k) => k !== brainA) || brainA;

console.log(`\nComparing "${brainA}" vs "${brainB}"\nPrompt: ${prompt}\n`);
const [a, b] = await Promise.all([
  askBrain({ prompt, brainId: brainA, includeMemory: false, maxTokens: 350 }),
  askBrain({ prompt, brainId: brainB, includeMemory: false, maxTokens: 350 }),
]);

for (const r of [a, b]) {
  console.log(`=== ${r.brainLabel || r.brainId} | model: ${r.model} | ${r.ms} ms ===`);
  console.log(r.ok ? r.text : `ERROR: ${r.error}`);
  console.log('');
}
