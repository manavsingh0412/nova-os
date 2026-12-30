import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { ROOT, getConfig, scrubSecrets } from './config.mjs';
import { escapeHtml } from './feeds.mjs';

export const INVOICES_DIR = path.join(ROOT, 'invoices');
export const LEDGER_PATH = path.join(INVOICES_DIR, 'ledger.json');

function ensureDir() {
  fs.mkdirSync(INVOICES_DIR, { recursive: true });
}

function readLedger() {
  ensureDir();
  if (!fs.existsSync(LEDGER_PATH)) return [];
  try {
    const arr = JSON.parse(fs.readFileSync(LEDGER_PATH, 'utf8'));
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeLedger(entries) {
  ensureDir();
  fs.writeFileSync(LEDGER_PATH, JSON.stringify(entries, null, 2), 'utf8');
}

function nextInvoiceNumber(entries) {
  const year = new Date().getFullYear();
  const nums = entries
    .map((e) => String(e.number || '').match(new RegExp(`^INV-${year}-(\\d+)$`))?.[1])
    .filter(Boolean)
    .map(Number);
  const next = (nums.length ? Math.max(...nums) : 0) + 1;
  return `INV-${year}-${String(next).padStart(3, '0')}`;
}

/**
 * Compute authoritative invoice totals in JS — NEVER trust LLM arithmetic.
 */
export function computeInvoiceTotals({ items = [], taxRate = 0, discount = 0 }) {
  const normalized = items.map((it) => {
    const qty = Math.max(0, Number(it.qty ?? it.quantity ?? 1) || 0);
    const rate = Math.max(0, Number(it.rate ?? it.price ?? 0) || 0);
    const amount = Math.round(qty * rate * 100) / 100;
    return {
      description: String(it.description || 'Service').slice(0, 140),
      qty,
      rate,
      amount,
    };
  });
  const subtotal = Math.round(normalized.reduce((s, x) => s + x.amount, 0) * 100) / 100;
  const safeDiscount = Math.max(0, Math.min(subtotal, Number(discount) || 0));
  const taxable = Math.max(0, subtotal - safeDiscount);
  const safeTaxRate = Math.max(0, Math.min(100, Number(taxRate) || 0));
  const tax = Math.round(taxable * (safeTaxRate / 100) * 100) / 100;
  const total = Math.round((taxable + tax) * 100) / 100;
  return { items: normalized, subtotal, discount: safeDiscount, taxRate: safeTaxRate, tax, total };
}

function renderInvoiceHtml(inv) {
  const cur = escapeHtml(inv.currency || 'USD');
  const rows = inv.items.map((it) => `
    <tr>
      <td>${escapeHtml(it.description)}</td>
      <td class="num">${it.qty}</td>
      <td class="num">${cur} ${it.rate.toFixed(2)}</td>
      <td class="num">${cur} ${it.amount.toFixed(2)}</td>
    </tr>`).join('');

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(inv.number)}</title>
<style>
  body { margin: 0; padding: 48px; background: #F7F3EA; color: #1A1F1C; font-family: Georgia, serif; }
  .sheet { max-width: 720px; margin: 0 auto; background: #FFFFFF; padding: 44px; border: 1px solid #DDD6C7; border-top: 6px solid #0E6B4F; }
  .top { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1px solid #E5DFD2; padding-bottom: 18px; }
  h1 { margin: 0; color: #0E6B4F; letter-spacing: 0.08em; font-size: 24px; }
  .meta { font-family: system-ui, sans-serif; font-size: 12px; color: #4C5651; text-align: right; }
  .party { margin: 22px 0; font-family: system-ui, sans-serif; font-size: 13px; line-height: 1.5; }
  table { width: 100%; border-collapse: collapse; margin-top: 22px; font-family: system-ui, sans-serif; font-size: 13px; }
  th { text-align: left; padding: 10px 8px; border-bottom: 2px solid #0E6B4F; color: #0E6B4F; font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; }
  td { padding: 10px 8px; border-bottom: 1px solid #EFEAE0; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .totals { margin-top: 18px; margin-left: auto; width: 260px; font-family: system-ui, sans-serif; font-size: 13px; }
  .totals div { display: flex; justify-content: space-between; padding: 5px 0; }
  .grand { border-top: 2px solid #0E6B4F; margin-top: 6px; padding-top: 8px; font-weight: 700; font-size: 16px; color: #0E6B4F; }
  .foot { margin-top: 32px; font-family: system-ui, sans-serif; font-size: 11px; color: #6B736E; }
</style></head>
<body><div class="sheet">
  <div class="top">
    <h1>INVOICE</h1>
    <div class="meta"><strong>${escapeHtml(inv.number)}</strong><br>Issued: ${escapeHtml(inv.date)}<br>Due: ${escapeHtml(inv.dueDate)}</div>
  </div>
  <div class="party"><strong>Bill To:</strong> ${escapeHtml(inv.client)}<br><strong>From:</strong> ${escapeHtml(inv.sender)}</div>
  <table>
    <thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="totals">
    <div><span>Subtotal</span><span>${cur} ${inv.subtotal.toFixed(2)}</span></div>
    ${inv.discount > 0 ? `<div><span>Discount</span><span>- ${cur} ${inv.discount.toFixed(2)}</span></div>` : ''}
    ${inv.taxRate > 0 ? `<div><span>Tax (${inv.taxRate}%)</span><span>${cur} ${inv.tax.toFixed(2)}</span></div>` : ''}
    <div class="grand"><span>Total</span><span>${cur} ${inv.total.toFixed(2)}</span></div>
  </div>
  ${inv.notes ? `<div class="foot"><strong>Notes:</strong> ${escapeHtml(inv.notes)}</div>` : ''}
  <div class="foot">Generated locally by N.O.V.A. ($0 engine). All totals recomputed deterministically in code.</div>
</div></body></html>`;
}

function findBrowserBinary() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function tryPrintPdf(htmlPath, pdfPath) {
  return new Promise((resolve) => {
    const bin = findBrowserBinary();
    if (!bin) return resolve({ pdf: false, reason: 'No local Chrome/Edge binary found; HTML invoice saved instead.' });
    execFile(bin, [
      '--headless=new', '--disable-gpu', '--no-sandbox',
      `--print-to-pdf=${pdfPath}`, `file:///${htmlPath.replace(/\\/g, '/')}`,
    ], { timeout: 20000 }, (err) => {
      if (err || !fs.existsSync(pdfPath)) {
        return resolve({ pdf: false, reason: 'Headless print unavailable; HTML invoice saved.' });
      }
      resolve({ pdf: true, path: pdfPath });
    });
  });
}

export function listInvoices() {
  return readLedger();
}

export async function createInvoice({
  client = 'Client',
  sender = 'Your Studio',
  currency = 'USD',
  items = [],
  taxRate = 0,
  discount = 0,
  notes = '',
  dueDays = 14,
  renderPdf = true,
} = {}) {
  const entries = readLedger();
  const number = nextInvoiceNumber(entries);
  const now = new Date();
  const due = new Date(now.getTime() + dueDays * 86400_000);
  const math = computeInvoiceTotals({ items, taxRate, discount });
  const inv = {
    number,
    date: now.toISOString().slice(0, 10),
    dueDate: due.toISOString().slice(0, 10),
    client: String(client || 'Client'),
    sender: String(sender || 'Your Studio'),
    currency: String(currency || 'USD').slice(0, 6),
    notes: String(notes || ''),
    ...math,
  };
  const html = renderInvoiceHtml(inv);
  const htmlPath = path.join(INVOICES_DIR, `${number}.html`);
  const pdfPath = path.join(INVOICES_DIR, `${number}.pdf`);
  fs.writeFileSync(htmlPath, html, 'utf8');
  let pdfResult = { pdf: false, reason: 'Skipped' };
  if (renderPdf) pdfResult = await tryPrintPdf(htmlPath, pdfPath);
  inv.htmlFile = `invoices/${number}.html`;
  inv.pdfFile = pdfResult.pdf ? `invoices/${number}.pdf` : null;
  inv.pdfNote = pdfResult.pdf ? 'PDF rendered locally' : pdfResult.reason;
  entries.unshift(inv);
  writeLedger(entries);
  return inv;
}

export async function sendTelegramMessage(text, chatIdOverride = '') {
  const cfg = getConfig();
  const token = cfg.telegram?.bot_token;
  const chatId = chatIdOverride || cfg.telegram?.allowed_chat_id;
  if (!cfg.telegram?.enabled || !token || !chatId) {
    return { ok: false, error: 'Telegram is disabled or missing bot_token/allowed_chat_id in config.json (optional free @BotFather setup).' };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: scrubSecrets(String(text || '').slice(0, 4000)) }),
    });
    const data = await res.json();
    if (!res.ok || !data?.ok) {
      return { ok: false, error: scrubSecrets(data?.description || `HTTP ${res.status}`) };
    }
    return { ok: true, messageId: data.result?.message_id };
  } catch (err) {
    return { ok: false, error: scrubSecrets(err?.message || 'Telegram request failed') };
  }
}
