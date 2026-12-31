/**
 * Deterministic bare-phrase voice routes (NO LLM call needed!).
 * Interrupt words ("stop", "wait", "quiet") bypass the speech finish buffer immediately.
 */

export const INTERRUPT_RE = /^(?:stop|wait|hold on|quiet|silence|cancel|shut up|pause)$/i;

export function isInterrupt(text) {
  return INTERRUPT_RE.test(String(text || '').trim().replace(/[.!?,]+$/g, ''));
}

export function matchRoute(rawText) {
  const clean = String(rawText || '').trim();
  const low = clean.toLowerCase().replace(/[.!?]+$/g, '').trim();
  if (!low) return null;

  if (isInterrupt(low)) return { type: 'interrupt' };

  // Brain switching
  if (/^(?:which|what)\s+brain\b/.test(low)) return { type: 'which_brain' };
  let m = low.match(/^(?:switch|change|swap)\s+(?:brain\s+)?(?:to\s+)?(.+)$/);
  if (m) return { type: 'switch_brain', target: m[1].trim() };
  if (/^switch\s+back$/.test(low)) return { type: 'switch_brain', target: 'back' };

  // Memory Vault
  m = clean.match(/^(?:remember(?:\s+that)?|save(?:\s+note|\s+memory)?|note\s+that)[:\s]+(.+)$/i);
  if (m) return { type: 'remember', text: m[1].trim() };
  if (/^(?:open|show|dive(?:\s+into)?)\s+(?:my\s+)?(?:memory|memories|mind|vault|brain)$/.test(low)) {
    return { type: 'dive' };
  }

  // Stage switching (Orb / Humanoid / Palette)
  if (/^(?:switch\s+to\s+|show\s+|open\s+)?(?:the\s+)?orb(?:\s+mode)?$/.test(low)) return { type: 'stage', stage: 'orb' };
  if (/^(?:switch\s+to\s+|show\s+|open\s+)?(?:the\s+)?(?:humanoid|sentinel|body)(?:\s+mode)?$/.test(low)) return { type: 'stage', stage: 'sentinel' };
  if (/\b(?:ultron|crimson|red)\s+(?:mode|palette|theme)\b/.test(low)) return { type: 'palette', palette: 'ultron' };
  if (/\b(?:nova|jarvis|cyan|blue)\s+(?:mode|palette|theme)\b/.test(low)) return { type: 'palette', palette: 'jarvis' };

  // Sealed Sim Lab
  m = clean.match(/^(?:pull\s+up|reopen|load)\s+(?:the\s+)?(.+?)\s+(?:sim|simulation)$/i);
  if (m) return { type: 'open_sim', query: m[1].trim() };
  if (/^(?:open|show)\s+(?:the\s+)?(?:sim\s+lab|simulation\s+lab|simulations|sims)$/.test(low)) return { type: 'open_sim_lab' };

  // Eyes (click-only / explicit command)
  if (/\b(?:look\s+at|check|inspect|see|what'?s\s+on)\s+(?:my\s+)?screen\b/.test(low)) return { type: 'eyes_screen', prompt: clean };
  if (/\b(?:look\s+through|check|use|open)\s+(?:my\s+)?camera\b/.test(low)) return { type: 'eyes_camera', prompt: clean };

  // Clipboard helper
  if (/^put\s+my\s+clipboard\s+back$/.test(low)) return { type: 'clip_undo' };
  if (/^(?:open|show)\s+clipboard$/.test(low)) return { type: 'open_clip' };

  // Briefing, Vitals, Invoices, Scoreboard, Hands, Puzzle
  if (/^(?:open|show|give\s+me)\s+(?:the\s+)?(?:news|headlines|briefing|world\s+briefing|feeds)$/.test(low)) return { type: 'open_feeds' };
  if (/^(?:open|show|check)\s+(?:system\s+)?(?:vitals|status|specs|stats)$/.test(low)) return { type: 'open_vitals' };
  if (/^(?:open|show)\s+invoices?$/.test(low)) return { type: 'open_invoices' };
  if (/^(?:open|show)\s+(?:the\s+)?(?:scoreboard|compare)$/.test(low)) return { type: 'open_compare' };
  if (/^(?:open|show)\s+(?:hands|driver|safety\s+driver)$/.test(low)) return { type: 'open_hands' };
  if (/^(?:open|show)\s+(?:the\s+)?puzzle$/.test(low)) return { type: 'open_puzzle' };

  m = clean.match(/^(?:explore|scout|search|find)\s+github(?:\s+for)?\s+(.+)$/i);
  if (m) return { type: 'open_scout', query: m[1].trim() };
  if (/^(?:open|show)\s+(?:repo\s+scout|github\s+scout|github\s+explorer)$/.test(low)) return { type: 'open_scout', query: '' };

  if (/^(?:open|show)\s+(?:self[- ]?evolve|evolve|code\s+improver)$/.test(low)) return { type: 'open_evolve', goal: '' };
  m = clean.match(/^(?:evolve|self[- ]?improve)[:\s]+(.+)$/i);
  if (m) return { type: 'open_evolve', goal: m[1].trim() };

  if (/^(?:open|show|launch)\s+opensky$/.test(low)) return { type: 'open_opensky', request: '' };
  m = clean.match(/^opensky[:\s]+(.+)$/i);
  if (m) return { type: 'open_opensky', request: m[1].trim() };

  if (/^(?:open|show)\s+(?:task\s+loop|planner)$/.test(low)) return { type: 'open_planner', goal: '' };
  m = clean.match(/^plan[:\s]+(.+)$/i);
  if (m) return { type: 'open_planner', goal: m[1].trim() };

  if (/^(?:open|show)\s+(?:command\s+)?runner$/.test(low)) return { type: 'open_runner', prefill: null };
  m = clean.match(/^install\s+([@a-z0-9._/-]+)(?:\s+(?:with|via)\s+(npm|pip))?$/i);
  if (m) {
    const pkg = m[1].trim();
    const via = (m[2] || 'npm').toLowerCase();
    return {
      type: 'open_runner',
      prefill: via === 'pip'
        ? { title: `Install ${pkg} (pip)`, workspace: pkg.replace(/[^a-z0-9_-]/gi, '-'), bin: 'python', args: ['-m', 'pip', 'install', pkg], reason: 'User requested package install (pending approval).' }
        : { title: `Install ${pkg} (npm)`, workspace: pkg.replace(/[^a-z0-9_-]/gi, '-'), bin: 'npm', args: ['install', pkg], reason: 'User requested package install (pending approval).' },
    };
  }

  m = clean.match(/^ask\s+both\s+brains[:\s]+(.+)$/i);
  if (m) return { type: 'compare_prompt', prompt: m[1].trim() };

  return null;
}
