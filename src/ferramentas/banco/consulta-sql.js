import * as z from 'zod/v4';
import { DB, QUERY_TIMEOUT_MS } from '../../db/conexao.js';
import { runReadOnly } from '../../db/somente-leitura.js';
import { ResponseFormat, normRow, mdTable, text, json, fit } from '../../util/formatacao.js';
import { definirFerramenta } from '../definir.js';

export default definirFerramenta('petruz_query', {
  title: 'Executar consulta SELECT',
  description: `Executa uma consulta T-SQL somente leitura (SELECT ou WITH ... SELECT) no banco ${DB} e retorna até max_rows linhas. ` +
    'Comandos que alteram dados ou estrutura são bloqueados e a execução ocorre numa transação sempre desfeita. ' +
    `Tempo limite: ${QUERY_TIMEOUT_MS / 1000}s. Prefira agregações (COUNT, SUM, GROUP BY) e filtros por codfabrica em tabelas grandes como DiarioProducao (~2M linhas). ` +
    'Exemplo: SELECT TOP 10 codfabrica, COUNT(*) AS qtd FROM DiarioProducao GROUP BY codfabrica ORDER BY qtd DESC',
  inputSchema: z.strictObject({
    sql: z.string().min(6).max(20000).describe('Consulta T-SQL começando com SELECT ou WITH'),
    max_rows: z.number().int().min(1).max(1000).default(100).describe('Máximo de linhas retornadas'),
    response_format: ResponseFormat,
  }),
}, async ({ sql: query, max_rows, response_format }) => {
  let res;
  try {
    res = await runReadOnly(query, max_rows);
  } catch (e) {
    if (e.code === 'ETIMEOUT') throw new Error(`A consulta passou de ${QUERY_TIMEOUT_MS / 1000}s. Adicione filtros (WHERE), use TOP ou agregue os dados.`);
    throw new Error(`Erro na consulta: ${e.message}`);
  }
  const rows = res.rows.map(normRow);
  return fit(rows, (page) => {
    const cortado = res.truncated || page.length < rows.length;
    if (response_format === 'json') return json({ colunas: res.columns, linhas: page, count: page.length, truncado: cortado });
    return text(`${page.length} linha(s)${cortado ? ` (resultado truncado; há mais linhas — use TOP/WHERE ou aumente max_rows)` : ''}.\n\n${mdTable(page, res.columns)}`);
  });
});
