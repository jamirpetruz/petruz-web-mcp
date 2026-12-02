import * as z from 'zod/v4';
import { run } from '../../db/conexao.js';
import { ResponseFormat, normRow, mdTable, text, json, num } from '../../util/formatacao.js';
import { definirFerramenta } from '../definir.js';
import { DataInicio, DataFim, periodo } from './compartilhado.js';

export default definirFerramenta('petruz_rendimento', {
  title: 'Rendimento de açaí (lotes × compras)',
  description: 'Resumo do módulo Rendimento (lotes de produção ligados às cargas de compra): lotes, latas, produzido, rendimento ponderado = (Produzido + Sobra) ÷ Latas, rendimento padrão, lotes abaixo do padrão (Produzido ÷ Latas < padrão), preço médio da lata e sólidos. Agrupa por mês, fábrica, fornecedor, região ou tipo. A "fábrica" aqui é o texto da planilha (ex.: BELA, PETRUZ), não o cadastro de fábricas.',
  inputSchema: z.strictObject({
    agrupar_por: z.enum(['mes', 'fabrica', 'fornecedor', 'regiao', 'tipo']).default('mes'),
    data_inicio: DataInicio, data_fim: DataFim,
    fabrica_planilha: z.string().max(60).optional().describe('Filtra pelo texto da fábrica do Rendimento (ex.: "BELA")'),
    fornecedor: z.string().max(100).optional().describe('Trecho do nome do fornecedor'),
    top: z.number().int().min(1).max(200).default(50),
    response_format: ResponseFormat,
  }),
}, async ({ agrupar_por, data_inicio, data_fim, fabrica_planilha, fornecedor, top, response_format }) => {
  const [ini, fim] = data_inicio || data_fim ? periodo(data_inicio, data_fim) : ['1900-01-01', '2999-12-31'];
  const dim = { mes: `FORMAT(P.data, 'yyyy-MM')`, fabrica: `ISNULL(RL.fabrica, '(sem)')`, fornecedor: `ISNULL(P.fornecedor, '(sem)')`, regiao: `ISNULL(P.regiao, '(sem)')`, tipo: `ISNULL(P.tipo, '(sem)')` }[agrupar_por];
  const rows = (await run(`
    SELECT TOP (@n) ${dim} AS item, COUNT(*) AS lotes, SUM(P.latas) AS latas, SUM(P.produzido) AS produzido,
           SUM(P.produzido + ISNULL(P.sobra, 0)) / NULLIF(SUM(P.latas), 0) AS rendimento,
           AVG(RL.rendimento_padrao) AS rendimento_padrao,
           SUM(CASE WHEN P.latas > 0 AND RL.rendimento_padrao IS NOT NULL AND P.produzido / P.latas < RL.rendimento_padrao THEN 1 ELSE 0 END) AS lotes_abaixo_padrao,
           AVG(C.preco_lata) AS preco_lata_medio, AVG(P.solido) AS solido_medio, MIN(P.data) AS primeiro, MAX(P.data) AS ultimo
    FROM Rendimento_Producao P
    LEFT JOIN Rendimento_Linhas RL ON RL.producao_id = P.id
    LEFT JOIN Rendimento_Compras C ON C.id = RL.compra_id
    WHERE P.data BETWEEN @ini AND @fim
      AND (@fp IS NULL OR RL.fabrica LIKE '%' + @fp + '%') AND (@fo IS NULL OR P.fornecedor LIKE '%' + @fo + '%')
    GROUP BY ${dim}
    ORDER BY ${agrupar_por === 'mes' ? 'item' : 'produzido DESC'}`,
    { ini, fim, fp: fabrica_planilha ?? null, fo: fornecedor ?? null, n: top })).map(normRow);
  if (response_format === 'json') return json({ agrupar_por, periodo: { inicio: ini, fim }, grupos: rows });
  return text(`Rendimento por **${agrupar_por}**${data_inicio || data_fim ? ` de ${ini} a ${fim}` : ' (todo o histórico)'}.\n\n` +
    mdTable(rows.map((r) => ({ [agrupar_por]: r.item, lotes: r.lotes, latas: num(r.latas, 0), produzido: num(r.produzido, 0), rendimento: num(r.rendimento),
      padrao: num(r.rendimento_padrao), abaixo_padrao: r.lotes_abaixo_padrao, 'R$/lata': num(r.preco_lata_medio), solido: num(r.solido_medio) }))) +
    '\n\nAs colunas calculadas da planilha (Polpa Esp., preço sugerido) ficam no PetruzWeb e não são recalculadas aqui.');
});
