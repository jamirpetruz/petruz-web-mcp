import * as z from 'zod/v4';
import { run, DB } from '../../db/conexao.js';
import { ResponseFormat, normRow, mdTable, text, json } from '../../util/formatacao.js';
import { definirFerramenta } from '../definir.js';

export default definirFerramenta('petruz_database_summary', {
  title: 'Resumo do banco',
  description: `Visão geral do banco ${DB}: versão do SQL Server, tamanho, quantidade de tabelas/linhas/objetos e as maiores tabelas. Use primeiro para se orientar.`,
  inputSchema: z.strictObject({ response_format: ResponseFormat }),
}, async ({ response_format }) => {
  const [info] = await run(`
    SELECT DB_NAME() AS banco, CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(50)) AS versao,
           CAST(SERVERPROPERTY('Edition') AS nvarchar(100)) AS edicao,
           (SELECT CAST(SUM(size) * 8 / 1024.0 AS decimal(18,1)) FROM sys.database_files) AS tamanho_mb,
           (SELECT COUNT(*) FROM sys.tables WHERE is_ms_shipped = 0) AS tabelas,
           (SELECT COUNT(*) FROM sys.views WHERE is_ms_shipped = 0) AS views,
           (SELECT COUNT(*) FROM sys.procedures WHERE is_ms_shipped = 0) AS procedures,
           (SELECT COUNT(*) FROM sys.foreign_keys) AS fks,
           (SELECT CAST(SUM(row_count) AS bigint) FROM sys.dm_db_partition_stats p JOIN sys.tables t ON t.object_id = p.object_id WHERE p.index_id IN (0,1)) AS linhas`);
  const top = await run(`
    SELECT TOP 15 s.name + '.' + t.name AS tabela, CAST(SUM(p.row_count) AS bigint) AS linhas,
           CAST(SUM(p.reserved_page_count) * 8 / 1024.0 AS decimal(18,2)) AS mb
    FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id
    JOIN sys.dm_db_partition_stats p ON p.object_id = t.object_id AND p.index_id IN (0,1)
    GROUP BY s.name, t.name ORDER BY linhas DESC`);
  const data = { ...normRow(info), maiores_tabelas: top.map(normRow) };
  if (response_format === 'json') return json(data);
  return text(`# Banco ${info.banco}\n\nSQL Server ${info.versao} (${info.edicao}) · ${info.tamanho_mb} MB\n\n` +
    `- Tabelas: ${info.tabelas} · Linhas: ${Number(info.linhas).toLocaleString('pt-BR')}\n- Views: ${info.views} · Procedures: ${info.procedures} · FKs: ${info.fks}\n\n` +
    `## Maiores tabelas\n\n${mdTable(data.maiores_tabelas)}`);
});
