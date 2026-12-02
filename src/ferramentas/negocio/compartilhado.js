// Parâmetros, resolução de fábrica/período e trechos SQL comuns às ferramentas de negócio.
// As regras seguem o código PHP do PetruzWeb; todas as consultas são parametrizadas e só leem.
import * as z from 'zod/v4';
import { config } from '../../config.js';
import { run } from '../../db/conexao.js';
import { diaProducao } from '../../dominio/index.js';

// ---------- Parâmetros comuns ----------

const DATA = /^\d{4}-\d{2}-\d{2}$/;
export const Fabrica = z.union([z.number().int(), z.string().min(1).max(60)]).optional()
  .describe('Fábrica: código (ex.: 5) ou parte do nome (ex.: "Castanhal", "Bela"). Sem valor, usa MCP_FABRICA_PADRAO do .env');
export const Data = z.string().regex(DATA).optional()
  .describe('Dia de produção AAAA-MM-DD (vai das 06:00 às 05:59 do dia seguinte). Padrão: dia de produção atual');
export const DataInicio = z.string().regex(DATA).optional().describe('Início do período AAAA-MM-DD. Padrão: 30 dias atrás');
export const DataFim = z.string().regex(DATA).optional().describe('Fim do período AAAA-MM-DD (inclusive). Padrão: dia de produção atual');
export const Setor = z.number().int().optional().describe('Código do setor (veja petruz_cadastros tipo "setores")');
export const Linha = z.number().int().optional().describe('Código da linha de produção (veja petruz_cadastros tipo "linhas")');

export async function resolverFabrica(f) {
  f ??= config.fabricaPadrao;
  if (f == null || f === '') throw new Error('Informe a fábrica (código ou nome). Use petruz_cadastros com tipo "fabricas" para ver a lista.');
  const rows = /^\d+$/.test(String(f))
    ? await run('SELECT CODIGO AS codigo, DESCRICAO AS descricao FROM FABRICAS WHERE CODIGO = @f', { f: Number(f) })
    : await run("SELECT CODIGO AS codigo, DESCRICAO AS descricao FROM FABRICAS WHERE DESCRICAO LIKE '%' + @f + '%' COLLATE Latin1_General_CI_AI", { f: String(f) });
  if (rows.length === 1) return rows[0];
  const todas = await run('SELECT CODIGO AS codigo, DESCRICAO AS descricao FROM FABRICAS ORDER BY CODIGO');
  const lista = todas.map((r) => `${r.codigo} = ${r.descricao}`).join('; ');
  throw new Error(rows.length ? `"${f}" corresponde a mais de uma fábrica. Use o código: ${lista}` : `Fábrica "${f}" não encontrada. Fábricas: ${lista}`);
}

export function periodo(ini, fim) {
  const f = fim ?? diaProducao();
  const i = ini ?? new Date(new Date(`${f}T12:00:00`).getTime() - 29 * 86400000).toISOString().slice(0, 10);
  if (i > f) throw new Error(`data_inicio (${i}) é maior que data_fim (${f}).`);
  return [i, f];
}

// Dia de produção no diário: o cabeçalho guarda a data do calendário; lançamentos antes das 06:00 são do dia anterior.
export const FILTRO_DIA_DIARIO = `((DPH.DATA = @dia AND DP.inicio >= '06:00') OR (DPH.DATA = DATEADD(DAY, 1, @dia) AND DP.inicio < '06:00'))`;
export const JOIN_DIARIO = `
  FROM DiarioProducao DP
  INNER JOIN DiarioProducaoHeader DPH ON DPH.Codigo = DP.coddiarioheader AND DPH.CodFabrica = DP.codfabrica
                                     AND DPH.CodSetor = DP.codsetor AND DPH.CodLinha = DP.codlinha`;
export const NOMES_SETOR_LINHA = `
  LEFT JOIN SETORES S ON S.CODIGO = X.codsetor AND S.CODFABRICA = @f
  LEFT JOIN LinhasDeProducao L ON L.codigo = X.codlinha AND L.codsetor = X.codsetor AND L.codfabrica = @f`;

export const cabecalho = (fab, extra) => `**${fab.descricao}** (fábrica ${fab.codigo}) · ${extra}\n\n`;
export const chave = (s, l) => `${Number(s)}-${Number(l)}`;
