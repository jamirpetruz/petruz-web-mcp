#!/usr/bin/env node
// Análise estrutural e de saúde de um banco SQL Server.
// Uso: node analisar-banco.js   (credenciais em .env — veja .env.example)
// Saída: relatorio/analise-<BANCO>.md e relatorio/analise-<BANCO>.json

import fs from 'node:fs';
import path from 'node:path';
import sql from 'mssql';

try { process.loadEnvFile(path.join(import.meta.dirname, '..', '.env')); } catch { /* sem .env: usa variáveis do ambiente */ }

const config = {
  server: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.DB_PORT ?? 1433),
  user: process.env.DB_USER ?? 'sa',
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME ?? 'PETRUZ',
  options: { encrypt: false, trustServerCertificate: true },
  connectionTimeout: 15000,
  requestTimeout: 300000,
};
const PERFIL_MAX_LINHAS = Number(process.env.PERFIL_MAX_LINHAS ?? 200000);

const erros = [];
let pool;

async function q(secao, query) {
  try {
    return (await pool.request().query(query)).recordset;
  } catch (e) {
    erros.push({ secao, erro: e.message });
    console.warn(`  ! ${secao}: ${e.message}`);
    return [];
  }
}

// ---------- Consultas ----------

const SQL = {
  servidor: `
    SELECT @@SERVERNAME AS servidor, @@VERSION AS versao_completa,
           CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(50)) AS versao,
           CAST(SERVERPROPERTY('ProductLevel') AS nvarchar(50)) AS nivel,
           CAST(SERVERPROPERTY('Edition') AS nvarchar(100)) AS edicao,
           CAST(SERVERPROPERTY('Collation') AS nvarchar(100)) AS collation_servidor,
           (SELECT sqlserver_start_time FROM sys.dm_os_sys_info) AS iniciado_em`,

  banco: `
    SELECT name, create_date, compatibility_level, collation_name, recovery_model_desc, state_desc,
           is_read_committed_snapshot_on, snapshot_isolation_state_desc, page_verify_option_desc,
           is_auto_shrink_on, is_auto_close_on, is_auto_create_stats_on, is_auto_update_stats_on
    FROM sys.databases WHERE name = DB_NAME()`,

  arquivos: `
    SELECT name, type_desc, physical_name,
           CAST(size * 8 / 1024.0 AS decimal(18,2)) AS tamanho_mb,
           CAST(FILEPROPERTY(name, 'SpaceUsed') * 8 / 1024.0 AS decimal(18,2)) AS usado_mb,
           CASE WHEN is_percent_growth = 1 THEN CONCAT(growth, '%')
                ELSE CONCAT(growth * 8 / 1024, ' MB') END AS crescimento,
           CASE WHEN max_size = -1 THEN 'ilimitado' ELSE CONCAT(CAST(max_size AS bigint) * 8 / 1024, ' MB') END AS maximo
    FROM sys.database_files`,

  backups: `
    SELECT CASE type WHEN 'D' THEN 'Completo' WHEN 'I' THEN 'Diferencial' WHEN 'L' THEN 'Log' ELSE type END AS tipo,
           MAX(backup_finish_date) AS ultimo, COUNT(*) AS quantidade
    FROM msdb.dbo.backupset WHERE database_name = DB_NAME() GROUP BY type`,

  objetos: `
    SELECT type_desc AS tipo, COUNT(*) AS quantidade
    FROM sys.objects WHERE is_ms_shipped = 0 GROUP BY type_desc ORDER BY quantidade DESC`,

  tabelas: `
    SELECT s.name AS esquema, t.name AS tabela, t.object_id,
           CAST(SUM(CASE WHEN p.index_id IN (0,1) THEN p.row_count ELSE 0 END) AS bigint) AS linhas,
           CAST(SUM(p.reserved_page_count) * 8 / 1024.0 AS decimal(18,2)) AS reservado_mb,
           CAST(SUM(CASE WHEN p.index_id IN (0,1) THEN p.used_page_count ELSE 0 END) * 8 / 1024.0 AS decimal(18,2)) AS dados_mb,
           CAST(SUM(CASE WHEN p.index_id > 1 THEN p.used_page_count ELSE 0 END) * 8 / 1024.0 AS decimal(18,2)) AS indices_mb,
           (SELECT COUNT(*) FROM sys.columns c WHERE c.object_id = t.object_id) AS colunas,
           OBJECTPROPERTY(t.object_id, 'TableHasPrimaryKey') AS tem_pk,
           OBJECTPROPERTY(t.object_id, 'TableHasClustIndex') AS tem_clustered,
           OBJECTPROPERTY(t.object_id, 'TableHasIdentity') AS tem_identity,
           t.create_date AS criada_em, t.modify_date AS alterada_em
    FROM sys.tables t
    JOIN sys.schemas s ON s.schema_id = t.schema_id
    LEFT JOIN sys.dm_db_partition_stats p ON p.object_id = t.object_id
    WHERE t.is_ms_shipped = 0
    GROUP BY s.name, t.name, t.object_id, t.create_date, t.modify_date
    ORDER BY reservado_mb DESC, linhas DESC`,

  colunas: `
    SELECT s.name AS esquema, t.name AS tabela, c.column_id, c.name AS coluna, ty.name AS tipo,
           c.max_length, c.precision, c.scale, c.is_nullable, c.is_identity, c.is_computed,
           dc.definition AS valor_padrao, CAST(ep.value AS nvarchar(4000)) AS descricao
    FROM sys.columns c
    JOIN sys.tables t ON t.object_id = c.object_id
    JOIN sys.schemas s ON s.schema_id = t.schema_id
    JOIN sys.types ty ON ty.user_type_id = c.user_type_id
    LEFT JOIN sys.default_constraints dc ON dc.object_id = c.default_object_id
    LEFT JOIN sys.extended_properties ep ON ep.major_id = c.object_id AND ep.minor_id = c.column_id
                                        AND ep.class = 1 AND ep.name = 'MS_Description'
    WHERE t.is_ms_shipped = 0
    ORDER BY s.name, t.name, c.column_id`,

  indices: `
    SELECT s.name AS esquema, t.name AS tabela, i.name AS indice, i.index_id, i.type_desc AS tipo,
           i.is_primary_key, i.is_unique, i.is_disabled, i.filter_definition AS filtro,
           STUFF((SELECT ', ' + c.name + CASE WHEN ic.is_descending_key = 1 THEN ' DESC' ELSE '' END
                  FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
                  WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.is_included_column = 0
                  ORDER BY ic.key_ordinal FOR XML PATH(''), TYPE).value('.', 'nvarchar(max)'), 1, 2, '') AS chaves,
           STUFF((SELECT ', ' + c.name
                  FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
                  WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.is_included_column = 1
                  ORDER BY c.name FOR XML PATH(''), TYPE).value('.', 'nvarchar(max)'), 1, 2, '') AS incluidas,
           us.user_seeks, us.user_scans, us.user_lookups, us.user_updates,
           (SELECT CAST(SUM(ps.used_page_count) * 8 / 1024.0 AS decimal(18,2)) FROM sys.dm_db_partition_stats ps
             WHERE ps.object_id = i.object_id AND ps.index_id = i.index_id) AS tamanho_mb
    FROM sys.indexes i
    JOIN sys.tables t ON t.object_id = i.object_id
    JOIN sys.schemas s ON s.schema_id = t.schema_id
    LEFT JOIN sys.dm_db_index_usage_stats us ON us.database_id = DB_ID() AND us.object_id = i.object_id AND us.index_id = i.index_id
    WHERE t.is_ms_shipped = 0 AND i.type > 0
    ORDER BY s.name, t.name, i.index_id`,

  fks: `
    SELECT fk.name AS fk, sp.name + '.' + tp.name AS tabela, sr.name + '.' + tr.name AS referencia,
           STUFF((SELECT ', ' + c.name FROM sys.foreign_key_columns fkc
                  JOIN sys.columns c ON c.object_id = fkc.parent_object_id AND c.column_id = fkc.parent_column_id
                  WHERE fkc.constraint_object_id = fk.object_id ORDER BY fkc.constraint_column_id
                  FOR XML PATH(''), TYPE).value('.', 'nvarchar(max)'), 1, 2, '') AS colunas,
           STUFF((SELECT ', ' + c.name FROM sys.foreign_key_columns fkc
                  JOIN sys.columns c ON c.object_id = fkc.referenced_object_id AND c.column_id = fkc.referenced_column_id
                  WHERE fkc.constraint_object_id = fk.object_id ORDER BY fkc.constraint_column_id
                  FOR XML PATH(''), TYPE).value('.', 'nvarchar(max)'), 1, 2, '') AS colunas_ref,
           fk.delete_referential_action_desc AS on_delete, fk.update_referential_action_desc AS on_update,
           fk.is_disabled, fk.is_not_trusted
    FROM sys.foreign_keys fk
    JOIN sys.tables tp ON tp.object_id = fk.parent_object_id JOIN sys.schemas sp ON sp.schema_id = tp.schema_id
    JOIN sys.tables tr ON tr.object_id = fk.referenced_object_id JOIN sys.schemas sr ON sr.schema_id = tr.schema_id
    ORDER BY tabela, fk.name`,

  fksSemIndice: `
    SELECT fk.name AS fk, s.name + '.' + t.name AS tabela, c.name AS coluna
    FROM sys.foreign_key_columns fkc
    JOIN sys.foreign_keys fk ON fk.object_id = fkc.constraint_object_id
    JOIN sys.tables t ON t.object_id = fkc.parent_object_id
    JOIN sys.schemas s ON s.schema_id = t.schema_id
    JOIN sys.columns c ON c.object_id = fkc.parent_object_id AND c.column_id = fkc.parent_column_id
    WHERE fkc.constraint_column_id = 1
      AND NOT EXISTS (SELECT 1 FROM sys.index_columns ic
                      WHERE ic.object_id = fkc.parent_object_id AND ic.column_id = fkc.parent_column_id AND ic.key_ordinal = 1)
    ORDER BY tabela`,

  modulos: `
    SELECT s.name AS esquema, o.name AS objeto, o.type_desc AS tipo, o.create_date AS criado_em, o.modify_date AS alterado_em,
           LEN(m.definition) - LEN(REPLACE(m.definition, CHAR(10), '')) + 1 AS linhas_codigo,
           OBJECT_SCHEMA_NAME(tr.parent_id) + '.' + OBJECT_NAME(tr.parent_id) AS tabela_trigger,
           tr.is_disabled AS trigger_desabilitada
    FROM sys.objects o
    JOIN sys.schemas s ON s.schema_id = o.schema_id
    LEFT JOIN sys.sql_modules m ON m.object_id = o.object_id
    LEFT JOIN sys.triggers tr ON tr.object_id = o.object_id
    WHERE o.is_ms_shipped = 0 AND o.type IN ('V','P','FN','IF','TF','TR')
    ORDER BY o.type_desc, s.name, o.name`,

  indicesFaltantes: `
    SELECT TOP 30 d.statement AS tabela, d.equality_columns AS igualdade, d.inequality_columns AS desigualdade,
           d.included_columns AS incluir, gs.user_seeks AS seeks,
           CAST(gs.avg_user_impact AS decimal(5,1)) AS impacto_pct,
           CAST(gs.user_seeks * gs.avg_total_user_cost * gs.avg_user_impact / 100.0 AS decimal(18,1)) AS pontuacao
    FROM sys.dm_db_missing_index_details d
    JOIN sys.dm_db_missing_index_groups g ON g.index_handle = d.index_handle
    JOIN sys.dm_db_missing_index_group_stats gs ON gs.group_handle = g.index_group_handle
    WHERE d.database_id = DB_ID()
    ORDER BY pontuacao DESC`,

  fragmentacao: `
    SELECT OBJECT_SCHEMA_NAME(ps.object_id) + '.' + OBJECT_NAME(ps.object_id) AS tabela, i.name AS indice,
           CAST(ps.avg_fragmentation_in_percent AS decimal(5,1)) AS fragmentacao_pct, ps.page_count AS paginas
    FROM sys.dm_db_index_physical_stats(DB_ID(), NULL, NULL, NULL, 'LIMITED') ps
    JOIN sys.indexes i ON i.object_id = ps.object_id AND i.index_id = ps.index_id
    WHERE ps.index_id > 0 AND ps.page_count >= 1000 AND ps.avg_fragmentation_in_percent >= 10
    ORDER BY ps.avg_fragmentation_in_percent DESC`,

  estatisticas: `
    SELECT TOP 30 OBJECT_SCHEMA_NAME(st.object_id) + '.' + OBJECT_NAME(st.object_id) AS tabela, st.name AS estatistica,
           sp.last_updated AS atualizada_em, sp.rows AS linhas, sp.modification_counter AS modificacoes
    FROM sys.stats st
    CROSS APPLY sys.dm_db_stats_properties(st.object_id, st.stats_id) sp
    WHERE OBJECTPROPERTY(st.object_id, 'IsUserTable') = 1 AND sp.rows > 1000
      AND sp.modification_counter > sp.rows * 0.2
    ORDER BY sp.modification_counter DESC`,

  usuarios: `
    SELECT dp.name AS usuario, dp.type_desc AS tipo, dp.authentication_type_desc AS autenticacao,
           dp.default_schema_name AS esquema_padrao, dp.create_date AS criado_em,
           STUFF((SELECT ', ' + r.name FROM sys.database_role_members rm
                  JOIN sys.database_principals r ON r.principal_id = rm.role_principal_id
                  WHERE rm.member_principal_id = dp.principal_id
                  FOR XML PATH(''), TYPE).value('.', 'nvarchar(max)'), 1, 2, '') AS papeis
    FROM sys.database_principals dp
    WHERE dp.type IN ('S','U','G','E','X') AND dp.name NOT IN ('guest','INFORMATION_SCHEMA','sys')
    ORDER BY dp.name`,
};

// ---------- Perfil de colunas (contagem de nulos) ----------

const qn = (s) => `[${String(s).replace(/]/g, ']]')}]`;
const TIPOS_SEM_PERFIL = new Set(['text', 'ntext', 'image', 'xml', 'geography', 'geometry', 'hierarchyid', 'sql_variant']);

async function perfilarColunas(tabelas, colunas) {
  const resultado = [];
  const alvo = tabelas.filter((t) => t.linhas > 0 && t.linhas <= PERFIL_MAX_LINHAS);
  for (const t of alvo) {
    const cols = colunas.filter((c) => c.esquema === t.esquema && c.tabela === t.tabela && c.is_nullable && !TIPOS_SEM_PERFIL.has(c.tipo));
    if (!cols.length) continue;
    const exprs = cols.map((c, i) => `SUM(CASE WHEN ${qn(c.coluna)} IS NULL THEN 1 ELSE 0 END) AS n${i}`);
    const rows = await q(`perfil ${t.esquema}.${t.tabela}`,
      `SELECT COUNT_BIG(*) AS total, ${exprs.join(', ')} FROM ${qn(t.esquema)}.${qn(t.tabela)} WITH (NOLOCK)`);
    if (!rows.length) continue;
    const total = Number(rows[0].total);
    cols.forEach((c, i) => {
      const nulos = Number(rows[0][`n${i}`]);
      resultado.push({ tabela: `${t.esquema}.${t.tabela}`, coluna: c.coluna, total, nulos, pct_nulos: total ? +(100 * nulos / total).toFixed(1) : 0 });
    });
  }
  return { tabelas_perfiladas: alvo.length, colunas: resultado };
}

// ---------- Helpers de relatório ----------

const fmt = (n) => (n == null ? '' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 2 }));
const data = (d) => (d instanceof Date ? d.toISOString().slice(0, 16).replace('T', ' ') : d ?? '');
const esc = (v) => (v == null ? '' : String(v instanceof Date ? data(v) : v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' '));

function tabelaMd(rows, cols) {
  if (!rows.length) return '_Nenhum registro._\n';
  const head = `| ${cols.map((c) => c[0]).join(' | ')} |\n|${cols.map(() => ' --- ').join('|')}|\n`;
  const body = rows.map((r) => `| ${cols.map(([, k]) => esc(typeof k === 'function' ? k(r) : r[k])).join(' | ')} |`).join('\n');
  return head + body + '\n';
}

function tipoCompleto(c) {
  const t = c.tipo;
  if (['varchar', 'char', 'varbinary', 'binary'].includes(t)) return `${t}(${c.max_length === -1 ? 'max' : c.max_length})`;
  if (['nvarchar', 'nchar'].includes(t)) return `${t}(${c.max_length === -1 ? 'max' : c.max_length / 2})`;
  if (['decimal', 'numeric'].includes(t)) return `${t}(${c.precision},${c.scale})`;
  if (['datetime2', 'time', 'datetimeoffset'].includes(t)) return `${t}(${c.scale})`;
  return t;
}

// ---------- Execução ----------

async function main() {
  if (!config.password) throw new Error('Defina DB_PASSWORD no .env');
  console.log(`Conectando em ${config.server}:${config.port}/${config.database} como ${config.user}...`);
  pool = await sql.connect(config);
  console.log('Conectado. Coletando metadados...');

  const r = {};
  for (const [nome, query] of Object.entries(SQL)) {
    process.stdout.write(`  - ${nome}\n`);
    r[nome] = await q(nome, query);
  }
  r.tabelas.forEach((t) => (t.linhas = Number(t.linhas)));
  r.colunas.forEach((c) => (c.tipo_completo = tipoCompleto(c)));

  console.log(`  - perfil de colunas (tabelas com até ${fmt(PERFIL_MAX_LINHAS)} linhas)`);
  r.perfil = await perfilarColunas(r.tabelas, r.colunas);
  await pool.close();

  // ---------- Achados ----------
  const a = {};
  a.semPk = r.tabelas.filter((t) => !t.tem_pk);
  a.heaps = r.tabelas.filter((t) => !t.tem_clustered);
  a.vazias = r.tabelas.filter((t) => t.linhas === 0);
  a.tiposObsoletos = r.colunas.filter((c) => ['text', 'ntext', 'image'].includes(c.tipo));
  a.floatMonetario = r.colunas.filter((c) => ['float', 'real'].includes(c.tipo) && /valor|preco|preço|total|custo|saldo|desconto|vl_|vlr/i.test(c.coluna));
  a.datasComoTexto = r.colunas.filter((c) => /char/.test(c.tipo) && /^(dt|Dt|DT|data|Data|DATA)(_|[A-Z]|$)/.test(c.coluna));
  a.fksSemIndice = r.fksSemIndice;
  a.fksNaoConfiaveis = r.fks.filter((f) => f.is_disabled || f.is_not_trusted);
  a.indicesDesabilitados = r.indices.filter((i) => i.is_disabled);
  a.indicesNaoUsados = r.indices.filter((i) => !i.is_primary_key && !i.is_unique &&
    (i.user_seeks ?? 0) + (i.user_scans ?? 0) + (i.user_lookups ?? 0) === 0 && (i.user_updates ?? 0) > 0);
  const vistos = new Map();
  a.indicesDuplicados = [];
  for (const i of r.indices) {
    const k = `${i.esquema}.${i.tabela}|${i.chaves}`;
    if (vistos.has(k)) a.indicesDuplicados.push({ tabela: `${i.esquema}.${i.tabela}`, chaves: i.chaves, indices: `${vistos.get(k)}, ${i.indice}` });
    else vistos.set(k, i.indice);
  }
  a.tabelasLargas = r.tabelas.filter((t) => t.colunas > 50);
  a.colunasSempreNulas = r.perfil.colunas.filter((c) => c.total > 0 && c.nulos === c.total);
  a.triggersDesabilitadas = r.modulos.filter((m) => m.trigger_desabilitada);

  const totalMb = r.arquivos.reduce((s, f) => s + Number(f.tamanho_mb), 0);
  const totalLinhas = r.tabelas.reduce((s, t) => s + t.linhas, 0);
  const s = r.servidor[0] ?? {};
  const b = r.banco[0] ?? {};

  // ---------- Markdown ----------
  const md = [];
  md.push(`# Análise do banco ${config.database}\n`);
  md.push(`Gerado em ${new Date().toLocaleString('pt-BR')} — servidor \`${s.servidor ?? config.server}\`\n`);

  md.push('## 1. Resumo\n');
  md.push(tabelaMd([
    ['SQL Server', `${s.versao} ${s.nivel} — ${s.edicao}`],
    ['Serviço iniciado em', data(s.iniciado_em)],
    ['Banco criado em', data(b.create_date)],
    ['Tamanho em disco (arquivos)', `${fmt(totalMb)} MB`],
    ['Tabelas', fmt(r.tabelas.length)],
    ['Linhas (total)', fmt(totalLinhas)],
    ['Colunas (total)', fmt(r.colunas.length)],
    ['Índices', fmt(r.indices.length)],
    ['Chaves estrangeiras', fmt(r.fks.length)],
    ['Views / Procedures / Funções / Triggers', ['VIEW', 'SQL_STORED_PROCEDURE', 'FUNCTION', 'SQL_TRIGGER']
      .map((t) => r.modulos.filter((m) => (t === 'FUNCTION' ? /FUNCTION/.test(m.tipo) : m.tipo === t)).length).join(' / ')],
  ].map(([k, v]) => ({ k, v })), [['Item', 'k'], ['Valor', 'v']]));

  md.push('\n## 2. Pontos de atenção\n');
  const pontos = [
    ['Tabelas sem chave primária', a.semPk.length],
    ['Tabelas heap (sem índice clustered)', a.heaps.length],
    ['Tabelas vazias', a.vazias.length],
    ['FKs sem índice na coluna', a.fksSemIndice.length],
    ['FKs desabilitadas / não confiáveis', a.fksNaoConfiaveis.length],
    ['Índices não utilizados (só custo de escrita)', a.indicesNaoUsados.length],
    ['Índices duplicados (mesmas chaves)', a.indicesDuplicados.length],
    ['Índices desabilitados', a.indicesDesabilitados.length],
    ['Índices sugeridos pelo otimizador', r.indicesFaltantes.length],
    ['Índices fragmentados (>=10%, >=1000 páginas)', r.fragmentacao.length],
    ['Estatísticas desatualizadas (>20% modificadas)', r.estatisticas.length],
    ['Colunas com tipo obsoleto (text/ntext/image)', a.tiposObsoletos.length],
    ['Colunas de valor/total em float/real', a.floatMonetario.length],
    ['Possíveis datas armazenadas como texto', a.datasComoTexto.length],
    ['Colunas sempre NULL (tabelas perfiladas)', a.colunasSempreNulas.length],
    ['Tabelas com mais de 50 colunas', a.tabelasLargas.length],
    ['Triggers desabilitadas', a.triggersDesabilitadas.length],
  ];
  md.push(tabelaMd(pontos.map(([k, v]) => ({ k, v })), [['Verificação', 'k'], ['Ocorrências', 'v']]));
  md.push(`\n> Uso de índices e sugestões do otimizador são acumulados desde o último restart do serviço (${data(s.iniciado_em)}). Com pouco tempo de atividade, "não utilizados" e "sugeridos" ficam subestimados.\n`);

  md.push('\n## 3. Configuração do banco\n');
  md.push(tabelaMd(Object.entries(b).map(([k, v]) => ({ k, v: typeof v === 'boolean' ? (v ? 'sim' : 'não') : v })), [['Propriedade', 'k'], ['Valor', 'v']]));
  md.push('\n### Arquivos\n');
  md.push(tabelaMd(r.arquivos, [['Nome', 'name'], ['Tipo', 'type_desc'], ['Tamanho MB', (x) => fmt(x.tamanho_mb)], ['Usado MB', (x) => fmt(x.usado_mb)], ['Crescimento', 'crescimento'], ['Máximo', 'maximo'], ['Caminho', 'physical_name']]));
  md.push('\n### Backups (msdb)\n');
  md.push(tabelaMd(r.backups, [['Tipo', 'tipo'], ['Último', (x) => data(x.ultimo)], ['Qtd', 'quantidade']]));

  md.push('\n## 4. Objetos por tipo\n');
  md.push(tabelaMd(r.objetos, [['Tipo', 'tipo'], ['Quantidade', 'quantidade']]));

  md.push('\n## 5. Tabelas (por espaço ocupado)\n');
  md.push(tabelaMd(r.tabelas, [['Tabela', (t) => `${t.esquema}.${t.tabela}`], ['Linhas', (t) => fmt(t.linhas)], ['Reservado MB', (t) => fmt(t.reservado_mb)],
    ['Dados MB', (t) => fmt(t.dados_mb)], ['Índices MB', (t) => fmt(t.indices_mb)], ['Colunas', 'colunas'], ['PK', (t) => (t.tem_pk ? 'sim' : 'NÃO')],
    ['Clustered', (t) => (t.tem_clustered ? 'sim' : 'NÃO')], ['Alterada em', (t) => data(t.alterada_em)]]));

  md.push('\n## 6. Detalhes dos pontos de atenção\n');
  const secao = (titulo, rows, cols) => { if (rows.length) md.push(`\n### ${titulo}\n\n${tabelaMd(rows, cols)}`); };
  const tab = [['Tabela', (t) => `${t.esquema}.${t.tabela}`], ['Linhas', (t) => fmt(t.linhas)]];
  secao('Tabelas sem chave primária', a.semPk, tab);
  secao('Tabelas heap', a.heaps, tab);
  secao('Tabelas vazias', a.vazias, [['Tabela', (t) => `${t.esquema}.${t.tabela}`], ['Criada em', (t) => data(t.criada_em)]]);
  secao('FKs sem índice', a.fksSemIndice, [['FK', 'fk'], ['Tabela', 'tabela'], ['Coluna', 'coluna']]);
  secao('FKs desabilitadas / não confiáveis', a.fksNaoConfiaveis, [['FK', 'fk'], ['Tabela', 'tabela'], ['Desabilitada', 'is_disabled'], ['Não confiável', 'is_not_trusted']]);
  secao('Índices não utilizados desde o último restart', a.indicesNaoUsados, [['Tabela', (i) => `${i.esquema}.${i.tabela}`], ['Índice', 'indice'], ['Chaves', 'chaves'], ['Updates', 'user_updates'], ['MB', 'tamanho_mb']]);
  secao('Índices duplicados', a.indicesDuplicados, [['Tabela', 'tabela'], ['Chaves', 'chaves'], ['Índices', 'indices']]);
  secao('Índices desabilitados', a.indicesDesabilitados, [['Tabela', (i) => `${i.esquema}.${i.tabela}`], ['Índice', 'indice']]);
  secao('Índices sugeridos pelo otimizador (top 30)', r.indicesFaltantes, [['Tabela', 'tabela'], ['Igualdade', 'igualdade'], ['Desigualdade', 'desigualdade'], ['Incluir', 'incluir'], ['Seeks', 'seeks'], ['Impacto %', 'impacto_pct'], ['Pontuação', 'pontuacao']]);
  secao('Índices fragmentados', r.fragmentacao, [['Tabela', 'tabela'], ['Índice', 'indice'], ['Fragmentação %', 'fragmentacao_pct'], ['Páginas', 'paginas']]);
  secao('Estatísticas desatualizadas', r.estatisticas, [['Tabela', 'tabela'], ['Estatística', 'estatistica'], ['Atualizada em', (x) => data(x.atualizada_em)], ['Linhas', 'linhas'], ['Modificações', 'modificacoes']]);
  const col = [['Tabela', (c) => `${c.esquema}.${c.tabela}`], ['Coluna', 'coluna'], ['Tipo', 'tipo_completo']];
  secao('Colunas com tipo obsoleto', a.tiposObsoletos, col);
  secao('Colunas de valor/total em float/real', a.floatMonetario, col);
  secao('Possíveis datas armazenadas como texto', a.datasComoTexto, col);
  secao(`Colunas sempre NULL (${r.perfil.tabelas_perfiladas} tabelas perfiladas)`, a.colunasSempreNulas, [['Tabela', 'tabela'], ['Coluna', 'coluna'], ['Linhas', (c) => fmt(c.total)]]);
  secao('Tabelas com mais de 50 colunas', a.tabelasLargas, [['Tabela', (t) => `${t.esquema}.${t.tabela}`], ['Colunas', 'colunas']]);
  secao('Triggers desabilitadas', a.triggersDesabilitadas, [['Trigger', 'objeto'], ['Tabela', 'tabela_trigger']]);

  md.push('\n## 7. Relacionamentos (chaves estrangeiras)\n');
  md.push(tabelaMd(r.fks, [['FK', 'fk'], ['Tabela', 'tabela'], ['Colunas', 'colunas'], ['Referência', 'referencia'], ['Colunas ref.', 'colunas_ref'], ['ON DELETE', 'on_delete'], ['ON UPDATE', 'on_update']]));

  md.push('\n## 8. Views, procedures, funções e triggers\n');
  md.push(tabelaMd(r.modulos, [['Objeto', (m) => `${m.esquema}.${m.objeto}`], ['Tipo', 'tipo'], ['Linhas de código', 'linhas_codigo'], ['Tabela (trigger)', 'tabela_trigger'], ['Criado em', (m) => data(m.criado_em)], ['Alterado em', (m) => data(m.alterado_em)]]));

  md.push('\n## 9. Usuários do banco\n');
  md.push(tabelaMd(r.usuarios, [['Usuário', 'usuario'], ['Tipo', 'tipo'], ['Autenticação', 'autenticacao'], ['Esquema padrão', 'esquema_padrao'], ['Papéis', 'papeis']]));

  md.push('\n## 10. Índices\n');
  md.push(tabelaMd(r.indices, [['Tabela', (i) => `${i.esquema}.${i.tabela}`], ['Índice', 'indice'], ['Tipo', 'tipo'], ['PK', (i) => (i.is_primary_key ? 'sim' : '')], ['Único', (i) => (i.is_unique ? 'sim' : '')],
    ['Chaves', 'chaves'], ['Incluídas', 'incluidas'], ['Seeks', 'user_seeks'], ['Scans', 'user_scans'], ['Updates', 'user_updates'], ['MB', 'tamanho_mb']]));

  md.push('\n## 11. Dicionário de dados\n');
  const perfilIdx = new Map(r.perfil.colunas.map((p) => [`${p.tabela}|${p.coluna}`, p.pct_nulos]));
  for (const t of r.tabelas) {
    const cols = r.colunas.filter((c) => c.esquema === t.esquema && c.tabela === t.tabela);
    md.push(`\n### ${t.esquema}.${t.tabela} — ${fmt(t.linhas)} linhas\n\n`);
    md.push(tabelaMd(cols, [['#', 'column_id'], ['Coluna', 'coluna'], ['Tipo', 'tipo_completo'], ['Nulo', (c) => (c.is_nullable ? 'sim' : 'não')],
      ['Identity', (c) => (c.is_identity ? 'sim' : '')], ['Padrão', 'valor_padrao'], ['% nulos', (c) => perfilIdx.get(`${c.esquema}.${c.tabela}|${c.coluna}`) ?? ''], ['Descrição', 'descricao']]));
  }

  if (erros.length) {
    md.push('\n## Erros durante a coleta\n');
    md.push(tabelaMd(erros, [['Seção', 'secao'], ['Erro', 'erro']]));
  }

  const dir = path.join(import.meta.dirname, '..', 'relatorio');
  fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, `analise-${config.database}`);
  fs.writeFileSync(`${base}.md`, md.join(''));
  fs.writeFileSync(`${base}.json`, JSON.stringify({ gerado_em: new Date(), ...r, achados: a, erros }, null, 2));

  console.log('\nResumo:');
  console.log(`  ${r.tabelas.length} tabelas, ${fmt(totalLinhas)} linhas, ${fmt(totalMb)} MB`);
  for (const [k, v] of pontos) if (v) console.log(`  - ${k}: ${v}`);
  console.log(`\nRelatório: ${base}.md\nDados:     ${base}.json`);
  if (erros.length) console.log(`(${erros.length} seções com erro — ver final do relatório)`);
}

main().catch(async (e) => {
  const dicas = {
    ESOCKET: 'SQL Server não respondeu em TCP. Verifique se o serviço está rodando e se o TCP/IP está habilitado na porta configurada.',
    ELOGIN: 'Falha de login. Confira usuário/senha e se a autenticação SQL (modo misto) está habilitada.',
    ETIMEOUT: 'Tempo de conexão esgotado. Verifique host/porta e firewall.',
  };
  console.error(`\nErro: ${e.message}`);
  if (dicas[e.code]) console.error(`Dica: ${dicas[e.code]}`);
  try { await pool?.close(); } catch {}
  process.exit(1);
});
