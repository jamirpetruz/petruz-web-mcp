// Autoteste: inicia o servidor MCP via stdio, chama as ferramentas e falha se algo der errado.
// Uso: npm run test:integracao
import { strict as assert } from 'node:assert';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const client = new Client({ name: 'smoke-test', version: '1.0.0' });
await client.connect(new StdioClientTransport({ command: 'node', args: [path.join(import.meta.dirname, '..', 'src', 'index.js')], env: getDefaultEnvironment() }));

const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  console.log(`\n=== ${name} ${JSON.stringify(args)}${r.isError ? ' [ERRO]' : ''}\n${r.content[0].text.slice(0, 600)}`);
  return r;
};

const { tools } = await client.listTools();
assert.deepEqual(tools.map((t) => t.name).sort(), [
  'petruz_cadastros', 'petruz_database_summary', 'petruz_describe_table', 'petruz_get_object_definition',
  'petruz_list_objects', 'petruz_list_tables', 'petruz_manutencao', 'petruz_oee', 'petruz_pamco_dia',
  'petruz_producao_dia', 'petruz_qualidade', 'petruz_query', 'petruz_ranking_paradas', 'petruz_rendimento',
  'petruz_search_columns',
]);

// ---------- Ferramentas de negócio (valores conferidos com as classes PHP do PetruzWeb) ----------
const DIA = '2026-10-30';
const fab = await call('petruz_cadastros', { tipo: 'setores', fabrica: 'castanhal', response_format: 'json' });
assert.ok(!fab.isError && fab.structuredContent.fabrica.codigo === 5, 'nome parcial deve resolver a fábrica 5');
assert.ok((await call('petruz_cadastros', { tipo: 'linhas', fabrica: 'petruz' })).isError, '"petruz" é ambíguo e deve dar erro');

const prod = await call('petruz_producao_dia', { fabrica: 5, data: DIA, setor: 23, response_format: 'json' });
assert.ok(!prod.isError && prod.structuredContent.linhas.find((l) => l.linha === '5 KG').programado === 28600);

const oee = await call('petruz_oee', { fabrica: 5, data: DIA, setor: 23, response_format: 'json' });
const l5 = oee.structuredContent.linhas.find((l) => l.linha === '5 KG');
assert.ok(Math.abs(l5.oee - 0.792) < 0.001 && l5.minutos_programados === 360 && l5.minutos_parados === 87, `OEE 5 KG inesperado: ${JSON.stringify(l5)}`);

const pamco = await call('petruz_pamco_dia', { fabrica: 5, data: DIA, setor: 23, linha: 1, response_format: 'json' });
assert.ok(!pamco.isError);

const rank = await call('petruz_ranking_paradas', { fabrica: 5, data_inicio: '2026-10-01', data_fim: '2026-10-31', top: 3, response_format: 'json' });
assert.ok(rank.structuredContent.ranking[0].item.startsWith('55 -'), 'motivo 55 lidera as paradas de outubro');

const man = await call('petruz_manutencao', { fabrica: 5, data_inicio: '2022-01-01', data_fim: '2022-12-31', response_format: 'json' });
const corr = man.structuredContent.os_por_tipo.find((t) => t.tipo === 'Corretiva');
assert.ok(corr.mttr_min > 60 && corr.mttr_min < 24 * 60, `MTTR da corretiva fora do esperado: ${corr.mttr_min}`);
assert.ok(!(await call('petruz_manutencao', { fabrica: 5, visao: 'abertas', limite: 3 })).isError);
assert.ok(!(await call('petruz_qualidade', { fabrica: 5, data_inicio: '2026-01-01', data_fim: '2026-09-30' })).isError);
assert.ok(!(await call('petruz_qualidade', { fabrica: 5, visao: 'nao_conformidades', data_inicio: '2026-01-01', data_fim: '2026-09-30' })).isError);
const rend = await call('petruz_rendimento', { agrupar_por: 'fabrica', response_format: 'json' });
assert.ok(rend.structuredContent.grupos.some((g) => g.item === 'BELA'));
assert.ok((await call('petruz_ranking_paradas', { fabrica: 5, data_inicio: '2026-10-31', data_fim: '2026-10-01' })).isError, 'período invertido deve dar erro');

assert.ok(!(await call('petruz_database_summary')).isError);
const lt = await call('petruz_list_tables', { filter: 'Qua_', limit: 5, response_format: 'json' });
assert.ok(!lt.isError && lt.structuredContent.tabelas.length === 5 && lt.structuredContent.has_more);
assert.ok(!(await call('petruz_describe_table', { table: 'Qua_check' })).isError);
assert.ok((await call('petruz_describe_table', { table: 'Diario' })).isError, 'tabela inexistente deve dar erro');
assert.ok(!(await call('petruz_search_columns', { pattern: 'codmaquina' })).isError);
assert.ok(!(await call('petruz_list_objects')).isError);
assert.ok(!(await call('petruz_get_object_definition', { name: 'view_DiarioProducao_max_inicio_maquinas' })).isError);

const q = await call('petruz_query', { sql: 'SELECT codfabrica, COUNT(*) AS qtd FROM DiarioProducao GROUP BY codfabrica ORDER BY qtd DESC', max_rows: 3, response_format: 'json' });
assert.ok(!q.isError && q.structuredContent.linhas.length === 3 && q.structuredContent.truncado);

// Bloqueios de escrita
for (const bad of [
  "UPDATE Maquinas SET status = 'x'",
  'SELECT * INTO tmp_x FROM Maquinas',
  "WITH a AS (SELECT 1 x) DELETE FROM Maquinas",
  "SELECT 1; DROP TABLE Maquinas",
  "EXEC sp_who", "SELECT TOP 1 id FROM Users",
]) assert.ok((await call('petruz_query', { sql: bad })).isError, `deveria bloquear: ${bad}`);
// Texto com palavra proibida dentro de string literal deve passar
assert.ok(!(await call('petruz_query', { sql: "SELECT 'delete' AS palavra" })).isError);

await client.close();
console.log('\nAutoteste OK');
