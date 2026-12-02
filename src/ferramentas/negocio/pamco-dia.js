import * as z from 'zod/v4';
import { run } from '../../db/conexao.js';
import { ResponseFormat, mdTable, text, json, fit, pct, num } from '../../util/formatacao.js';
import { diaProducao, formatarMinutos, montarPamco, analisarPamco } from '../../dominio/index.js';
import { definirFerramenta } from '../definir.js';
import { Fabrica, Data, Setor, Linha, resolverFabrica, FILTRO_DIA_DIARIO, JOIN_DIARIO, cabecalho } from './compartilhado.js';

export default definirFerramenta('petruz_pamco_dia', {
  title: 'Acompanhamento PAMCO do dia',
  description: 'Análise PAMCO do diário de produção num dia (06:00 → 05:59), por linha: minutos em cada estado (Em Produção, Paradas Processo, Falta de MP, Indisponível, Disponível), paradas e paradas curtas (<10 min), maior parada, resumo por máquina e a lista de paradas de 10+ min. Mesma lógica da tela "Acompanhamento PAMCO".',
  inputSchema: z.strictObject({
    fabrica: Fabrica, data: Data, setor: Setor, linha: Linha,
    incluir_ocorrencias: z.boolean().default(true).describe('Listar as paradas de 10 minutos ou mais'),
    response_format: ResponseFormat,
  }),
}, async ({ fabrica, data, setor, linha, incluir_ocorrencias, response_format }) => {
  const fab = await resolverFabrica(fabrica);
  const dia = data ?? diaProducao();
  const lanc = await run(`DECLARE @dia date = @d;
    SELECT DP.codsetor, S.descricao AS setor, DP.codlinha, L.descricao AS linha, DP.codmaquina, M.descricao AS maquina,
           DP.codmotivo, MO.descricao AS motivo, MO.estado, TNE.descricao AS grupo,
           CONVERT(varchar(5), DP.inicio, 108) AS inicio, CONVERT(varchar(5), DP.fim, 108) AS fim, DP.detalhes
    ${JOIN_DIARIO}
    LEFT JOIN Setores S ON S.codigo = DP.codsetor AND S.codfabrica = DP.codfabrica
    LEFT JOIN LinhasDeProducao L ON L.codigo = DP.codlinha AND L.codsetor = DP.codsetor AND L.codfabrica = DP.codfabrica
    LEFT JOIN Maquinas M ON M.codigo = DP.codmaquina AND M.codfabrica = DP.codfabrica
    LEFT JOIN MotivosNaoEficiencia MO ON MO.CodigoAuxiliar = DP.codmotivo
    LEFT JOIN TiposNaoEficiencia TNE ON TNE.codigo = MO.CODTIPO
    WHERE DP.codfabrica = @f AND ${FILTRO_DIA_DIARIO}
      AND (@s IS NULL OR DP.codsetor = @s) AND (@l IS NULL OR DP.codlinha = @l)
    ORDER BY S.descricao, L.descricao, M.descricao, DP.codmaquina, (DATEDIFF(MINUTE, CAST('06:00' AS TIME), DP.inicio) + 1440) % 1440`,
    { d: dia, f: fab.codigo, s: setor ?? null, l: linha ?? null });
  const analises = montarPamco(lanc).map(analisarPamco);
  if (!incluir_ocorrencias) analises.forEach((a) => delete a.ocorrencias);
  if (response_format === 'json') return fit(analises, (page) => json({ fabrica: fab, data: dia, linhas: page, linhas_total: analises.length }));
  if (!analises.length) return text(cabecalho(fab, `dia ${dia}`) + 'Nenhum lançamento no diário de produção neste dia.');
  return fit(analises, (page) => text(cabecalho(fab, `PAMCO do dia de produção ${dia}`) + page.map((a) => {
    const estados = Object.entries(a.minutos_por_estado).filter(([, m]) => m > 0).map(([estado, m]) => ({ estado, tempo: formatarMinutos(m), '% do dia': pct(m / 1440) }));
    return `## ${a.setor} › ${a.linha}\n\nEm produção **${formatarMinutos(a.produzindo_min)}** · parado **${formatarMinutos(a.parado_min)}** · sem lançamento ${formatarMinutos(a.sem_lancamento_min)} · ` +
      `${a.paradas} parada(s), ${a.paradas_curtas.quantidade} curta(s) somando ${a.paradas_curtas.minutos} min` +
      (a.maior_parada ? ` · maior: ${a.maior_parada.motivo} em ${a.maior_parada.maquina} (${a.maior_parada.inicio}–${a.maior_parada.fim}, ${a.maior_parada.minutos} min)` : '') +
      `\n\n${mdTable(estados)}\n\n### Máquinas\n\n${mdTable(a.maquinas.map((m) => ({ ...m, produzindo_min: formatarMinutos(m.produzindo_min), parado_min: formatarMinutos(m.parado_min) })))}` +
      (a.ocorrencias?.length ? `\n\n### Paradas de 10+ min\n\n${mdTable(a.ocorrencias, ['inicio', 'fim', 'minutos', 'motivo', 'estado', 'maquinas', 'detalhes'])}` : '');
  }).join('\n\n') + (page.length < analises.length ? `\n\nMostrando ${page.length} de ${analises.length} linhas; filtre por setor ou linha.` : '')));
});
