import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT, scrubSecrets } from './config.mjs';

export const NOTES_DIR = path.join(ROOT, 'notes');
export const CAPTURES_DIR = path.join(NOTES_DIR, 'captures');

let _index = [];

function ensureDirs() {
  fs.mkdirSync(CAPTURES_DIR, { recursive: true });
}

function slugify(text) {
  return String(text || 'memory')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'memory';
}

function parseFrontmatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: raw.trim() };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const k = line.slice(0, i).trim();
    const v = line.slice(i + 1).trim();
    meta[k] = v;
  }
  return { meta, body: m[2].trim() };
}

function walkMarkdown(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkMarkdown(full, out);
    else if (entry.isFile() && /\.md$/i.test(entry.name)) out.push(full);
  }
  return out;
}

function fileToRecord(fullPath) {
  const raw = fs.readFileSync(fullPath, 'utf8');
  const { meta, body } = parseFrontmatter(raw);
  const rel = path.relative(NOTES_DIR, fullPath).replace(/\\/g, '/');
  const stat = fs.statSync(fullPath);
  const heading = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
  const title = meta.title || heading || path.basename(fullPath, '.md').replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/-/g, ' ');
  const id = meta.id || crypto.createHash('sha1').update(rel).digest('hex').slice(0, 12);
  const tags = meta.tags
    ? meta.tags.split(',').map((t) => t.trim()).filter(Boolean)
    : [];
  const plain = body.replace(/^#\s+.+\r?\n/, '').trim();
  return {
    id,
    title: scrubSecrets(title),
    text: scrubSecrets(plain.slice(0, 600)),
    content: scrubSecrets(plain),
    category: meta.category || (rel.startsWith('captures/') ? 'memory' : 'note'),
    tags,
    file: `notes/${rel}`,
    createdAt: meta.createdAt || stat.mtime.toISOString(),
    importance: Number(meta.importance) || (rel.startsWith('captures/') ? 4 : 3),
    captured: rel.startsWith('captures/'),
  };
}

export function reindexNotes() {
  ensureDirs();
  const files = walkMarkdown(NOTES_DIR);
  _index = files
    .map((f) => {
      try { return fileToRecord(f); } catch { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return _index;
}

export function listMemories() {
  if (!_index.length) reindexNotes();
  return _index;
}

export function getMemorySummary(limit = 14) {
  const items = listMemories().filter((m) => m.captured || m.category === 'memory').slice(0, limit);
  if (!items.length) return '';
  return items.map((m) => `- ${m.title}: ${m.text.replace(/\s+/g, ' ').slice(0, 180)}`).join('\n');
}

export function searchNotes(query) {
  const q = String(query || '').toLowerCase().trim();
  const items = listMemories();
  if (!q) return items;
  const terms = q.split(/\s+/).filter(Boolean);
  return items
    .map((item) => {
      const hay = `${item.title} ${item.content} ${item.category} ${item.tags.join(' ')}`.toLowerCase();
      let score = 0;
      for (const t of terms) if (hay.includes(t)) score += 1;
      return { item, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);
}

/**
 * ONE Memory Door — writes a real markdown file inside notes/captures/ and updates the live index.
 * Throws if disk write fails so callers never fake a saved memory.
 */
export function addNote({ text, title = '', category = 'memory', tags = [], importance = 4 } = {}) {
  const clean = scrubSecrets(String(text || '').trim());
  if (!clean) throw new Error('Cannot save an empty memory.');
  ensureDirs();
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const id = crypto.randomBytes(6).toString('hex');
  const autoTitle = title.trim() || clean.split(/[.!?\n]/)[0].slice(0, 56).trim() || 'Memory';
  const fileName = `${date}-${slugify(autoTitle)}-${id.slice(0, 4)}.md`;
  const fullPath = path.join(CAPTURES_DIR, fileName);
  const safeTags = Array.isArray(tags) ? tags.map((t) => String(t).trim()).filter(Boolean) : [];
  const md = [
    '---',
    `id: ${id}`,
    `title: ${autoTitle.replace(/[\r\n:]+/g, ' ')}`,
    `category: ${String(category || 'memory').replace(/[\r\n:]+/g, ' ')}`,
    `tags: ${safeTags.join(', ')}`,
    `importance: ${Math.max(1, Math.min(5, Number(importance) || 4))}`,
    `createdAt: ${now.toISOString()}`,
    '---',
    '',
    `# ${autoTitle}`,
    '',
    clean,
    '',
  ].join('\n');
  fs.writeFileSync(fullPath, md, 'utf8');
  reindexNotes();
  return _index.find((m) => m.id === id) || fileToRecord(fullPath);
}

export function deleteNote(id) {
  const target = listMemories().find((m) => m.id === id);
  if (!target) return false;
  const full = path.resolve(ROOT, target.file);
  if (!full.startsWith(NOTES_DIR)) return false;
  if (fs.existsSync(full)) fs.unlinkSync(full);
  reindexNotes();
  return true;
}

export function getGraphData() {
  const nodes = listMemories().map((m) => ({
    id: m.id,
    title: m.title,
    category: m.category,
    tags: m.tags,
    file: m.file,
    importance: m.importance,
    captured: m.captured,
  }));
  const edges = [];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const sharedTag = nodes[i].tags.some((t) => nodes[j].tags.includes(t));
      const sameCat = nodes[i].category === nodes[j].category && nodes[i].category !== 'note';
      if (sharedTag || sameCat) {
        edges.push({ from: nodes[i].id, to: nodes[j].id, reason: sharedTag ? 'tag' : 'category' });
      }
    }
  }
  return { nodes, edges };
}
