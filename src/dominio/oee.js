// OEE, duração e capacidade, como no PetruzWeb.
// Fontes PHP: Apontamentoproducao/.../Model/OeeProducao.php, DuracaoProducao.php, CapacidadeMaquinasProcesso.php
import { hhmm, minutoDiaProducao, somar, unir } from './tempo.js';

const TOLERANCIA = 5;

/** DuracaoProducao::passaDoDia — produção de mais de 24h. */
export function passaDoDia(horainicio, horafim, quantidade, capacidadeMinuto) {
  const q = Number(quantidade), c = Number(capacidadeMinuto);
  if (!(q > 0) || !(c > 0)) return false;
  const necessarios = q / c;
  if (necessarios < 1440 - TOLERANCIA) return false;
  const rel = (minutoDiaProducao(hhmm(horafim)) - minutoDiaProducao(hhmm(horainicio)) + 1440) % 1440;
  const sobra = (((necessarios - rel) % 1440) + 1440) % 1440;
  return sobra <= TOLERANCIA || sobra >= 1440 - TOLERANCIA;
}

/** CapacidadeMaquinasProcesso::somar — soma a capacidade de cada máquina uma vez; unidade mais frequente. */
export function somarCapacidade(maquinas) {
  const caps = new Map(), unidades = new Map();
  for (const m of maquinas) {
    const cod = String(m.codigo ?? '').trim();
    if (!cod || caps.has(cod) || m.capacidade == null || m.capacidade === '') continue;
    caps.set(cod, Number(m.capacidade));
    const u = String(m.unidade ?? '').trim();
    if (u) {
      const k = u.toUpperCase();
      const e = unidades.get(k) ?? { texto: u, vezes: 0 };
      e.vezes++;
      unidades.set(k, e);
    }
  }
  let unidade = '', max = 0;
  for (const e of unidades.values()) if (e.vezes > max) { max = e.vezes; unidade = e.texto; }
  return { total: caps.size ? [...caps.values()].reduce((a, b) => a + b, 0) : null, unidade };
}

// ---------- OEE (OeeProducao.php) ----------

/** Intervalo de um item da programação [início, fim] em minutos do dia; null sem horário. */
export function intervaloItem(item) {
  const hi = hhmm(item.horainicio), hf = hhmm(item.horafim);
  if (!hi || !hf) return null;
  let ini = minutoDiaProducao(hi), fim = minutoDiaProducao(hf);
  if (ini === fim && !item.passa_do_dia) { ini = 0; fim = 1440; }
  else if (item.passa_do_dia || fim < ini) fim = 1440;
  return [ini, fim];
}

function intervalosProgramados(itens, agora = null) {
  const ints = [];
  for (const it of itens) {
    const iv = intervaloItem(it);
    if (!iv) continue;
    let [ini, fim] = iv;
    if (agora != null) fim = Math.min(fim, agora);
    if (fim > ini) ints.push([ini, fim]);
  }
  return unir(ints);
}

/** Paradas (motivo tipo 1) de qualquer máquina, unidas, dentro do horário programado. */
export function minutosParadosNoProgramado(itens, paradas, agora = null) {
  const ints = [];
  for (const p of paradas) {
    const hi = hhmm(p.inicio), hf = hhmm(p.fim);
    if (!hi || !hf) continue;
    const ini = minutoDiaProducao(hi);
    let fim = minutoDiaProducao(hf);
    if (fim < ini) fim = 1440;
    if (fim > ini) ints.push([ini, fim]);
  }
  const parado = unir(ints);
  let total = 0;
  for (const pr of intervalosProgramados(itens, agora))
    for (const pa of parado) total += Math.max(0, Math.min(pr[1], pa[1]) - Math.max(pr[0], pa[0]));
  return total;
}

export function calcularOee(itens, capacidadeMinuto, producaoBoa, desperdicio, minutosParados, agora = null) {
  const programado = somar(intervalosProgramados(itens, agora));
  const parado = Math.min(Math.max(0, Number(minutosParados) || 0), programado);
  const operando = programado - parado;
  const cap = Number(capacidadeMinuto) || 0;
  const boa = Math.max(0, Number(producaoBoa) || 0);
  const total = boa + Math.max(0, Number(desperdicio) || 0);
  const teorica = cap > 0 ? cap * operando : null;
  const disponibilidade = programado > 0 ? operando / programado : null;
  const desempenho = teorica ? total / teorica : null;
  const qualidade = total > 0 ? boa / total : null;
  let oee = null;
  if (disponibilidade != null && desempenho != null && qualidade != null) oee = disponibilidade * desempenho * qualidade;
  else if (programado > 0 && cap > 0 && boa === 0) oee = 0;
  return {
    oee, disponibilidade, desempenho, qualidade,
    minutos_programados: programado, minutos_parados: parado, minutos_operando: operando,
    producao_boa: boa, producao_total: total, producao_teorica: teorica, capacidade_minuto: cap > 0 ? cap : null,
  };
}
