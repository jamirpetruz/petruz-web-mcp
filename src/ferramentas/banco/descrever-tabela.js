import * as z from 'zod/v4';
import { run } from '../../db/conexao.js';
import { ResponseFormat, normRow, mdTable, text, json, parseTableName } from '../../util/formatacao.js';
import { definirFerramenta } from '../definir.js';

export default definirFerramenta('petruz_describe_table', {
  title: 'Descrever tabela',
  description: 'Mostra colunas (tipo, nulo, identity, padrão), índices, chaves estrangeiras de saída e de entrada e o número de linhas de uma tabela. Aceita "Tabela" ou "schema.Tabela" (ex.: "DiarioProducao", "dbo.Qua_check").',
  inputSchema: z.strictObject({
    table: z.string().min(1).max(256).describe('Nome da tabela, opcionalmente com schema'),
    response_format: ResponseFormat,
  }),
}, async ({ table, response_format }) => {
  const { schema, table: tname } = parseTableName(table);
  const p = { s: schema, t: tname };
  const [obj] = await run(`SELECT t.object_id, (SELECT CAST(SUM(row_count) AS bigint) FROM sys.dm_db_partition_stats WHERE object_id = t.object_id AND index_id IN (0,1)) AS linhas
    FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id WHERE s.name = @s AND t.name = @t`, p);
  if (!obj) {
    const sug = await run(`SELECT TOP 10 SCHEMA_NAME(schema_id) + '.' + name AS n FROM sys.tables WHERE name LIKE '%' + @t + '%' ORDER BY name`, p);
    throw new Error(`Tabela "${schema}.${tname}" não encontrada.${sug.length ? ` Parecidas: ${sug.map((x) => x.n).join(', ')}.` : ' Use petruz_list_tables para ver os nomes.'}`);
  }
  const id = { id: obj.object_id };
  const colunas = await run(`
    SELECT c.name AS coluna,
           ty.name + CASE WHEN ty.name IN ('varchar','char','varbinary','binary') THEN '(' + IIF(c.max_length = -1, 'max', CAST(c.max_length AS varchar)) + ')'
                          WHEN ty.name IN ('nvarchar','nchar') THEN '(' + IIF(c.max_length = -1, 'max', CAST(c.max_length / 2 AS varchar)) + ')'
                          WHEN ty.name IN ('decimal','numeric') THEN '(' + CAST(c.precision AS varchar) + ',' + CAST(c.scale AS varchar) + ')'
                          ELSE '' END AS tipo,
           c.is_nullable AS nulo, c.is_identity AS [identity], dc.definition AS padrao,
           CAST(IIF(EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.indexes i ON i.object_id = ic.object_id AND i.index_id = ic.index_id
                            WHERE i.is_primary_key = 1 AND ic.object_id = c.object_id AND ic.column_id = c.column_id), 1, 0) AS bit) AS pk
    FROM sys.columns c JOIN sys.types ty ON ty.user_type_id = c.user_type_id
    LEFT JOIN sys.default_constraints dc ON dc.object_id = c.default_object_id
    WHERE c.object_id = @id ORDER BY c.column_id`, id);
  const indices = await run(`
    SELECT i.name AS indice, i.type_desc AS tipo, i.is_primary_key AS pk, i.is_unique AS unico,
           STUFF((SELECT ', ' + c.name FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
                  WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.is_included_column = 0 ORDER BY ic.key_ordinal
                  FOR XML PATH(''), TYPE).value('.', 'nvarchar(max)'), 1, 2, '') AS chaves
    FROM sys.indexes i WHERE i.object_id = @id AND i.type > 0 ORDER BY i.index_id`, id);
  const fkSql = (lado) => `
    SELECT fk.name AS fk, OBJECT_SCHEMA_NAME(fk.parent_object_id) + '.' + OBJECT_NAME(fk.parent_object_id) AS tabela,
           OBJECT_SCHEMA_NAME(fk.referenced_object_id) + '.' + OBJECT_NAME(fk.referenced_object_id) AS referencia,
           STUFF((SELECT ', ' + COL_NAME(k.parent_object_id, k.parent_column_id) + ' -> ' + COL_NAME(k.referenced_object_id, k.referenced_column_id)
                  FROM sys.foreign_key_columns k WHERE k.constraint_object_id = fk.object_id ORDER BY k.constraint_column_id
                  FOR XML PATH(''), TYPE).value('.', 'nvarchar(max)'), 1, 2, '') AS colunas
    FROM sys.foreign_keys fk WHERE fk.${lado} = @id`;
  const data = {
    tabela: `${schema}.${tname}`, linhas: Number(obj.linhas ?? 0),
    colunas: colunas.map(normRow), indices: indices.map(normRow),
    fks_saida: (await run(fkSql('parent_object_id'), id)).map(normRow),
    fks_entrada: (await run(fkSql('referenced_object_id'), id)).map(normRow),
  };
  if (response_format === 'json') return json(data);
  const sn = (r) => ({ ...r, nulo: r.nulo ? 'sim' : 'não', identity: r.identity ? 'sim' : '', pk: r.pk ? 'PK' : '' });
  return text(`# ${data.tabela} — ${data.linhas.toLocaleString('pt-BR')} linhas\n\n## Colunas\n\n${mdTable(data.colunas.map(sn), ['coluna', 'tipo', 'nulo', 'pk', 'identity', 'padrao'])}` +
    `\n\n## Índices\n\n${indices.length ? mdTable(data.indices) : '_Nenhum (tabela heap, sem chave primária)._'}` +
    `\n\n## FKs desta tabela\n\n${mdTable(data.fks_saida, ['fk', 'referencia', 'colunas'])}` +
    `\n\n## FKs que apontam para esta tabela\n\n${mdTable(data.fks_entrada, ['fk', 'tabela', 'colunas'])}` +
    (data.fks_saida.length + data.fks_entrada.length === 0 ? '\n\nObs.: muitas tabelas deste banco não têm FKs declaradas; relações costumam seguir colunas "cod*" (ex.: codfabrica, codsetor, codlinha). Use petruz_search_columns para encontrá-las.' : ''));
});
