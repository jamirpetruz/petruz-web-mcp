import * as z from 'zod/v4';
import { run } from '../../db/conexao.js';
import { ResponseFormat, normRow, mdTable, text, json, fit } from '../../util/formatacao.js';
import { ESTADOS } from '../../dominio/index.js';
import { definirFerramenta } from '../definir.js';
import { Fabrica, Setor, Linha, resolverFabrica, cabecalho } from './compartilhado.js';

export default definirFerramenta('petruz_cadastros', {
  title: 'Cadastros (fábricas, setores, linhas, máquinas, motivos)',
  description: 'Consulta os cadastros básicos para descobrir códigos: fábricas, setores, linhas de produção, máquinas (com capacidade por minuto) e motivos PAMCO (com estado e se contam como parada). Use antes das outras ferramentas para converter nomes em códigos.',
  inputSchema: z.strictObject({
    tipo: z.enum(['fabricas', 'setores', 'linhas', 'maquinas', 'motivos']).describe('Cadastro a consultar'),
    fabrica: Fabrica, setor: Setor, linha: Linha,
    busca: z.string().max(60).optional().describe('Trecho do nome para filtrar (ex.: "envase")'),
    response_format: ResponseFormat,
  }),
}, async ({ tipo, fabrica, setor, linha, busca, response_format }) => {
  const b = busca ?? null;
  let rows, fab;
  if (tipo === 'fabricas') {
    rows = await run('SELECT CODIGO AS codigo, DESCRICAO AS fabrica FROM FABRICAS ORDER BY CODIGO');
  } else if (tipo === 'motivos') {
    rows = (await run(`
      SELECT MO.CodigoAuxiliar AS codigo, MO.descricao AS motivo, TNE.descricao AS grupo, MO.estado,
             IIF(MO.tipo = 1, 'sim', 'não') AS conta_como_parada, MO.CONCEITO AS conceito
      FROM MotivosNaoEficiencia MO LEFT JOIN TiposNaoEficiencia TNE ON TNE.codigo = MO.CODTIPO
      WHERE @b IS NULL OR MO.descricao LIKE '%' + @b + '%' OR TNE.descricao LIKE '%' + @b + '%'
      ORDER BY TNE.descricao, MO.CodigoAuxiliar`, { b })).map((r) => ({ ...r, estado: ESTADOS[r.estado] ?? 'Sem estado' }));
  } else {
    fab = await resolverFabrica(fabrica);
    const p = { f: fab.codigo, s: setor ?? null, l: linha ?? null, b };
    if (tipo === 'setores') {
      rows = await run(`SELECT CODIGO AS codigo, DESCRICAO AS setor, CAPACIDADE AS capacidade, UNIDADE AS unidade FROM SETORES
        WHERE CODFABRICA = @f AND (@b IS NULL OR DESCRICAO LIKE '%' + @b + '%') ORDER BY DESCRICAO`, p);
    } else if (tipo === 'linhas') {
      rows = await run(`SELECT L.codsetor, S.DESCRICAO AS setor, L.codigo AS codlinha, L.descricao AS linha
        FROM LinhasDeProducao L LEFT JOIN SETORES S ON S.CODIGO = L.codsetor AND S.CODFABRICA = L.codfabrica
        WHERE L.codfabrica = @f AND (@s IS NULL OR L.codsetor = @s) AND (@b IS NULL OR L.descricao LIKE '%' + @b + '%')
        ORDER BY S.DESCRICAO, L.descricao`, p);
    } else {
      rows = await run(`SELECT M.codigo, M.descricao AS maquina, M.codsetor, S.DESCRICAO AS setor, M.CodLinhaDeProducao AS codlinha,
               L.descricao AS linha, M.capacidade AS capacidade_min, M.unidade, M.tipo, IIF(M.desativada = 1, 'sim', '') AS desativada
        FROM Maquinas M
        LEFT JOIN SETORES S ON S.CODIGO = M.codsetor AND S.CODFABRICA = M.codfabrica
        LEFT JOIN LinhasDeProducao L ON L.codigo = M.CodLinhaDeProducao AND L.codsetor = M.codsetor AND L.codfabrica = M.codfabrica
        WHERE M.codfabrica = @f AND (@s IS NULL OR M.codsetor = @s) AND (@l IS NULL OR M.CodLinhaDeProducao = @l)
          AND (@b IS NULL OR M.descricao LIKE '%' + @b + '%')
        ORDER BY S.DESCRICAO, L.descricao, M.descricao`, p);
    }
  }
  rows = rows.map(normRow);
  return fit(rows, (page) => response_format === 'json'
    ? json({ tipo, fabrica: fab ?? null, total: rows.length, itens: page })
    : text((fab ? cabecalho(fab, tipo) : '') + `${rows.length} registro(s)${page.length < rows.length ? `, mostrando ${page.length} (use "busca" para filtrar)` : ''}.\n\n${mdTable(page)}`));
});
