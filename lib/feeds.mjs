import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.mjs';

export const FEEDS_PATH = path.join(ROOT, 'feeds.json');

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeXml(str) {
  return String(str ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function stripTags(str) {
  return decodeXml(str)
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function safeHttpUrl(url) {
  try {
    const u = new URL(String(url || '').trim());
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
    return '';
  } catch {
    return '';
  }
}

export function loadFeedSources() {
  try {
    const raw = JSON.parse(fs.readFileSync(FEEDS_PATH, 'utf8'));
    return Array.isArray(raw) ? raw.filter((f) => safeHttpUrl(f.url)) : [];
  } catch {
    return [];
  }
}

/**
 * Pure headline-only RSS/Atom parser.
 * Never fetches article HTML, strips tags, escapes HTML, allows http/https links only.
 */
export function parseRssOrAtom(xml, sourceName = 'Feed', category = 'general', limit = 6) {
  const items = [];
  const raw = String(xml || '');
  const rssBlocks = raw.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  const atomBlocks = rssBlocks.length ? [] : (raw.match(/<entry\b[\s\S]*?<\/entry>/gi) || []);
  const blocks = rssBlocks.length ? rssBlocks : atomBlocks;

  for (const blk of blocks.slice(0, limit)) {
    const rawTitle = blk.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '';
    const rawDesc = blk.match(/<(?:description|summary)[^>]*>([\s\S]*?)<\/(?:description|summary)>/i)?.[1] || '';
    const rssLink = blk.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] || '';
    const atomLink = blk.match(/<link[^>]*href=["']([^"']+)["'][^>]*>/i)?.[1] || '';
    const pubDate = blk.match(/<(?:pubDate|updated|published)[^>]*>([\s\S]*?)<\/(?:pubDate|updated|published)>/i)?.[1] || '';

    const title = escapeHtml(stripTags(rawTitle).slice(0, 180));
    const summary = escapeHtml(stripTags(rawDesc).slice(0, 220));
    const link = safeHttpUrl(decodeXml(rssLink || atomLink).trim());
    if (!title) continue;
    items.push({
      source: escapeHtml(sourceName),
      category: escapeHtml(category),
      title,
      summary,
      link,
      published: escapeHtml(stripTags(pubDate).slice(0, 64)),
      untrusted: true,
    });
  }
  return items;
}

export async function fetchAllFeeds({ category = '', perFeed = 4 } = {}) {
  const sources = loadFeedSources().filter((s) => !category || String(s.category).toLowerCase() === category.toLowerCase());
  const results = await Promise.all(sources.map(async (src) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try {
      const res = await fetch(src.url, {
        headers: { 'User-Agent': 'NOVA/1.0 (+headlines-only RSS reader)' },
        signal: ctrl.signal,
      });
      if (!res.ok) return { source: src.name, ok: false, error: `HTTP ${res.status}`, items: [] };
      const xml = await res.text();
      return { source: src.name, ok: true, items: parseRssOrAtom(xml, src.name, src.category, perFeed) };
    } catch (err) {
      return { source: src.name, ok: false, error: err?.name === 'AbortError' ? 'Timeout' : 'Network error', items: [] };
    } finally {
      clearTimeout(timer);
    }
  }));
  const items = results.flatMap((r) => r.items);
  return {
    notice: 'Headlines only (untrusted external feeds; full article pages are never fetched).',
    sources: results.map(({ source, ok, error }) => ({ source, ok, error: error || null })),
    items,
    fetchedAt: new Date().toISOString(),
  };
}
