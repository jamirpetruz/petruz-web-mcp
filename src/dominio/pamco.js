// Linha do tempo e análise PAMCO do diário de produção.
// Fontes PHP: Apontamentoproducao/.../Model/LinhaDoTempoPamco.php, AnalisePamco.php
import { hhmm, minutoDiaProducao, MINUTOS_DIA } from './tempo.js';

export const ESTADOS = { 0: 'Disponível', 1: 'Em Produção', 2: 'Paradas Processo', 3: 'Falta de Matéria-Prima/Produto', 4: 'Indisponível' };
const NOMES_MAPA = { ...ESTADOS, s: 'Sem estado', '.': 'Sem lançamento' };
const ESTADOS_PARADA = [2, 3, 4];
const CURTA = 10;
const PRIORIDADE = { 4: 6, 3: 5, 2: 4, 0: 3, 1: 2, s: 1, '.': 0 };
const PRIORIDADE_LINHA = { 1: 7, 4: 6, 3: 5, 2: 4, 0: 3, s: 1, '.': 0 };

/** Agrupa lançamentos por setor/linha e máquina (LinhaDoTempoPamco::montar). */
export function montarPamco(lancamentos) {
  const grupos = new Map();
  for (const l of lancamentos) {
    const inicio = hhmm(l.inicio);
    if (!inicio) continue;
    const fimTxt = hhmm(l.fim) || inicio;
    const de = minutoDiaProducao(inicio);
    let ate = minutoDiaProducao(fimTxt);
    const pontual = ate === de;
    if (ate < de) ate = MINUTOS_DIA;
    const codigo = String(l.codmotivo ?? '').trim();
    const motivo = String(l.motivo ?? '').trim();
    const estado = l.estado != null && ESTADOS[l.estado] ? Number(l.estado) : null;
    const barra = {
      codigo, titulo: motivo ? `${codigo} - ${motivo}` : `PAMCO ${codigo}`,
      detalhes: String(l.detalhes ?? '').trim(), inicio, fim: fimTxt,
      minuto_inicio: de, minuto_fim: ate, pontual, estado, grupo: String(l.grupo ?? '').trim(),
    };
    const kg = `${l.codsetor}-${l.codlinha}`;
    if (!grupos.has(kg)) grupos.set(kg, {
      codsetor: l.codsetor, setor: String(l.setor ?? '').trim(), codlinha: l.codlinha,
      linha: String(l.linha ?? '').trim() || `Linha ${l.codlinha}`, maquinas: new Map(),
    });
    const g = grupos.get(kg);
    const km = Number(l.codmaquina ?? 0);
    if (!g.maquinas.has(km)) g.maquinas.set(km, { maquina: String(l.maquina ?? '').trim() || `Máquina ${km}`, barras: [] });
    g.maquinas.get(km).barras.push(barra);
  }
  return [...grupos.values()].map((g) => ({
    ...g,
    maquinas: [...g.maquinas.values()].map((m) => {
      const b = m.barras.sort((x, y) => x.minuto_inicio - y.minuto_inicio);
      // Lançamento pontual (ex.: "Início de Produção") dura até o próximo lançamento da máquina
      for (let i = 0; i < b.length; i++) {
        if (!b[i].pontual) continue;
        const prox = b.slice(i + 1).find((x) => x.minuto_inicio > b[i].minuto_inicio);
        if (prox) Object.assign(b[i], { pontual: false, fim: prox.inicio, minuto_fim: prox.minuto_inicio });
      }
      return { maquina: m.maquina, barras: b };
    }),
  }));
}

/** Análise de um grupo (AnalisePamco::analisar), sem a parte gráfica. */
export function analisarPamco(grupo) {
  const eventos = [];
  for (const m of grupo.maquinas) for (const b of m.barras) {
    const duracao = b.pontual ? 0 : Math.max(0, b.minuto_fim - b.minuto_inicio);
    eventos.push({ ...b, maquina: m.maquina, duracao, codigo_mapa: b.estado == null ? 's' : String(b.estado),
      parada: duracao > 0 && ESTADOS_PARADA.includes(b.estado) });
  }
  eventos.sort((a, b) => a.minuto_inicio - b.minuto_inicio || a.maquina.localeCompare(b.maquina));

  const mapas = new Map();
  for (const e of eventos) {
    if (!mapas.has(e.maquina)) mapas.set(e.maquina, Array(MINUTOS_DIA).fill('.'));
    const mapa = mapas.get(e.maquina);
    const fim = Math.min(MINUTOS_DIA, e.minuto_inicio + e.duracao);
    for (let i = e.minuto_inicio; i < fim; i++) if (PRIORIDADE[e.codigo_mapa] > PRIORIDADE[mapa[i]]) mapa[i] = e.codigo_mapa;
  }
  const linha = Array(MINUTOS_DIA).fill('.');
  for (const mapa of mapas.values())
    for (let i = 0; i < MINUTOS_DIA; i++) if (PRIORIDADE_LINHA[mapa[i]] > PRIORIDADE_LINHA[linha[i]]) linha[i] = mapa[i];

  const contar = (mapa) => mapa.reduce((c, k) => ((c[k] = (c[k] ?? 0) + 1), c), {});
  const porEstado = (c) => Object.fromEntries(Object.entries(NOMES_MAPA).map(([k, n]) => [n, c[k] ?? 0]));
  const cl = contar(linha);
  const paradas = eventos.filter((e) => e.parada);
  const maior = paradas.reduce((m, p) => (!m || p.duracao > m.duracao ? p : m), null);
  const resumoEvento = (e) => e && { motivo: e.titulo, maquina: e.maquina, inicio: e.inicio, fim: e.fim, minutos: e.duracao };

  const maquinas = [...mapas.entries()].sort(([a], [b]) => a.localeCompare(b, 'pt-BR', { numeric: true })).map(([nome, mapa]) => {
    const c = contar(mapa);
    const ps = paradas.filter((p) => p.maquina === nome);
    const mm = ps.reduce((m, p) => (!m || p.duracao > m.duracao ? p : m), null);
    return {
      maquina: nome, produzindo_min: c[1] ?? 0, parado_min: (c[2] ?? 0) + (c[3] ?? 0) + (c[4] ?? 0),
      paradas: ps.length, paradas_curtas: ps.filter((p) => p.duracao < CURTA).length,
      maior_parada: mm ? `${mm.titulo} (${mm.inicio}–${mm.fim}, ${mm.duracao} min)` : null,
    };
  });

  // Paradas de 10+ min; a mesma parada lançada em várias máquinas vira uma ocorrência
  const oc = new Map();
  for (const e of paradas) {
    if (e.duracao < CURTA) continue;
    const k = `${e.titulo}|${e.minuto_inicio}|${e.duracao}`;
    if (!oc.has(k)) oc.set(k, { inicio: e.inicio, fim: e.fim, minutos: e.duracao, motivo: e.titulo, estado: ESTADOS[e.estado], grupo: e.grupo, maquinas: new Set(), detalhes: new Set() });
    oc.get(k).maquinas.add(e.maquina);
    if (e.detalhes) oc.get(k).detalhes.add(e.detalhes);
  }
  const ocorrencias = [...oc.values()].map((o) => ({ ...o, maquinas: [...o.maquinas].join(', '), detalhes: [...o.detalhes].join(' / ') }));

  const curtas = paradas.filter((p) => p.duracao < CURTA);
  return {
    setor: grupo.setor, linha: grupo.linha, codsetor: grupo.codsetor, codlinha: grupo.codlinha,
    minutos_por_estado: porEstado(cl),
    produzindo_min: cl[1] ?? 0, parado_min: (cl[2] ?? 0) + (cl[3] ?? 0) + (cl[4] ?? 0), sem_lancamento_min: cl['.'] ?? 0,
    paradas: paradas.length,
    paradas_curtas: { quantidade: curtas.length, minutos: curtas.reduce((s, p) => s + p.duracao, 0), motivos: new Set(curtas.map((p) => p.titulo)).size },
    maior_parada: resumoEvento(maior),
    maquinas, ocorrencias,
  };
}
