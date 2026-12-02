import * as z from 'zod/v4';
import { run } from '../../db/conexao.js';
import { ResponseFormat, normRow, mdTable, text, json, fit, pct, num } from '../../util/formatacao.js';
import { definirFerramenta } from '../definir.js';
import { Fabrica, DataInicio, DataFim, resolverFabrica, periodo, cabecalho } from './compartilhado.js';

export default definirFerramenta('petruz_qualidade', {
  title: 'Qualidade (checklists)',
  description: 'Checklists de qualidade (módulo Qualidade) num período. visao="resumo": por formulário, quantidade de verificações Conforme (C), Não Conforme (NC) e Não se Aplica (NA), % de conformidade e medições fora dos limites. visao="nao_conformidades": lista das NCs com inspeção, observação, setor responsável e status da ação corretiva.',
  inputSchema: z.strictObject({
    fabrica: Fabrica, visao: z.enum(['resumo', 'nao_conformidades']).default('resumo'),
    data_inicio: DataInicio, data_fim: DataFim,
    limite: z.number().int().min(1).max(300).default(50).describe('Máximo de NCs listadas'),
    response_format: ResponseFormat,
  }),
}, async ({ fabrica, visao, data_inicio, data_fim, limite, response_format }) => {
  const fab = await resolverFabrica(fabrica);
  const [ini, fim] = periodo(data_inicio, data_fim);
  const p = { f: fab.codigo, ini, fim, n: limite };
  const base = `FROM Qua_check C
    JOIN Qua_daily_info D ON D.id_daily_info = C.fk_daily_info
    JOIN Qua_form F ON F.id_form = D.fk_form
    LEFT JOIN Qua_inspection I ON I.id_inspection = C.fk_inspection
    LEFT JOIN Qua_check_value V ON V.id_value = C.fk_value
    WHERE D.fk_factory = @f AND D.date BETWEEN @ini AND @fim`;

  if (visao === 'resumo') {
    const [forms, medidas] = await Promise.all([
      run(`SELECT F.title AS formulario, COUNT(DISTINCT D.id_daily_info) AS registros,
                  SUM(CASE WHEN V.value = 'C' THEN 1 ELSE 0 END) AS C, SUM(CASE WHEN V.value = 'NC' THEN 1 ELSE 0 END) AS NC,
                  SUM(CASE WHEN V.value = 'NA' THEN 1 ELSE 0 END) AS NA
           ${base} GROUP BY F.title ORDER BY NC DESC, F.title`, p),
      run(`SELECT F.title AS formulario, St.description AS medicao, COUNT(*) AS medicoes,
                  SUM(CASE WHEN SV.value < R.min_value OR SV.value > R.max_value THEN 1 ELSE 0 END) AS fora_limite,
                  MIN(R.min_value) AS minimo, MAX(R.max_value) AS maximo
           FROM Qua_step_value SV
           JOIN Qua_daily_info D ON D.id_daily_info = SV.fk_daily_info
           JOIN Qua_step St ON St.id_step = SV.fk_step
           JOIN Qua_form F ON F.id_form = D.fk_form
           LEFT JOIN Qua_restriction R ON R.id_restriction = St.fk_restriction
           WHERE D.fk_factory = @f AND D.date BETWEEN @ini AND @fim
           GROUP BY F.title, St.description
           HAVING SUM(CASE WHEN SV.value < R.min_value OR SV.value > R.max_value THEN 1 ELSE 0 END) > 0
           ORDER BY fora_limite DESC`, p),
    ]);
    const f2 = forms.map((r) => ({ ...r, conformidade: r.C + r.NC ? r.C / (r.C + r.NC) : null }));
    if (response_format === 'json') return json({ fabrica: fab, periodo: { inicio: ini, fim }, formularios: f2, medicoes_fora_limite: medidas.map(normRow) });
    if (!forms.length) return text(cabecalho(fab, `qualidade de ${ini} a ${fim}`) + 'Nenhum checklist registrado no período para esta fábrica.');
    return text(cabecalho(fab, `qualidade de ${ini} a ${fim}`) +
      mdTable(f2.map((r) => ({ ...r, conformidade: pct(r.conformidade) })), ['formulario', 'registros', 'C', 'NC', 'NA', 'conformidade']) +
      `\n\nConformidade = C ÷ (C + NC).\n\n## Medições fora dos limites\n\n${mdTable(medidas.map(normRow))}`);
  }

  const rows = (await run(`
    SELECT TOP (@n) CONVERT(varchar(10), D.date, 120) AS data, F.title AS formulario, I.description AS inspecao,
           C.observation AS observacao, S.DESCRICAO AS setor_responsavel,
           ISNULL(NC.status, 'sem ação corretiva') AS acao_status, NC.acao_corretiva, C.id_check
    ${base.replace('WHERE', `LEFT JOIN Qua_corretiva_nc NC ON NC.id_check_nc = C.id_check
    LEFT JOIN SETORES S ON S.CODIGO = C.setor_resp_nc AND S.CODFABRICA = @f
    WHERE`)} AND V.value = 'NC'
    ORDER BY D.date DESC`, p)).map(normRow);
  if (response_format === 'json') return json({ fabrica: fab, periodo: { inicio: ini, fim }, nao_conformidades: rows });
  return fit(rows, (page) => text(cabecalho(fab, `não conformidades de ${ini} a ${fim}`) + `${page.length} NC(s), mais recentes primeiro.\n\n${mdTable(page)}`));
});
