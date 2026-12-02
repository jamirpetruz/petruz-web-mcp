import * as z from 'zod/v4';
import { run } from '../../db/conexao.js';
import { ResponseFormat, normRow, mdTable, text, json, fit, pct } from '../../util/formatacao.js';
import { formatarMinutos } from '../../dominio/index.js';
import { definirFerramenta } from '../definir.js';
import { Fabrica, DataInicio, DataFim, Setor, resolverFabrica, periodo, cabecalho } from './compartilhado.js';

export default definirFerramenta('petruz_manutencao', {
  title: 'Manutenção (OS e Fuguais)',
  description: 'Indicadores de manutenção. visao="resumo": OS e etiquetas Fuguai (anomalias) do período por status e tipo, com tempo médio de reparo (MTTR) e % finalizadas em atraso. visao="abertas": OS ainda não finalizadas/canceladas (todas, independente do período), mais antigas primeiro. visao="maquinas": máquinas com mais OS e mais horas de reparo no período.',
  inputSchema: z.strictObject({
    fabrica: Fabrica, visao: z.enum(['resumo', 'abertas', 'maquinas']).default('resumo'),
    data_inicio: DataInicio, data_fim: DataFim, setor: Setor,
    limite: z.number().int().min(1).max(200).default(30).describe('Máximo de linhas em "abertas" e "maquinas"'),
    response_format: ResponseFormat,
  }),
}, async ({ fabrica, visao, data_inicio, data_fim, setor, limite, response_format }) => {
  const fab = await resolverFabrica(fabrica);
  const [ini, fim] = periodo(data_inicio, data_fim);
  const p = { f: fab.codigo, ini, fim, s: setor == null ? null : String(setor), n: limite };
  // Execução real do serviço: campos *Enc (DataInicio/DataFim guardam o prazo planejado, início + 30 dias)
  const momento = (d, h) => `DATEADD(MINUTE, DATEDIFF(MINUTE, CAST('00:00' AS time), ISNULL(${h}, CAST('00:00' AS time))), CAST(${d} AS datetime2))`;
  const reparo = `CASE WHEN O.DataInicioEnc IS NOT NULL AND O.DataFimEnc IS NOT NULL
      THEN DATEDIFF(MINUTE, ${momento('O.DataInicioEnc', 'O.HoraInicioEnc')}, ${momento('O.DataFimEnc', 'O.HoraFimEnc')}) END`;
  const filtroOs = `O.codfabrica = @f AND (@s IS NULL OR LTRIM(RTRIM(O.codsetor)) = @s)`;
  const periodoOs = `O.data >= @ini AND O.data < DATEADD(DAY, 1, CAST(@fim AS date))`;
  const ABERTAS = `('Finalizada', 'Finalizada em Atraso', 'OS Cancelada')`;
  const nomesOs = `
    LEFT JOIN Maquinas M ON M.codigo = O.codequipamento AND M.codfabrica = O.codfabrica
    LEFT JOIN SETORES S ON CAST(S.CODIGO AS varchar(10)) = LTRIM(RTRIM(O.codsetor)) AND S.CODFABRICA = O.codfabrica`;

  if (visao === 'resumo') {
    const [porStatus, porTipo, fuguais] = await Promise.all([
      run(`SELECT ISNULL(O.status, '(vazio)') AS status, COUNT(*) AS qtd FROM OrdemServico O WHERE ${filtroOs} AND ${periodoOs} GROUP BY O.status ORDER BY qtd DESC`, p),
      run(`WITH R AS (SELECT O.tipo, O.status, ${reparo} AS min_reparo FROM OrdemServico O WHERE ${filtroOs} AND ${periodoOs})
           SELECT ISNULL(tipo, '(vazio)') AS tipo, COUNT(*) AS qtd,
                  SUM(CASE WHEN status LIKE 'Finalizada%' THEN 1 ELSE 0 END) AS finalizadas,
                  SUM(CASE WHEN status = 'Finalizada em Atraso' THEN 1 ELSE 0 END) AS em_atraso,
                  AVG(CASE WHEN status LIKE 'Finalizada%' AND min_reparo BETWEEN 0 AND 43200 THEN CAST(min_reparo AS float) END) AS mttr_min
           FROM R GROUP BY tipo ORDER BY qtd DESC`, p),
      run(`SELECT ISNULL(F.status, '(vazio)') AS status, COUNT(*) AS qtd FROM Fuguais F
           WHERE F.codfabrica = @f AND (@s IS NULL OR CAST(F.codsetor AS varchar(10)) = @s)
             AND F.data >= @ini AND F.data < DATEADD(DAY, 1, CAST(@fim AS date)) GROUP BY F.status ORDER BY qtd DESC`, p),
    ]);
    const tipos = porTipo.map((r) => ({ ...r, '% atraso': r.finalizadas ? pct(r.em_atraso / r.finalizadas) : '—', mttr: r.mttr_min == null ? '—' : formatarMinutos(r.mttr_min) }));
    if (response_format === 'json') return json({ fabrica: fab, periodo: { inicio: ini, fim }, os_por_status: porStatus, os_por_tipo: porTipo, fuguais_por_status: fuguais });
    return text(cabecalho(fab, `manutenção de ${ini} a ${fim}`) +
      `## OS por status\n\n${mdTable(porStatus)}\n\n## OS por tipo\n\n${mdTable(tipos, ['tipo', 'qtd', 'finalizadas', 'em_atraso', '% atraso', 'mttr'])}` +
      `\n\nMTTR = média do tempo de execução (início → fim do encerramento) das OS finalizadas, ignorando durações negativas ou acima de 30 dias. "Em atraso" = finalizada depois do prazo da OS.` +
      `\n\n## Etiquetas Fuguai (anomalias) por status\n\n${mdTable(fuguais)}`);
  }

  if (visao === 'abertas') {
    const rows = (await run(`
      SELECT TOP (@n) O.codigo AS os, CONVERT(varchar(10), O.data, 120) AS aberta_em, DATEDIFF(DAY, O.data, GETDATE()) AS dias,
             O.status, O.tipo, O.Prioridade AS prioridade, S.DESCRICAO AS setor, M.descricao AS maquina,
             O.maquinaparada AS maquina_parada, LEFT(O.DescricaoAnomalia, 150) AS anomalia
      FROM OrdemServico O ${nomesOs}
      WHERE ${filtroOs} AND ISNULL(O.status, '') NOT IN ${ABERTAS}
      ORDER BY O.data`, p)).map(normRow);
    const [{ total }] = await run(`SELECT COUNT(*) AS total FROM OrdemServico O WHERE ${filtroOs} AND ISNULL(O.status, '') NOT IN ${ABERTAS}`, p);
    if (response_format === 'json') return json({ fabrica: fab, total, os: rows });
    return fit(rows, (page) => text(cabecalho(fab, 'OS em aberto') + `${total} OS em aberto; mostrando as ${page.length} mais antigas.\n\n${mdTable(page)}`));
  }

  const rows = (await run(`
    WITH R AS (SELECT O.codequipamento, O.status, ${reparo} AS min_reparo FROM OrdemServico O WHERE ${filtroOs} AND ${periodoOs} AND O.codequipamento IS NOT NULL)
    SELECT TOP (@n) R.codequipamento AS codmaquina, M.descricao AS maquina, S.DESCRICAO AS setor, COUNT(*) AS os,
           SUM(CASE WHEN R.min_reparo BETWEEN 0 AND 43200 THEN R.min_reparo ELSE 0 END) AS min_reparo
    FROM R LEFT JOIN Maquinas M ON M.codigo = R.codequipamento AND M.codfabrica = @f
    LEFT JOIN SETORES S ON S.CODIGO = M.codsetor AND S.CODFABRICA = @f
    GROUP BY R.codequipamento, M.descricao, S.DESCRICAO ORDER BY os DESC, min_reparo DESC`, p)).map(normRow);
  if (response_format === 'json') return json({ fabrica: fab, periodo: { inicio: ini, fim }, maquinas: rows });
  return text(cabecalho(fab, `máquinas com mais OS de ${ini} a ${fim}`) +
    mdTable(rows.map((r) => ({ ...r, tempo_reparo: formatarMinutos(r.min_reparo) })), ['maquina', 'setor', 'os', 'tempo_reparo', 'codmaquina']));
});
