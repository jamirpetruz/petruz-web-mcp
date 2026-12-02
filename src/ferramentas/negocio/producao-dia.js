import * as z from 'zod/v4';
import { run } from '../../db/conexao.js';
import { ResponseFormat, normRow, mdTable, text, json, pct, num } from '../../util/formatacao.js';
import { diaProducao } from '../../dominio/index.js';
import { definirFerramenta } from '../definir.js';
import { Fabrica, Data, Setor, resolverFabrica, NOMES_SETOR_LINHA, cabecalho } from './compartilhado.js';

export default definirFerramenta('petruz_producao_dia', {
  title: 'Produção do dia (programado × produzido)',
  description: 'Programado (programação do dia), produzido e desperdício (apontamentos bi-horários) por setor e linha num dia de produção, com o % atingido da meta. Ex.: "quanto a linha de envase produziu ontem?"',
  inputSchema: z.strictObject({ fabrica: Fabrica, data: Data, setor: Setor, response_format: ResponseFormat }),
}, async ({ fabrica, data, setor, response_format }) => {
  const fab = await resolverFabrica(fabrica);
  const dia = data ?? diaProducao();
  const rows = (await run(`
    DECLARE @dia date = @d;
    DECLARE @ph int = (SELECT MAX(CODIGO) FROM PROGRAMACAOHEADER WHERE DATA = @dia AND CODFABRICA = @f);
    DECLARE @ah int = (SELECT MAX(CODIGO) FROM ApontamentosHeader WHERE DATA = @dia AND CODFABRICA = @f);
    WITH P AS (SELECT codsetor, codlinha, SUM(quantidade) AS programado, COUNT(*) AS itens
               FROM Programacao WHERE codheader = @ph AND codfabrica = @f GROUP BY codsetor, codlinha),
         A AS (SELECT CodSetor AS codsetor, CodLinha AS codlinha, SUM(Valor) AS produzido, SUM(desperdicio) AS desperdicio,
                      MAX(Unidade) AS unidade, COUNT(*) AS apontamentos
               FROM Apontamentos WHERE CodApontHeader = @ah AND CodFabrica = @f GROUP BY CodSetor, CodLinha),
         X AS (SELECT COALESCE(P.codsetor, A.codsetor) AS codsetor, COALESCE(P.codlinha, A.codlinha) AS codlinha,
                      ISNULL(P.programado, 0) AS programado, ISNULL(A.produzido, 0) AS produzido,
                      ISNULL(A.desperdicio, 0) AS desperdicio, A.unidade, ISNULL(P.itens, 0) AS itens_programados,
                      ISNULL(A.apontamentos, 0) AS apontamentos
               FROM P FULL JOIN A ON A.codsetor = P.codsetor AND A.codlinha = P.codlinha)
    SELECT X.codsetor, S.DESCRICAO AS setor, X.codlinha, L.descricao AS linha, X.programado, X.produzido, X.desperdicio,
           X.unidade, X.itens_programados, X.apontamentos
    FROM X ${NOMES_SETOR_LINHA}
    WHERE @s IS NULL OR X.codsetor = @s
    ORDER BY S.DESCRICAO, L.descricao`, { d: dia, f: fab.codigo, s: setor ?? null })).map((r) => ({
    ...normRow(r), atingido: r.programado > 0 ? r.produzido / r.programado : null,
  }));
  const tot = rows.reduce((t, r) => ({ programado: t.programado + r.programado, produzido: t.produzido + r.produzido, desperdicio: t.desperdicio + r.desperdicio }), { programado: 0, produzido: 0, desperdicio: 0 });
  if (response_format === 'json') return json({ fabrica: fab, data: dia, linhas: rows, totais: tot });
  if (!rows.length) return text(cabecalho(fab, `dia ${dia}`) + 'Sem programação nem apontamentos neste dia.');
  return text(cabecalho(fab, `dia de produção ${dia} (06:00 → 05:59)`) +
    mdTable(rows.map((r) => ({ ...r, atingido: pct(r.atingido), programado: num(r.programado), produzido: num(r.produzido), desperdicio: num(r.desperdicio) })),
      ['setor', 'linha', 'programado', 'produzido', 'atingido', 'desperdicio', 'unidade', 'apontamentos']) +
    `\n\nObs.: os totais somam unidades diferentes entre setores; compare por linha.`);
});
