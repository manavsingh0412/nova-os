/**
 * Clean floating modal cards for N.O.V.A. modules.
 * Strictly HTML-escapes all untrusted/external data.
 */

export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const layer = () => document.getElementById('cardLayer');
const titleEl = () => document.getElementById('cardTitle');
const bodyEl = () => document.getElementById('cardBody');

export function openCard(title, html) {
  titleEl().textContent = title;
  bodyEl().innerHTML = html;
  layer().classList.add('open');
  layer().setAttribute('aria-hidden', 'false');
}

export function closeCard() {
  layer().classList.remove('open');
  layer().setAttribute('aria-hidden', 'true');
}

let _lastClipBefore = null;
export function hasClipUndo() {
  return _lastClipBefore !== null;
}

export async function undoClipboard(notify) {
  if (_lastClipBefore === null) {
    notify('No previous clipboard snapshot to restore.');
    return;
  }
  try {
    await navigator.clipboard.writeText(_lastClipBefore);
    notify('Clipboard restored to the previous version, sir.');
    _lastClipBefore = null;
  } catch {
    openCard('CLIPBOARD UNDO', `
      <div class="warn-banner">Browser blocked direct clipboard write. Copy your previous text below:</div>
      <textarea class="field-area" readonly>${esc(_lastClipBefore)}</textarea>
    `);
  }
}

export function showMemoryCard(m, onDelete) {
  openCard('MEMORY ORB', `
    <h3 style="margin:0 0 6px;color:var(--accent);">${esc(m.title)}</h3>
    <div class="muted">${esc(m.category || 'memory')} &middot; ${esc(m.file || '')} &middot; ${esc((m.createdAt || '').slice(0, 10))}</div>
    <p style="margin:12px 0;white-space:pre-wrap;">${esc(m.content || m.text || '')}</p>
    <div class="btn-row">
      ${m.id && m.file?.includes('captures/') ? `<button class="btn-ghost" id="delMemBtn" type="button">Delete Memory</button>` : ''}
      <button class="btn-primary" id="closeMemBtn" type="button">Close</button>
    </div>
  `);
  bodyEl().querySelector('#closeMemBtn')?.addEventListener('click', closeCard);
  bodyEl().querySelector('#delMemBtn')?.addEventListener('click', async () => {
    await onDelete(m.id);
    closeCard();
  });
}

export function showClipboardCard(onStatus) {
  openCard('CLIPBOARD HELPER (EPHEMERAL)', `
    <div class="warn-banner">Privacy rule: clipboard text is capped at 6,000 chars and is NEVER written to disk, logs, or chat history.</div>
    <label class="field-label">INPUT TEXT</label>
    <textarea id="clipIn" class="field-area" placeholder="Paste text or click Read Clipboard…"></textarea>
    <label class="field-label">INSTRUCTION</label>
    <input id="clipInst" class="field-input" value="Clean up grammar and make this crisp and natural.">
    <div class="btn-row">
      <button class="btn-ghost" id="clipReadBtn" type="button">Read Clipboard</button>
      <button class="btn-primary" id="clipRunBtn" type="button">Rewrite</button>
      <button class="btn-ghost" id="clipUndoBtn" type="button">Undo Last Write</button>
    </div>
    <div id="clipOut"></div>
  `);
  const clipIn = bodyEl().querySelector('#clipIn');
  const clipInst = bodyEl().querySelector('#clipInst');
  const clipOut = bodyEl().querySelector('#clipOut');

  bodyEl().querySelector('#clipReadBtn')?.addEventListener('click', async () => {
    try { clipIn.value = await navigator.clipboard.readText(); } catch { clipOut.innerHTML = '<div class="muted" style="margin-top:8px;">Browser blocked clipboard read — paste manually.</div>'; }
  });
  bodyEl().querySelector('#clipUndoBtn')?.addEventListener('click', () => undoClipboard(onStatus));
  bodyEl().querySelector('#clipRunBtn')?.addEventListener('click', async () => {
    clipOut.innerHTML = '<div class="muted" style="margin-top:10px;">Rewriting…</div>';
    const res = await fetch('/api/clip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: clipIn.value, instruction: clipInst.value }),
    });
    const j = await res.json();
    if (!j.ok) {
      clipOut.innerHTML = `<div class="warn-banner" style="margin-top:10px;">${esc(j.error)}</div>`;
      return;
    }
    clipOut.innerHTML = `
      <div class="grid-2" style="margin-top:12px;">
        <div><div class="field-label">BEFORE</div><textarea class="field-area" readonly>${esc(j.before)}</textarea></div>
        <div><div class="field-label">AFTER (${esc(j.model)} &middot; ${j.ms} ms)</div><textarea id="clipAfter" class="field-area">${esc(j.after)}</textarea></div>
      </div>
      <div class="btn-row"><button class="btn-primary" id="clipApplyBtn" type="button">Copy Result to Clipboard</button></div>
    `;
    clipOut.querySelector('#clipApplyBtn')?.addEventListener('click', async () => {
      _lastClipBefore = j.before;
      try {
        await navigator.clipboard.writeText(clipOut.querySelector('#clipAfter').value);
        onStatus('Clipboard updated. Say "put my clipboard back" to undo.');
      } catch {
        onStatus('Could not write directly to clipboard.');
      }
    });
  });
}

export async function showFeedsCard() {
  openCard('WORLD BRIEFING (RSS HEADLINES)', '<div class="muted">Fetching free public RSS/Atom headlines…</div>');
  const res = await fetch('/api/feeds');
  const data = await res.json();
  const list = (data.items || []).map((it) => `
    <div class="item-card">
      <div class="muted">${esc(it.source)} &middot; ${esc(it.category)} ${it.published ? '&middot; ' + esc(it.published) : ''}</div>
      <div style="font-weight:600;margin:4px 0;">
        ${it.link ? `<a href="${esc(it.link)}" target="_blank" rel="noopener noreferrer">${it.title}</a>` : it.title}
      </div>
      ${it.summary ? `<div style="color:var(--text-2);font-size:12px;">${it.summary}</div>` : ''}
    </div>
  `).join('');
  openCard('WORLD BRIEFING (RSS HEADLINES)', `
    <div class="warn-banner">${esc(data.notice || 'Headlines only (untrusted external feeds).')}</div>
    ${list || '<div class="muted">No headlines returned (check internet or feeds.json).</div>'}
  `);
}

export async function showInvoicesCard() {
  const res = await fetch('/api/invoices');
  const { invoices = [] } = await res.json();
  const rows = invoices.map((inv) => `
    <div class="item-card" style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
      <div>
        <div><strong>${esc(inv.number)}</strong> &middot; ${esc(inv.client)}</div>
        <div class="muted">${esc(inv.date)} &middot; ${esc(inv.currency)} ${Number(inv.total).toFixed(2)}</div>
      </div>
      <div style="display:flex;gap:8px;">
        <a href="/invoice-view/${esc(inv.number)}.html" target="_blank" rel="noopener noreferrer">HTML</a>
        ${inv.pdfFile ? `<a href="/invoice-view/${esc(inv.number)}.pdf" target="_blank" rel="noopener noreferrer">PDF</a>` : ''}
      </div>
    </div>
  `).join('');

  openCard('INVOICES & PDF LEDGER ($0 LOCAL)', `
    <label class="field-label">CLIENT</label>
    <input id="invClient" class="field-input" placeholder="Acme Corp">
    <div class="grid-2">
      <div><label class="field-label">LINE DESCRIPTION</label><input id="invDesc" class="field-input" value="AI Automation Build"></div>
      <div><label class="field-label">CURRENCY</label><input id="invCur" class="field-input" value="USD"></div>
    </div>
    <div class="grid-2">
      <div><label class="field-label">QTY</label><input id="invQty" class="field-input" type="number" value="1"></div>
      <div><label class="field-label">RATE</label><input id="invRate" class="field-input" type="number" value="15000"></div>
    </div>
    <div class="btn-row">
      <button class="btn-primary" id="invCreateBtn" type="button">Generate Invoice</button>
    </div>
    <div id="invMsg" class="muted" style="margin:8px 0;"></div>
    <div class="field-label" style="margin-top:14px;">LEDGER (${invoices.length})</div>
    ${rows || '<div class="muted">No invoices yet.</div>'}
  `);

  bodyEl().querySelector('#invCreateBtn')?.addEventListener('click', async () => {
    const msg = bodyEl().querySelector('#invMsg');
    msg.textContent = 'Generating locally (math recomputed in code)…';
    const r = await fetch('/api/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client: bodyEl().querySelector('#invClient').value || 'Client',
        currency: bodyEl().querySelector('#invCur').value || 'USD',
        items: [{
          description: bodyEl().querySelector('#invDesc').value || 'Service',
          qty: Number(bodyEl().querySelector('#invQty').value) || 1,
          rate: Number(bodyEl().querySelector('#invRate').value) || 0,
        }],
      }),
    });
    const j = await r.json();
    if (j.ok) showInvoicesCard();
    else msg.textContent = j.error || 'Failed to create invoice.';
  });
}

export function showCompareCard(brains = [], initialPrompt = '') {
  const opts = brains.map((b) => `<option value="${esc(b.id)}">${esc(b.label)} (${esc(b.model)})</option>`).join('');
  openCard('BRAIN SCOREBOARD (SIDE BY SIDE)', `
    <label class="field-label">PROMPT</label>
    <input id="cmpPrompt" class="field-input" value="${esc(initialPrompt || 'Explain why the sky is blue in two human sentences.')}">
    <div class="grid-2">
      <div><label class="field-label">BRAIN A</label><select id="cmpA" class="drawer-select">${opts}</select></div>
      <div><label class="field-label">BRAIN B</label><select id="cmpB" class="drawer-select">${opts}</select></div>
    </div>
    <div class="btn-row"><button class="btn-primary" id="cmpRunBtn" type="button">Compare Brains</button></div>
    <div id="cmpOut" style="margin-top:12px;"></div>
  `);
  const selB = bodyEl().querySelector('#cmpB');
  if (brains.length > 1 && selB) selB.selectedIndex = 1;
  bodyEl().querySelector('#cmpRunBtn')?.addEventListener('click', async () => {
    const out = bodyEl().querySelector('#cmpOut');
    out.innerHTML = '<div class="muted">Running both brains in parallel…</div>';
    const r = await fetch('/api/compare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: bodyEl().querySelector('#cmpPrompt').value,
        brainA: bodyEl().querySelector('#cmpA').value,
        brainB: bodyEl().querySelector('#cmpB').value,
      }),
    });
    const j = await r.json();
    out.innerHTML = `<div class="grid-2">${(j.results || []).map((x) => `
      <div class="item-card">
        <div class="muted">${esc(x.brainLabel || x.brainId)} &middot; ${esc(x.model)} &middot; ${x.ms} ms</div>
        <div style="margin-top:6px;">${esc(x.ok ? x.text : 'ERROR: ' + x.error)}</div>
      </div>
    `).join('')}</div>`;
  });
}

export async function showHandsCard() {
  const pol = await (await fetch('/api/hands/policy')).json();
  openCard('HANDS CAREFUL DRIVER', `
    <div class="warn-banner">Default mode: <strong>${pol.fake_mode ? 'FAKE (safe simulation)' : 'LIVE'}</strong>. Plan first &rarr; wait for "go" &rarr; 1 step at a time &rarr; instant abort on "stop" or mouse drift &gt; ${pol.mouse_abort_px}px.</div>
    <div class="muted" style="margin-bottom:8px;">Hard never-click list: ${esc((pol.never_click || []).join(', '))}</div>
    <div class="grid-2">
      <div><label class="field-label">ACTION</label><select id="hAct" class="drawer-select"><option value="cursor">cursor</option><option value="point">point</option><option value="click">click (fake)</option></select></div>
      <div><label class="field-label">TARGET LABEL</label><input id="hLabel" class="field-input" value="Next button"></div>
    </div>
    <div class="btn-row">
      <button class="btn-primary" id="hRunBtn" type="button">Run Safe Test</button>
      <a class="btn-ghost" style="display:inline-flex;align-items:center;text-decoration:none;" href="/puzzle">Open Jigsaw Proof</a>
    </div>
    <pre id="hOut" class="muted" style="margin-top:10px;white-space:pre-wrap;"></pre>
  `);
  bodyEl().querySelector('#hRunBtn')?.addEventListener('click', async () => {
    const r = await fetch('/api/hands/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: bodyEl().querySelector('#hAct').value,
        label: bodyEl().querySelector('#hLabel').value,
        x: 420,
        y: 300,
        fake: true,
      }),
    });
    bodyEl().querySelector('#hOut').textContent = JSON.stringify(await r.json(), null, 2);
  });
}

export async function showVitalsCard() {
  const v = await (await fetch('/api/vitals')).json();
  openCard('SYSTEM VITALS', `
    <div class="grid-2">
      <div class="item-card"><div class="muted">PLATFORM</div><div>${esc(v.platform)} (${esc(v.arch)})</div></div>
      <div class="item-card"><div class="muted">NODE.JS</div><div>${esc(v.node)} ${v.godsEyeNodeReady ? '✓' : '<span class="muted">(God\'s Eye needs &ge;24.14)</span>'}</div></div>
      <div class="item-card"><div class="muted">RAM USAGE</div><div>${v.ramUsedPct}% (${v.ramFreeGb} GB free / ${v.ramTotalGb} GB)</div></div>
      <div class="item-card"><div class="muted">CPU CORES</div><div>${v.cpuCores} logical threads</div></div>
      <div class="item-card"><div class="muted">ACTIVE BRAIN</div><div>${esc(v.activeBrain?.label || 'n/a')}<div class="muted">${esc(v.activeBrain?.model || '')}</div></div></div>
      <div class="item-card"><div class="muted">VOICE ENGINE (PIPER)</div><div>${v.piper?.modelPresent ? (v.piper.ready ? 'Warm & ready (local ONNX)' : 'Model found (warming)') : 'Browser UK fallback'}</div></div>
      <div class="item-card"><div class="muted">MEMORY VAULT</div><div>${v.memoryCount} Markdown notes</div></div>
      <div class="item-card"><div class="muted">SIM LAB / INVOICES</div><div>${v.simCount} sims &middot; ${v.invoiceCount} invoices</div></div>
    </div>
  `);
}

export async function showScoutCard(initialQuery = '') {
  const q0 = initialQuery || 'local ai voice assistant mcp';
  openCard('GITHUB REPO SCOUT (APPROVAL REQUIRED)', `
    <div class="warn-banner">Safety rule: N.O.V.A. only <strong>discovers and proposes</strong> repos here. Nothing is ever cloned, installed, or executed without your explicit approval.</div>
    <div style="display:flex;gap:8px;margin-bottom:10px;">
      <input id="scoutQuery" class="field-input" value="${esc(q0)}" placeholder="e.g. home automation, local rag, web scraper…">
      <button id="scoutSearchBtn" class="btn-primary" type="button" style="white-space:nowrap;">Explore</button>
    </div>
    <div id="scoutStatus" class="muted" style="margin-bottom:8px;"></div>
    <div id="scoutResults"></div>
    <div class="field-label" style="margin-top:14px;">YOUR SAVED PROPOSALS</div>
    <div id="scoutProposals" class="muted">Loading…</div>
  `);

  const statusEl = bodyEl().querySelector('#scoutStatus');
  const resultsEl = bodyEl().querySelector('#scoutResults');
  const proposalsEl = bodyEl().querySelector('#scoutProposals');

  async function renderProposals() {
    const r = await fetch('/api/scout/proposals');
    const { proposals = [] } = await r.json();
    if (!proposals.length) {
      proposalsEl.innerHTML = '<div class="muted">No saved repo proposals yet.</div>';
      return;
    }
    proposalsEl.innerHTML = proposals.map((p) => `
      <div class="item-card">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
          <a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer"><strong>${esc(p.fullName)}</strong></a>
          <span class="muted">${esc(p.status.toUpperCase())} &middot; ${esc(p.license)}</span>
        </div>
        ${p.analysis ? `<div style="font-size:12px;color:var(--text-2);margin-top:4px;">${esc(p.analysis)}</div>` : ''}
      </div>
    `).join('');
  }

  async function runSearch() {
    const q = bodyEl().querySelector('#scoutQuery').value.trim();
    if (!q) return;
    statusEl.textContent = 'Searching public GitHub repositories…';
    resultsEl.innerHTML = '';
    const r = await fetch(`/api/scout?q=${encodeURIComponent(q)}&limit=6`);
    const data = await r.json();
    if (!data.ok) {
      statusEl.textContent = data.error || 'Search failed.';
      return;
    }
    statusEl.textContent = `Found ${(data.repos || []).length} candidate repos for "${data.query}".`;
    resultsEl.innerHTML = '';
    for (const repo of data.repos || []) {
      const card = document.createElement('div');
      card.className = 'item-card';
      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline;">
          <a href="${esc(repo.url)}" target="_blank" rel="noopener noreferrer"><strong>${esc(repo.fullName)}</strong></a>
          <span class="muted">&#9733; ${repo.stars.toLocaleString()} &middot; ${esc(repo.language)} &middot; ${esc(repo.license)}</span>
        </div>
        <div style="font-size:12px;color:var(--text-2);margin:5px 0;">${esc(repo.description || 'No description.')}</div>
        <div class="muted" style="margin-bottom:6px;">${esc(repo.licenseNote)}</div>
        <div class="scout-analysis" style="font-size:12px;color:var(--accent);margin-bottom:6px;"></div>
        <div class="btn-row" style="margin-top:6px;">
          <button class="btn-ghost btn-eval" type="button">Check Fit</button>
          <button class="btn-primary btn-approve" type="button">Approve for N.O.V.A.</button>
          <button class="btn-ghost btn-dismiss" type="button">Dismiss</button>
        </div>
      `;
      let latestAnalysis = '';
      const anaEl = card.querySelector('.scout-analysis');
      card.querySelector('.btn-eval').onclick = async () => {
        anaEl.textContent = 'Analyzing fit & safety…';
        const er = await fetch('/api/scout/evaluate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ repo }),
        });
        const ej = await er.json();
        latestAnalysis = ej.analysis || '';
        anaEl.textContent = `${latestAnalysis} (${ej.model})`;
      };
      const decide = async (decision) => {
        await fetch('/api/scout/proposals', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fullName: repo.fullName,
            url: repo.url,
            description: repo.description,
            license: repo.license,
            stars: repo.stars,
            analysis: latestAnalysis,
            decision,
          }),
        });
        statusEl.textContent = `Marked ${repo.fullName} as ${decision}.`;
        renderProposals();
      };
      card.querySelector('.btn-approve').onclick = () => decide('approved');
      card.querySelector('.btn-dismiss').onclick = () => decide('dismissed');
      resultsEl.append(card);
    }
  }

  bodyEl().querySelector('#scoutSearchBtn').onclick = runSearch;
  await renderProposals();
  if (initialQuery) await runSearch();
}

export async function showRunnerCard(prefill = null) {
  openCard('APPROVAL-GATED RUNNER (SANDBOXED)', `
    <div class="warn-banner">Isolated inside <code>extensions/&lt;workspace&gt;/</code> &middot; <code>shell: false</code> &middot; API keys stripped from env. Nothing runs until you click <strong>Approve &amp; Run</strong>.</div>
    <div class="grid-2">
      <div>
        <label class="field-label">WORKSPACE FOLDER</label>
        <input id="runWs" class="field-input" value="${esc(prefill?.workspace || 'langchain-lab')}" placeholder="sandbox">
      </div>
      <div>
        <label class="field-label">BINARY (ALLOW-LISTED)</label>
        <select id="runBin" class="drawer-select">
          <option value="npm" ${(!prefill || prefill.bin === 'npm') ? 'selected' : ''}>npm</option>
          <option value="python" ${prefill?.bin === 'python' ? 'selected' : ''}>python</option>
          <option value="git" ${prefill?.bin === 'git' ? 'selected' : ''}>git</option>
          <option value="node" ${prefill?.bin === 'node' ? 'selected' : ''}>node (--version)</option>
        </select>
      </div>
    </div>
    <label class="field-label">ARGUMENTS (SPACE-SEPARATED)</label>
    <input id="runArgs" class="field-input" value="${esc(prefill?.args ? prefill.args.join(' ') : 'install langchain')}" placeholder="install langchain">
    <div class="btn-row">
      <button id="runProposeBtn" class="btn-primary" type="button">Propose Command</button>
      <button id="runCancelBtn" class="btn-ghost" type="button">Stop Active</button>
    </div>
    <div id="runMsg" class="muted" style="margin:8px 0;"></div>
    <div class="field-label" style="margin-top:12px;">APPROVAL QUEUE &amp; RECEIPTS</div>
    <div id="runList" class="muted">Loading…</div>
  `);

  const msgEl = bodyEl().querySelector('#runMsg');
  const listEl = bodyEl().querySelector('#runList');

  async function refresh() {
    const r = await fetch('/api/runner');
    const { proposals = [] } = await r.json();
    if (!proposals.length) {
      listEl.innerHTML = '<div class="muted">No proposals yet. Propose a safe command above (e.g. <code>npm install langchain</code>).</div>';
      return;
    }
    listEl.innerHTML = '';
    for (const p of proposals) {
      const card = document.createElement('div');
      card.className = 'item-card';
      const color = p.status === 'completed' ? 'var(--ok)' : (p.status === 'pending' ? '#f59e0b' : (p.status === 'running' ? 'var(--accent)' : 'var(--danger)'));
      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline;">
          <strong style="font-family:var(--mono);font-size:11.5px;">${esc(p.display)}</strong>
          <span class="muted" style="color:${color};">${esc(p.status.toUpperCase())}${p.ms !== null ? ` · ${p.ms} ms` : ''}</span>
        </div>
        <div class="muted" style="margin:4px 0;">cwd: <code>${esc(p.cwd)}</code> &middot; ${esc(p.riskNote || '')}</div>
        ${p.status === 'pending' ? `
          <div class="btn-row" style="margin-top:8px;">
            <button class="btn-primary btn-ok" type="button">Approve &amp; Run</button>
            <button class="btn-ghost btn-no" type="button">Deny</button>
          </div>` : ''}
        ${p.stdout ? `<pre class="muted" style="margin:8px 0 0;white-space:pre-wrap;max-height:140px;overflow-y:auto;background:#07090d;padding:8px;border-radius:6px;">${esc(p.stdout.slice(-1500))}</pre>` : ''}
        ${p.stderr ? `<pre class="muted" style="margin:6px 0 0;white-space:pre-wrap;max-height:120px;overflow-y:auto;color:#fca5a5;background:#12090a;padding:8px;border-radius:6px;">${esc(p.stderr.slice(-1000))}</pre>` : ''}
      `;
      if (p.status === 'pending') {
        card.querySelector('.btn-ok').onclick = async () => {
          msgEl.textContent = `Running "${p.display}" inside ${p.cwd}…`;
          const ar = await fetch('/api/runner/approve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: p.id, approved: true }),
          });
          const aj = await ar.json();
          msgEl.textContent = aj.ok ? 'Completed cleanly — receipt below.' : (aj.error || `Finished with exit code ${aj.proposal?.exitCode}.`);
          refresh();
        };
        card.querySelector('.btn-no').onclick = async () => {
          await fetch('/api/runner/deny', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: p.id }),
          });
          msgEl.textContent = `Denied "${p.display}".`;
          refresh();
        };
      }
      listEl.append(card);
    }
  }

  bodyEl().querySelector('#runProposeBtn').onclick = async () => {
    const ws = bodyEl().querySelector('#runWs').value.trim() || 'sandbox';
    const bin = bodyEl().querySelector('#runBin').value;
    const args = bodyEl().querySelector('#runArgs').value.trim().split(/\s+/).filter(Boolean);
    const r = await fetch('/api/runner/propose', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace: ws, bin, args }),
    });
    const j = await r.json();
    msgEl.textContent = j.ok ? 'Queued for approval — click Approve & Run when ready.' : (j.error || 'Proposal blocked.');
    refresh();
  };

  bodyEl().querySelector('#runCancelBtn').onclick = async () => {
    const r = await fetch('/api/runner/cancel', { method: 'POST' });
    const j = await r.json();
    msgEl.textContent = j.ok ? 'Cancelled active command.' : (j.error || 'Nothing running.');
    refresh();
  };

  await refresh();
}

export async function showPlannerCard(initialGoal = '') {
  openCard('N.O.V.A. TASK LOOP (MAX 5 STEPS)', `
    <div class="warn-banner">Lightweight goal planner: drafts a short 2–5 step plan using N.O.V.A.'s safe tools. Any package/command step is <strong>only queued</strong> in Runner for your approval.</div>
    <label class="field-label">GOAL</label>
    <input id="planGoal" class="field-input" value="${esc(initialGoal)}" placeholder="e.g. Check my memory and find 2 lightweight local RAG repos on GitHub">
    <div class="btn-row">
      <button id="planMakeBtn" class="btn-primary" type="button">Draft Plan</button>
      <button id="planRunBtn" class="btn-ghost" type="button" disabled>Run Approved Plan</button>
    </div>
    <div id="planStatus" class="muted" style="margin:8px 0;"></div>
    <div id="planSteps"></div>
  `);

  const statusEl = bodyEl().querySelector('#planStatus');
  const stepsEl = bodyEl().querySelector('#planSteps');
  const runBtn = bodyEl().querySelector('#planRunBtn');
  let currentPlan = null;

  bodyEl().querySelector('#planMakeBtn').onclick = async () => {
    const goal = bodyEl().querySelector('#planGoal').value.trim();
    if (!goal) return;
    statusEl.textContent = 'Planning with active brain…';
    stepsEl.innerHTML = '';
    runBtn.disabled = true;
    const r = await fetch('/api/planner/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal }),
    });
    const j = await r.json();
    if (!j.ok) {
      statusEl.textContent = j.error || 'Could not draft plan.';
      return;
    }
    currentPlan = j;
    statusEl.textContent = `Drafted ${j.steps.length} steps (${j.model}, ${j.ms} ms). Review and click Run Approved Plan.`;
    stepsEl.innerHTML = j.steps.map((s) => `
      <div class="item-card">
        <div class="muted">STEP ${s.step} &middot; ${esc(s.tool.toUpperCase())}${s.requiresApproval ? ' &middot; QUEUES APPROVAL ONLY' : ''}</div>
        <div style="font-weight:600;margin:3px 0;">${esc(s.title)}</div>
        <div class="muted">${esc(s.input || (s.args ? s.bin + ' ' + s.args.join(' ') : ''))}</div>
      </div>
    `).join('');
    runBtn.disabled = false;
  };

  runBtn.onclick = async () => {
    if (!currentPlan) return;
    runBtn.disabled = true;
    statusEl.textContent = 'Executing step-by-step with real receipts…';
    const r = await fetch('/api/planner/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal: currentPlan.goal, steps: currentPlan.steps }),
    });
    const j = await r.json();
    if (!j.ok) {
      statusEl.textContent = j.error || 'Execution failed.';
      return;
    }
    statusEl.textContent = 'Done — real receipts below.';
    stepsEl.innerHTML = `
      <div class="item-card" style="border-color:var(--border-hi);">
        <div class="muted">SUMMARY</div>
        <div style="margin-top:4px;">${esc(j.summary)}</div>
      </div>
      ${(j.receipts || []).map((rc) => `
        <div class="item-card">
          <div style="display:flex;justify-content:space-between;gap:8px;">
            <strong style="font-size:12px;">Step ${rc.step}: ${esc(rc.title)}</strong>
            <span class="muted" style="color:${rc.ok ? 'var(--ok)' : 'var(--danger)'};">${rc.ok ? 'OK' : 'ERR'} · ${rc.ms} ms</span>
          </div>
          <div class="muted" style="margin-top:4px;white-space:pre-wrap;">${esc(rc.receipt)}</div>
        </div>
      `).join('')}
    `;
  };
}

export async function showOpenskyCard(initialRequest = '') {
  const st = await (await fetch('/api/opensky')).json();
  openCard('OPENSKY (OPEN-SOURCE SKYDIVE)', `
    <div class="warn-banner">Opensky controls your real desktop (mouse, keyboard, windows). Every task runs <strong>only after you approve</strong> — moving your mouse stops it immediately. Wired to your active brain: <strong>${esc(st.brainLabel || 'FreeLLMAPI')}</strong> (<code>${esc(st.brainModel || 'auto')}</code>).</div>
    <div class="grid-2" style="margin-bottom:10px;">
      <div class="item-card"><div class="muted">OPENSKY DESKTOP APP</div><div>${st.desktopInstalled ? 'Installed ✓ (' + esc(st.desktopPath) + ')' : 'Not installed'}</div></div>
      <div class="item-card"><div class="muted">OPENSKY CLI (extensions/)</div><div>${st.cliInstalled ? 'Installed ✓ (v' + esc(st.cliVersion || '?') + ')' : 'Not cloned yet'}</div></div>
    </div>
    <div class="btn-row" style="margin-top:0;margin-bottom:12px;">
      ${st.desktopInstalled ? '<button id="osLaunchBtn" class="btn-primary" type="button">Launch Opensky Desktop</button>' : `<a class="btn-ghost" style="display:inline-flex;align-items:center;text-decoration:none;" href="${esc(st.releaseUrl)}" target="_blank" rel="noopener noreferrer">Download Desktop (.exe)</a>`}
      ${!st.cliInstalled ? '<button id="osQueueBtn" class="btn-primary" type="button">Queue CLI Clone in Runner</button>' : ''}
    </div>
    <label class="field-label">RUN ONE DESKTOP TASK (HEADLESS CLI — APPROVAL GATE)</label>
    <input id="osReq" class="field-input" value="${esc(initialRequest)}" placeholder="e.g. open the downloads folder">
    <div class="btn-row">
      <button id="osRunBtn" class="btn-primary" type="button" ${st.cliInstalled ? '' : 'disabled'}>Approve &amp; Run via Opensky</button>
      <button id="osCancelBtn" class="btn-ghost" type="button">Stop</button>
    </div>
    <div id="osMsg" class="muted" style="margin-top:8px;"></div>
    <pre id="osOut" class="muted" style="margin-top:8px;white-space:pre-wrap;max-height:180px;overflow-y:auto;background:#07090d;padding:8px;border-radius:6px;display:none;"></pre>
  `);

  const msgEl = bodyEl().querySelector('#osMsg');
  const outEl = bodyEl().querySelector('#osOut');

  bodyEl().querySelector('#osLaunchBtn')?.addEventListener('click', async () => {
    const j = await (await fetch('/api/opensky/launch', { method: 'POST' })).json();
    msgEl.textContent = j.ok ? `Launched ${j.launched} wired to ${j.wiredBrain}.` : (j.error || 'Launch failed.');
  });

  bodyEl().querySelector('#osQueueBtn')?.addEventListener('click', async () => {
    const r = await fetch('/api/runner/propose', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Clone Opensky CLI (saadkamal/opensky)',
        workspace: 'opensky',
        bin: 'git',
        args: ['clone', '--depth', '1', 'https://github.com/saadkamal/opensky.git', '.'],
        reason: 'Install MIT-licensed Opensky CLI for N.O.V.A. desktop control.',
      }),
    });
    const j = await r.json();
    if (j.ok) showRunnerCard(null);
    else msgEl.textContent = j.error || 'Could not queue clone.';
  });

  bodyEl().querySelector('#osRunBtn')?.addEventListener('click', async () => {
    const req = bodyEl().querySelector('#osReq').value.trim();
    if (!req) return;
    msgEl.textContent = 'Running approved task through Opensky…';
    outEl.style.display = 'none';
    const r = await fetch('/api/opensky/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request: req, approved: true }),
    });
    const j = await r.json();
    msgEl.textContent = j.ok ? `Done (${j.model}, ${j.ms} ms): ${j.summary || 'Complete.'}` : (j.error || j.summary || `Exited with code ${j.exitCode}.`);
    const text = j.summary || j.error || [j.stdout, j.stderr].filter(Boolean).join('\n--- stderr ---\n');
    if (text) {
      outEl.style.display = 'block';
      outEl.textContent = text;
    }
  });

  bodyEl().querySelector('#osCancelBtn')?.addEventListener('click', async () => {
    const j = await (await fetch('/api/opensky/cancel', { method: 'POST' })).json();
    msgEl.textContent = j.ok ? 'Stopped Opensky task.' : (j.error || 'Nothing running.');
  });
}

export async function showEvolveCard(initialGoal = '') {
  const data = await (await fetch('/api/evolve')).json();
  const fileOpts = (data.files || []).map((f) => `<option value="${esc(f)}">${esc(f)}</option>`).join('');
  openCard('SELF-EVOLVE STUDIO (APPROVAL + AUTO-ROLLBACK)', `
    <div class="warn-banner">Drafts strict <code>{find, replace}</code> patches using your smartest brain + <code>AGENTS.md</code> laws. Protected secrets/configs can never be edited. Every applied patch runs <strong>preflight.mjs</strong> and <strong>auto-rolls back</strong> on failure.</div>
    <label class="field-label">TARGET FILE</label>
    <select id="evFile" class="drawer-select">${fileOpts}</select>
    <label class="field-label">IMPROVEMENT OR FEATURE GOAL</label>
    <textarea id="evGoal" class="field-area" placeholder="e.g. Make the greeting slightly wittier, or add a small helper function…">${esc(initialGoal)}</textarea>
    <div class="btn-row">
      <button id="evDraftBtn" class="btn-primary" type="button">Draft Patch</button>
    </div>
    <div id="evMsg" class="muted" style="margin:8px 0;"></div>
    <div class="field-label" style="margin-top:12px;">PATCH QUEUE &amp; DIFFS</div>
    <div id="evList" class="muted">Loading…</div>
  `);

  const msgEl = bodyEl().querySelector('#evMsg');
  const listEl = bodyEl().querySelector('#evList');

  async function refresh() {
    const { proposals = [] } = await (await fetch('/api/evolve')).json();
    if (!proposals.length) {
      listEl.innerHTML = '<div class="muted">No code patch proposals yet.</div>';
      return;
    }
    listEl.innerHTML = '';
    for (const p of proposals) {
      const card = document.createElement('div');
      card.className = 'item-card';
      const color = p.status === 'applied' ? 'var(--ok)' : (p.status === 'pending' ? '#f59e0b' : 'var(--danger)');
      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline;">
          <strong style="font-family:var(--mono);font-size:11.5px;">${esc(p.file)}</strong>
          <span class="muted" style="color:${color};">${esc(p.status.toUpperCase())} &middot; ${esc(p.model)}</span>
        </div>
        <div style="font-size:12px;margin:4px 0;">${esc(p.summary || p.goal)}</div>
        <pre class="diff-box">${esc(p.diff)}</pre>
        ${p.status === 'pending' ? `
          <div class="btn-row" style="margin-top:8px;">
            <button class="btn-primary btn-apply" type="button">Apply Patch (Auto-Verify)</button>
            <button class="btn-ghost btn-reject" type="button">Reject</button>
          </div>` : ''}
        ${p.status === 'applied' && p.backupFile ? `
          <div class="btn-row" style="margin-top:8px;">
            <button class="btn-ghost btn-rollback" type="button">Rollback Backup</button>
          </div>` : ''}
        ${p.preflightOutput ? `<pre class="diff-box" style="max-height:110px;color:var(--text-2);">${esc(p.preflightOutput)}</pre>` : ''}
      `;
      if (p.status === 'pending') {
        card.querySelector('.btn-apply').onclick = async () => {
          msgEl.textContent = 'Backing up, applying patch, and running preflight.mjs…';
          const ar = await fetch('/api/evolve/apply', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: p.id, approved: true }),
          });
          const aj = await ar.json();
          msgEl.textContent = aj.ok ? 'Applied & verified! Restart server if backend file changed.' : (aj.error || 'Failed.');
          refresh();
        };
        card.querySelector('.btn-reject').onclick = async () => {
          await fetch('/api/evolve/reject', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: p.id }),
          });
          msgEl.textContent = 'Proposal rejected — no files touched.';
          refresh();
        };
      }
      if (p.status === 'applied' && p.backupFile) {
        card.querySelector('.btn-rollback')?.addEventListener('click', async () => {
          const rr = await fetch('/api/evolve/rollback', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: p.id }),
          });
          const rj = await rr.json();
          msgEl.textContent = rj.ok ? 'Rolled back cleanly to backup.' : (rj.error || 'Rollback failed.');
          refresh();
        });
      }
      listEl.append(card);
    }
  }

  bodyEl().querySelector('#evDraftBtn').onclick = async () => {
    const file = bodyEl().querySelector('#evFile').value;
    const goal = bodyEl().querySelector('#evGoal').value.trim();
    if (!goal) return;
    msgEl.textContent = 'Drafting validated patch with smartest brain…';
    const r = await fetch('/api/evolve/propose', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file, goal }),
    });
    const j = await r.json();
    msgEl.textContent = j.ok ? `Draft ready (${j.proposal.model}, ${j.proposal.ms} ms). Review diff before applying.` : (j.error || 'Draft failed.');
    refresh();
  };

  await refresh();
}

export function showHelpCard() {
  openCard('VOICE COMMANDS & ARCHITECTURE', `
    <p style="margin-top:0;">Zero keyboard shortcuts by design — control everything by voice, text, mouse, or hand gestures.</p>
    <div class="item-card"><strong>Brain Switching:</strong> "switch to fast", "switch to smart", "switch to local", "switch back", "which brain are you on"</div>
    <div class="item-card"><strong>Memory Vault:</strong> "remember that my Raspberry Pi has 8GB RAM", "dive into memory" (or scroll/zoom into the Orb core or Humanoid head!)</div>
    <div class="item-card"><strong>GUI Modes:</strong> "orb mode", "humanoid mode", "nova theme", "crimson theme"</div>
    <div class="item-card"><strong>Modules:</strong> "open sim lab", "inspect my screen", "open clipboard", "put my clipboard back", "world briefing", "explore github for local rag", "open invoices", "open vitals", "ask both brains: ..."</div>
    <div class="item-card"><strong>Privacy &amp; Safety:</strong> Secrets stay only in gitignored <code>config.json</code> or <code>.env</code>. Credit cards, SSNs, passwords, and API keys are blocked locally before reaching any AI.</div>
  `);
}

/* ------------------------------------------------------------------ */
/* Inline approval cards — rendered inside the single active result   */
/* area (cardLayer), never a separate menu or chatbox.                */
/* ------------------------------------------------------------------ */

export async function showOpenskyTaskCard(request) {
  openCard('OPENSKY — APPROVE OR DENY', `
    <div class="warn-banner">Opensky controls your real desktop (mouse, keyboard, windows). Moving your mouse stops it immediately. Hard never-click rules still apply.</div>
    <div class="field-label">TASK</div>
    <div class="muted" style="margin-bottom:10px;">${esc(request)}</div>
    <div class="btn-row">
      <button class="btn-primary" id="os-ok" type="button">Approve & Run via Opensky</button>
      <button class="btn-ghost" id="os-no" type="button">Deny</button>
    </div>
    <div id="os-msg" class="muted" style="margin-top:8px;"></div>
  `);
  const msg = bodyEl().querySelector('#os-msg');
  bodyEl().querySelector('#os-ok')?.addEventListener('click', async () => {
    msg.textContent = 'Running via Opensky…';
    const r = await fetch('/api/opensky/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request, approved: true }),
    });
    const j = await r.json();
    msg.textContent = j.ok ? `Done (${j.model || 'auto'}, ${j.ms} ms): ${j.summary || 'Complete.'}` : (j.error || j.summary || `Exited with code ${j.exitCode}.`);
  });
  bodyEl().querySelector('#os-no')?.addEventListener('click', async () => {
    await fetch('/api/opensky/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request, approved: false }) });
    msg.textContent = 'Denied — Opensky task cancelled.';
    setTimeout(closeCard, 800);
  });
}

export async function showRunnerApprovalCard(payload = {}) {
  const proposal = payload.proposal;
  let id = payload.proposalId || (proposal ? proposal.id : '');
  if (!id && proposal) id = proposal.id;
  if (!id) {
    const r = await fetch('/api/runner');
    const { proposals = [] } = await r.json();
    const found = proposals.find((p) => p.id === id) || proposals[0];
    if (found) { proposal = found; id = found.id; }
  }
  if (!id) { openCard('RUNNER — APPROVE OR DENY', '<div class="muted">No runner proposal to approve.</div>'); return; }
  const display = esc(proposal?.display || 'queued command');
  const cwd = esc(proposal?.cwd || 'extensions/sandbox');
  openCard('RUNNER — APPROVE OR DENY', `
    <div class="warn-banner">Queued inside <code>${cwd}</code> with <code>shell: false</code>. API keys are stripped from env. Nothing runs until you click Approve & Run.</div>
    <div class="field-label">COMMAND</div>
    <div class="muted" style="margin-bottom:10px;">${display}</div>
    <div class="btn-row">
      <button class="btn-primary" id="run-ok" type="button">Approve & Run</button>
      <button class="btn-ghost" id="run-no" type="button">Deny</button>
    </div>
    <div id="run-msg" class="muted" style="margin-top:8px;"></div>
  `);
  const msg = bodyEl().querySelector('#run-msg');
  bodyEl().querySelector('#run-ok')?.addEventListener('click', async () => {
    msg.textContent = 'Running…';
    const ar = await fetch('/api/runner/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, approved: true }),
    });
    const aj = await ar.json();
    msg.textContent = aj.ok ? 'Completed cleanly — receipt above.' : (aj.error || `Finished with exit code ${aj.proposal?.exitCode}.`);
    if (aj.ok) setTimeout(closeCard, 800);
  });
  bodyEl().querySelector('#run-no')?.addEventListener('click', async () => {
    await fetch('/api/runner/deny', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
    msg.textContent = 'Denied — nothing ran.';
    setTimeout(closeCard, 800);
  });
}

export async function showEvolveApprovalCard(payload = {}) {
  const proposal = payload.proposal;
  if (!proposal) { openCard('SELF-EVOLVE — APPLY OR REJECT', '<div class="muted">No evolve proposal to review.</div>'); return; }
  openCard('SELF-EVOLVE — APPLY OR REJECT', `
    <div class="warn-banner">Strict <code>{find, replace}</code> patch for <strong>${esc(proposal.file)}</strong>. A timestamped backup is made before any change, and <code>preflight.mjs</code> runs after applying — automatic rollback if any test fails.</div>
    <div class="field-label">GOAL</div>
    <div class="muted" style="margin-bottom:8px;">${esc(proposal.goal || proposal.summary || '')}</div>
    <div class="field-label">DIFF PREVIEW</div>
    <pre class="diff-box">${esc(proposal.diff || '')}</pre>
    <div class="btn-row">
      <button class="btn-primary" id="ev-apply" type="button">Apply Patch (Auto-Verify)</button>
      <button class="btn-ghost" id="ev-reject" type="button">Reject</button>
    </div>
    <div id="ev-msg" class="muted" style="margin-top:8px;"></div>
  `);
  const msg = bodyEl().querySelector('#ev-msg');
  const id = proposal.id;
  bodyEl().querySelector('#ev-apply')?.addEventListener('click', async () => {
    msg.textContent = 'Backing up, applying patch, and running preflight.mjs…';
    const ar = await fetch('/api/evolve/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, approved: true }),
    });
    const aj = await ar.json();
    msg.textContent = aj.ok ? 'Applied & verified!' : (aj.error || 'Failed.');
    if (aj.ok) setTimeout(closeCard, 800);
  });
  bodyEl().querySelector('#ev-reject')?.addEventListener('click', async () => {
    await fetch('/api/evolve/reject', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
    msg.textContent = 'Rejected — no files touched.';
    setTimeout(closeCard, 800);
  });
}

/* ------------------------------------------------------------------ */
/* Inline rich result cards — github repos, sim link, invoice link,   */
/* brain scoreboard — inside the single active result area.           */
/* ------------------------------------------------------------------ */

export function showToolResultCard(kind, data = {}) {
  const e = (s) => esc(String(s ?? ''));
  let title = 'TOOL RESULT';
  let html = `<div class="muted">No result to display.</div>`;

  if (kind === 'github') {
    title = 'GITHUB REPO SCOUT RESULTS';
    const repos = Array.isArray(data.repos) ? data.repos : [];
    html = `
      <div class="warn-banner">Discovery only — nothing is cloned or installed without your explicit Runner approval.</div>
      ${repos.map((r) => `
        <div class="item-card">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline;">
            <a href="${e(r.url)}" target="_blank" rel="noopener noreferrer"><strong>${e(r.fullName)}</strong></a>
            <span class="muted">&#9733; ${e(r.stars)} &middot; ${e(r.license)}</span>
          </div>
          <div style="font-size:12px;color:var(--text-2);margin:5px 0;">${e(r.description || 'No description.')}</div>
          <div class="muted" style="margin-bottom:6px;">${e(r.licenseNote)}</div>
          <div class="btn-row" style="margin-top:6px;">
            <a href="${e(r.url)}" target="_blank" rel="noopener noreferrer"><button class="btn-ghost" type="button">Open Repo</button></a>
          </div>
        </div>
      `).join('') || '<div class="muted">No repositories matched.</div>'};
    `;
  } else if (kind === 'sim') {
    title = 'SIMULATION BUILT';
    const s = data.sim || {};
    html = `
      <div class="item-card">
        <div class="muted">SEALED SIM LAB</div>
        <div style="font-weight:600;margin:4px 0;">${e(s.title || 'Simulation')}</div>
        <div class="muted">Model: ${e(data.model || 'auto')} &middot; saved to your sim shelf.</div>
        <div class="btn-row" style="margin-top:10px;">
          <a href="/sim?id=${e(s.id || '')}" target="_blank" rel="noopener noreferrer"><button class="btn-primary" type="button">Open Simulation</button></a>
        </div>
      </div>`;
  } else if (kind === 'invoice') {
    title = 'INVOICE CREATED';
    const inv = data.invoice || {};
    html = `
      <div class="item-card">
        <div class="muted">LOCAL LEDGER — totals recomputed in code (LLM math overridden)</div>
        <div style="font-weight:600;margin:4px 0;">${e(inv.number || '')} &middot; ${e(inv.client || '')}</div>
        <div class="muted">${e(inv.date || '')} &middot; ${e(inv.currency || 'USD')} ${Number(inv.total || 0).toFixed(2)}</div>
        <div class="btn-row" style="margin-top:10px;">
          <a href="/invoice-view/${e(inv.number || '')}.html" target="_blank" rel="noopener noreferrer"><button class="btn-ghost" type="button">Open HTML</button></a>
          ${inv.pdfFile ? `<a href="/invoice-view/${e(inv.number || '')}.pdf" target="_blank" rel="noopener noreferrer"><button class="btn-ghost" type="button">Open PDF</button></a>` : ''}
        </div>
      </div>`;
  } else if (kind === 'compare') {
    title = 'BRAIN SCOREBOARD';
    const results = Array.isArray(data.results) ? data.results : [];
    html = `<div class="grid-2">${results.map((x) => `
      <div class="item-card">
        <div class="muted">${e(x.brainLabel || x.brainId || 'brain')} &middot; ${e(x.model || 'auto')} &middot; ${x.ms} ms</div>
        <div style="margin-top:6px;white-space:pre-wrap;">${e(x.ok ? x.text : 'ERROR: ' + x.error)}</div>
      </div>
    `).join('')}</div>`;
  }
  openCard(title, html);
}
