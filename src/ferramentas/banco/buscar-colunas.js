import * as z from 'zod/v4';
import { run } from '../../db/conexao.js';
import { ResponseFormat, normRow, mdTable, text, json, fit } from '../../util/formatacao.js';
import { definirFerramenta } from '../definir.js';

export default definirFerramenta('petruz_search_columns', {
  title: 'Buscar colunas',
  description: 'Procura colunas pelo nome em todas as tabelas e views (ex.: "codmaquina", "data", "status"). Útil para descobrir relações não declaradas entre tabelas.',
  inputSchema: z.strictObject({
    pattern: z.string().min(2).max(100).describe('Trecho do nome da coluna (LIKE %padrão%)'),
    limit: z.number().int().min(1).max(500).default(100).describe('Máximo de resultados'),
    offset: z.number().int().min(0).default(0).describe('Quantos pular, para paginação'),
    response_format: ResponseFormat,
  }),
}, async ({ pattern, limit, offset, response_format }) => {
  const rows = (await run(`
    SELECT SCHEMA_NAME(o.schema_id) + '.' + o.name AS objeto, IIF(o.type = 'V', 'view', 'tabela') AS tipo, c.name AS coluna, ty.name AS tipo_dado, c.is_nullable AS nulo
    FROM sys.columns c JOIN sys.objects o ON o.object_id = c.object_id AND o.type IN ('U','V') AND o.is_ms_shipped = 0
    JOIN sys.types ty ON ty.user_type_id = c.user_type_id
    WHERE c.name LIKE '%' + @p + '%' ORDER BY c.name, objeto`, { p: pattern })).map(normRow);
  const total = rows.length;
  return fit(rows.slice(offset, offset + limit), (page) => {
    const next = offset + page.length;
    const meta = { total, count: page.length, offset, has_more: total > next, ...(total > next ? { next_offset: next } : {}) };
    if (response_format === 'json') return json({ ...meta, colunas: page });
    return text(`${total} coluna(s) com "${pattern}".\n\n${mdTable(page)}` + (meta.has_more ? `\n\nMais resultados: chame de novo com offset=${next}.` : ''));
  });
});
