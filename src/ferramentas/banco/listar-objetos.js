import * as z from 'zod/v4';
import { run } from '../../db/conexao.js';
import { ResponseFormat, normRow, mdTable, text, json } from '../../util/formatacao.js';
import { definirFerramenta } from '../definir.js';

export default definirFerramenta('petruz_list_objects', {
  title: 'Listar views, procedures, funções e triggers',
  description: 'Lista views, stored procedures, funções e triggers do banco. Use petruz_get_object_definition para ver o código de um deles.',
  inputSchema: z.strictObject({ response_format: ResponseFormat }),
}, async ({ response_format }) => {
  const rows = (await run(`SELECT SCHEMA_NAME(schema_id) + '.' + name AS objeto, type_desc AS tipo, modify_date AS alterado_em
    FROM sys.objects WHERE is_ms_shipped = 0 AND type IN ('V','P','FN','IF','TF','TR') ORDER BY type_desc, name`)).map(normRow);
  return response_format === 'json' ? json({ objetos: rows }) : text(mdTable(rows));
});
