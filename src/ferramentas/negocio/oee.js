import * as z from 'zod/v4';
import { run } from '../../db/conexao.js';
import { ResponseFormat, mdTable, text, json, pct, num } from '../../util/formatacao.js';
import { diaProducao, minutoDiaProducao, formatarMinutos, calcularOee, minutosParadosNoProgramado, passaDoDia, somarCapacidade } from '../../dominio/index.js';
import { definirFerramenta } from '../definir.js';
import { Fabrica, Data, Setor, Linha, resolverFabrica, FILTRO_DIA_DIARIO, JOIN_DIARIO, cabecalho, chave } from './compartilhado.js';

export default definirFerramenta('petruz_oee', {
  title: 'OEE por linha',
  description: 'Calcula o OEE de cada linha num dia de produção, como o painel de metas do PetruzWeb: Disponibilidade (tempo operando ÷ programado) × Desempenho (produção total ÷ capacidade das máquinas × tempo operando) × Qualidade (boa ÷ total). Paradas simultâneas de várias máquinas contam uma vez e só dentro do horário programado. No dia em andamento, conta até agora.',
  inputSchema: z.strictObject({ fabrica: Fabrica, data: Data, setor: Setor, linha: Linha, response_format: ResponseFormat }),
}, async ({ fabrica, data, setor, linha, response_format }) => {
  const fab = await resolverFabrica(fabrica);
  const dia = data ?? diaProducao();
  const p = { d: dia, f: fab.codigo, s: setor ?? null, l: linha ?? null };
  const filtro = (a) => `(@s IS NULL OR ${a}codsetor = @s) AND (@l IS NULL OR ${a}codlinha = @l)`;
  const decl = `DECLARE @dia date = @d; DECLARE @ph int = (SELECT MAX(CODIGO) FROM PROGRAMACAOHEADER WHERE DATA = @dia AND CODFABRICA = @f);`;

  const [itens, maqProg, maqDiario, paradas, producao, nomes] = await Promise.all([
    run(`${decl} SELECT codigo, codsetor, codlinha, codproduto, quantidade,
           CONVERT(varchar(5), horainicio, 108) AS horainicio, CONVERT(varchar(5), horafim, 108) AS horafim
         FROM Programacao WHERE codheader = @ph AND codfabrica = @f AND ${filtro('')}`, p),
    run(`${decl} SELECT DISTINCT PM.codprogramacao, PM.codsetor, PM.codlinha, M.codigo, M.capacidade, M.unidade
         FROM ProgramacaoMaquinas PM
         INNER JOIN Maquinas M ON M.codigo = PM.codmaquina AND M.codfabrica = PM.codfabrica AND M.codsetor = PM.codsetor AND M.CodLinhaDeProducao = PM.codlinha
         WHERE PM.codfabrica = @f AND PM.codprogramacaoheader = @ph AND ${filtro('PM.')}`, p),
    run(`DECLARE @dia date = @d; SELECT DISTINCT DP.codsetor, DP.codlinha, M.codigo, M.capacidade, M.unidade ${JOIN_DIARIO}
         INNER JOIN Maquinas M ON M.codigo = DP.codmaquina AND M.codfabrica = DP.codfabrica
         WHERE DP.codfabrica = @f AND ${FILTRO_DIA_DIARIO} AND ${filtro('DP.')}`, p),
    run(`DECLARE @dia date = @d; SELECT DP.codsetor, DP.codlinha, CONVERT(varchar(5), DP.inicio, 108) AS inicio, CONVERT(varchar(5), DP.fim, 108) AS fim
         ${JOIN_DIARIO} INNER JOIN MotivosNaoEficiencia MO ON MO.CodigoAuxiliar = DP.codmotivo
         WHERE DP.codfabrica = @f AND MO.tipo = 1 AND ${FILTRO_DIA_DIARIO} AND ${filtro('DP.')}`, p),
    run(`DECLARE @dia date = @d; DECLARE @ah int = (SELECT MAX(CODIGO) FROM ApontamentosHeader WHERE DATA = @dia AND CODFABRICA = @f);
         SELECT CodSetor AS codsetor, CodLinha AS codlinha, SUM(Valor) AS boa, SUM(desperdicio) AS desperdicio
         FROM Apontamentos WHERE CodApontHeader = @ah AND CodFabrica = @f AND ${filtro('')} GROUP BY CodSetor, CodLinha`, p),
    run(`SELECT L.codsetor, L.codigo AS codlinha, S.DESCRICAO AS setor, L.descricao AS linha FROM LinhasDeProducao L
         LEFT JOIN SETORES S ON S.CODIGO = L.codsetor AND S.CODFABRICA = L.codfabrica WHERE L.codfabrica = @f`, p),
  ]);

  const agora = dia === diaProducao() ? minutoDiaProducao(`${new Date().getHours()}:${new Date().getMinutes()}`) : null;
  const porChave = (rows) => rows.reduce((m, r) => m.set(chave(r.codsetor, r.codlinha), [...(m.get(chave(r.codsetor, r.codlinha)) ?? []), r]), new Map());
  const itensL = porChave(itens), maqP = porChave(maqProg), maqD = porChave(maqDiario), parL = porChave(paradas);
  const prod = new Map(producao.map((r) => [chave(r.codsetor, r.codlinha), r]));
  const nome = new Map(nomes.map((r) => [chave(r.codsetor, r.codlinha), r]));

  const linhas = [...itensL.entries()].map(([k, its]) => {
    let maquinas = maqP.get(k) ?? [], origem = 'programação';
    if (!maquinas.length) { maquinas = maqD.get(k) ?? []; origem = 'diário'; }
    const cap = somarCapacidade(maquinas);
    const itensOee = its.map((it) => {
      const capItem = somarCapacidade((maqP.get(k) ?? []).filter((m) => m.codprogramacao === it.codigo)).total;
      return { ...it, passa_do_dia: passaDoDia(it.horainicio, it.horafim, it.quantidade, capItem) };
    });
    const parado = minutosParadosNoProgramado(itensOee, parL.get(k) ?? [], agora);
    const pr = prod.get(k) ?? { boa: 0, desperdicio: 0 };
    const o = calcularOee(itensOee, cap.total, pr.boa, pr.desperdicio, parado, agora);
    const n = nome.get(k) ?? {};
    return { codsetor: its[0].codsetor, setor: n.setor, codlinha: its[0].codlinha, linha: n.linha, ...o,
      unidade: cap.unidade, maquinas_processo: new Set(maquinas.map((m) => m.codigo)).size, origem_maquinas: origem };
  }).sort((a, b) => `${a.setor}${a.linha}`.localeCompare(`${b.setor}${b.linha}`));

  if (response_format === 'json') return json({ fabrica: fab, data: dia, em_andamento: agora != null, linhas });
  if (!linhas.length) return text(cabecalho(fab, `dia ${dia}`) + 'Nenhuma linha com programação neste dia; sem programação não há tempo programado para o OEE.');
  return text(cabecalho(fab, `OEE do dia de produção ${dia}${agora != null ? ` (em andamento, até ${new Date().toTimeString().slice(0, 5)})` : ''}`) +
    mdTable(linhas.map((r) => ({
      setor: r.setor, linha: r.linha, OEE: pct(r.oee), disponibilidade: pct(r.disponibilidade), desempenho: pct(r.desempenho), qualidade: pct(r.qualidade),
      programado: formatarMinutos(r.minutos_programados), parado: formatarMinutos(r.minutos_parados),
      boa: num(r.producao_boa), desperdicio: num(r.producao_total - r.producao_boa),
      'cap/min': r.capacidade_minuto == null ? 'sem capacidade' : `${num(r.capacidade_minuto)} ${r.unidade}`,
    }))) +
    '\n\nDesempenho acima de 100% indica capacidade de máquina subdimensionada no cadastro ou apontamento acima do real.' +
    (linhas.some((r) => r.origem_maquinas === 'diário') ? ' Linhas sem máquinas na programação usam as máquinas com lançamento no diário, como o sistema.' : ''));
});
