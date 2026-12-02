import * as z from 'zod/v4';
import { run } from '../../db/conexao.js';
import { ResponseFormat, mdTable, text, json, pct, num } from '../../util/formatacao.js';
import { formatarMinutos } from '../../dominio/index.js';
import { definirFerramenta } from '../definir.js';
import { Fabrica, DataInicio, DataFim, Setor, Linha, resolverFabrica, periodo, JOIN_DIARIO, cabecalho } from './compartilhado.js';

export default definirFerramenta('petruz_ranking_paradas', {
  title: 'Ranking (Pareto) de paradas',
  description: 'Pareto das paradas do diário de produção num período: minutos, ocorrências, % e % acumulado, agrupados por motivo, máquina, linha, grupo de motivo ou estado PAMCO. Soma os minutos de cada máquina (a mesma parada em 3 máquinas conta 3 vezes). Ex.: "quais os motivos que mais pararam a fábrica em novembro?"',
  inputSchema: z.strictObject({
    fabrica: Fabrica, data_inicio: DataInicio, data_fim: DataFim, setor: Setor, linha: Linha,
    agrupar_por: z.enum(['motivo', 'maquina', 'linha', 'grupo', 'estado']).default('motivo').describe('Dimensão do ranking'),
    somente_paradas: z.boolean().default(true).describe('true = só motivos que contam como parada (tipo 1, como o sistema); false = todos os lançamentos'),
    top: z.number().int().min(1).max(100).default(20).describe('Quantos itens listar'),
    response_format: ResponseFormat,
  }),
}, async ({ fabrica, data_inicio, data_fim, setor, linha, agrupar_por, somente_paradas, top, response_format }) => {
  const fab = await resolverFabrica(fabrica);
  const [ini, fim] = periodo(data_inicio, data_fim);
  const dim = {
    motivo: `CONCAT(DP.codmotivo, ' - ', MO.descricao)`,
    maquina: `CONCAT(M.descricao, ' (', S.DESCRICAO, ' › ', L.descricao, ')')`,
    linha: `CONCAT(S.DESCRICAO, ' › ', L.descricao)`,
    grupo: `ISNULL(TNE.descricao, 'Sem grupo')`,
    estado: `CASE MO.estado WHEN 0 THEN 'Disponível' WHEN 1 THEN 'Em Produção' WHEN 2 THEN 'Paradas Processo' WHEN 3 THEN 'Falta de Matéria-Prima/Produto' WHEN 4 THEN 'Indisponível' ELSE 'Sem estado' END`,
  }[agrupar_por];
  const rows = await run(`
    DECLARE @i date = @ini, @e date = @fim;
    WITH B AS (
      SELECT ${dim} AS item, DP.codmaquina,
             CASE WHEN DP.inicio < '06:00' THEN DATEADD(DAY, -1, DPH.DATA) ELSE DPH.DATA END AS dia,
             (DATEDIFF(MINUTE, CAST('06:00' AS time), DP.inicio) + 1440) % 1440 AS mi,
             (DATEDIFF(MINUTE, CAST('06:00' AS time), DP.fim) + 1440) % 1440 AS mf
      ${JOIN_DIARIO}
      LEFT JOIN MotivosNaoEficiencia MO ON MO.CodigoAuxiliar = DP.codmotivo
      LEFT JOIN TiposNaoEficiencia TNE ON TNE.codigo = MO.CODTIPO
      LEFT JOIN Maquinas M ON M.codigo = DP.codmaquina AND M.codfabrica = DP.codfabrica
      LEFT JOIN SETORES S ON S.CODIGO = DP.codsetor AND S.CODFABRICA = DP.codfabrica
      LEFT JOIN LinhasDeProducao L ON L.codigo = DP.codlinha AND L.codsetor = DP.codsetor AND L.codfabrica = DP.codfabrica
      WHERE DP.codfabrica = @f AND DPH.DATA BETWEEN @i AND DATEADD(DAY, 1, @e) AND DP.fim IS NOT NULL
        AND (@sp = 0 OR MO.tipo = 1) AND (@s IS NULL OR DP.codsetor = @s) AND (@l IS NULL OR DP.codlinha = @l))
    SELECT item, COUNT(*) AS ocorrencias, SUM(CASE WHEN mf < mi THEN 1440 - mi ELSE mf - mi END) AS minutos,
           COUNT(DISTINCT dia) AS dias_com_ocorrencia
    FROM B WHERE dia BETWEEN @i AND @e
    GROUP BY item ORDER BY minutos DESC`,
    { ini, fim, f: fab.codigo, s: setor ?? null, l: linha ?? null, sp: somente_paradas ? 1 : 0 });
  const total = rows.reduce((s, r) => s + r.minutos, 0);
  let acum = 0;
  const ranking = rows.slice(0, top).map((r) => {
    acum += r.minutos;
    return { ...r, horas: +(r.minutos / 60).toFixed(1), pct: total ? r.minutos / total : 0, pct_acumulado: total ? acum / total : 0 };
  });
  const resumo = { fabrica: fab, periodo: { inicio: ini, fim }, agrupar_por, total_minutos: total, itens_distintos: rows.length };
  if (response_format === 'json') return json({ ...resumo, ranking });
  return text(cabecalho(fab, `paradas de ${ini} a ${fim} por ${agrupar_por}`) +
    `Total: **${formatarMinutos(total)}** em ${rows.length} ${agrupar_por}(s) distintos${rows.length > top ? `; mostrando os ${top} maiores` : ''}.\n\n` +
    mdTable(ranking.map((r) => ({ [agrupar_por]: r.item, tempo: formatarMinutos(r.minutos), ocorrencias: r.ocorrencias, dias: r.dias_com_ocorrencia, '%': pct(r.pct), '% acum.': pct(r.pct_acumulado) }))));
});
