// Formatação de respostas das ferramentas (markdown/JSON) e utilitários de texto.
import * as z from 'zod/v4';

export const CHARACTER_LIMIT = 25000;

export const ResponseFormat = z.enum(['markdown', 'json']).default('markdown')
  .describe("'markdown' para texto legível, 'json' para dados estruturados");

export const norm = (v) => (v instanceof Date ? v.toISOString().replace('T', ' ').replace(/\.000Z$|Z$/, '')
  : Buffer.isBuffer(v) ? `<binário ${v.length} bytes>` : typeof v === 'bigint' ? v.toString() : v);
export const normRow = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, norm(v)]));
const cell = (v) => (v == null ? '' : typeof v === 'number' && !Number.isInteger(v)
  ? v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })
  : String(norm(v)).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').slice(0, 300));

export function mdTable(rows, cols = Object.keys(rows[0] ?? {})) {
  if (!rows.length) return '_Nenhum registro._';
  return [`| ${cols.join(' | ')} |`, `|${cols.map(() => ' --- ').join('|')}|`,
    ...rows.map((r) => `| ${cols.map((c) => cell(r[c])).join(' | ')} |`)].join('\n');
}

export const text = (t) => ({ content: [{ type: 'text', text: t }] });
export const json = (data) => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: data });

/** Reduz itens até caber no limite de caracteres. */
export function fit(items, render) {
  let out = render(items);
  while (items.length > 1 && out.content[0].text.length > CHARACTER_LIMIT) {
    items = items.slice(0, Math.ceil(items.length / 2));
    out = render(items);
  }
  return out;
}

export function parseTableName(nome) {
  const partes = nome.replace(/[[\]]/g, '').split('.');
  return partes.length > 1 ? { schema: partes.at(-2), table: partes.at(-1) } : { schema: 'dbo', table: partes[0] };
}

export const pct = (f) => (f == null ? '—' : `${(f * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`);
export const num = (n, d = 2) => (n == null ? '—' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: d }));
