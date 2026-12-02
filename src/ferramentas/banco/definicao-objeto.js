import * as z from 'zod/v4';
import { run } from '../../db/conexao.js';
import { CHARACTER_LIMIT, text, parseTableName } from '../../util/formatacao.js';
import { definirFerramenta } from '../definir.js';

export default definirFerramenta('petruz_get_object_definition', {
  title: 'Código de view/procedure/função',
  description: 'Retorna o código-fonte T-SQL de uma view, procedure, função ou trigger (ex.: "dbo.InventarioDetalhes").',
  inputSchema: z.strictObject({ name: z.string().min(1).max(256).describe('Nome do objeto, opcionalmente com schema') }),
}, async ({ name }) => {
  const { schema, table } = parseTableName(name);
  const [r] = await run(`SELECT OBJECT_DEFINITION(OBJECT_ID(QUOTENAME(@s) + '.' + QUOTENAME(@t))) AS def`, { s: schema, t: table });
  if (!r?.def) throw new Error(`Objeto "${schema}.${table}" não encontrado ou sem definição. Use petruz_list_objects para ver os nomes.`);
  return text('```sql\n' + r.def.slice(0, CHARACTER_LIMIT) + '\n```');
});
