import * as z from 'zod/v4';
import { run } from '../../db/conexao.js';
import { ResponseFormat, normRow, mdTable, text, json, fit } from '../../util/formatacao.js';
import { definirFerramenta } from '../definir.js';

export default definirFerramenta('petruz_list_tables', {
  title: 'Listar tabelas',
  description: 'Lista tabelas com número de linhas, tamanho, colunas e se têm chave primária. Filtre por parte do nome (ex.: "Producao", "Qua_"). Use petruz_describe_table para ver as colunas de uma tabela.',
  inputSchema: z.strictObject({
    filter: z.string().max(100).optional().describe('Trecho do nome da tabela (LIKE %filtro%)'),
    limit: z.number().int().min(1).max(200).default(50).describe('Máximo de tabelas a retornar'),
    offset: z.number().int().min(0).default(0).describe('Quantas pular, para paginação'),
    response_format: ResponseFormat,
  }),
}, async ({ filter, limit, offset, response_format }) => {
  const rows = (await run(`
    SELECT s.name + '.' + t.name AS tabela,
           CAST(SUM(CASE WHEN p.index_id IN (0,1) THEN p.row_count ELSE 0 END) AS bigint) AS linhas,
           CAST(SUM(p.reserved_page_count) * 8 / 1024.0 AS decimal(18,2)) AS mb,
           (SELECT COUNT(*) FROM sys.columns c WHERE c.object_id = t.object_id) AS colunas,
           CAST(OBJECTPROPERTY(t.object_id, 'TableHasPrimaryKey') AS bit) AS tem_pk
    FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id
    LEFT JOIN sys.dm_db_partition_stats p ON p.object_id = t.object_id
    WHERE t.is_ms_shipped = 0 AND (@f IS NULL OR t.name LIKE '%' + @f + '%')
    GROUP BY s.name, t.name, t.object_id ORDER BY s.name, t.name`, { f: filter ?? null })).map(normRow);
  const total = rows.length;
  return fit(rows.slice(offset, offset + limit), (page) => {
    const next = offset + page.length;
    const meta = { total, count: page.length, offset, has_more: total > next, ...(total > next ? { next_offset: next } : {}) };
    if (response_format === 'json') return json({ ...meta, tabelas: page });
    return text(`${total} tabela(s)${filter ? ` com "${filter}"` : ''}. Mostrando ${offset + 1}–${next}.\n\n${mdTable(page)}` +
      (meta.has_more ? `\n\nMais resultados: chame de novo com offset=${next}.` : ''));
  });
});
