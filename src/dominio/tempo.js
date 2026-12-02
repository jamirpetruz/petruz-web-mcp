// Dia de produção (06:00 às 05:59) e operações com intervalos de minutos.
// Portado de Application/src/Service/AppFunctions.php do PetruzWeb.

export const INICIO_DIA_PRODUCAO = 360; // 06:00
export const MINUTOS_DIA = 1440;

// ---------- Dia de produção (06:00 às 05:59) ----------

/** Dia de produção atual (AAAA-MM-DD): o dia começa às 06:00. */
export function diaProducao(agora = new Date()) {
  const d = new Date(agora.getTime() - INICIO_DIA_PRODUCAO * 60000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "HH:MM" → minutos desde as 06:00 (0..1439). */
export function minutoDiaProducao(hora) {
  const [h, m] = String(hora).split(':').map(Number);
  return (h * 60 + m - INICIO_DIA_PRODUCAO + 1440) % 1440;
}

/** Minuto do dia de produção → "HH:MM". */
export function relogio(minuto) {
  const r = (minuto + INICIO_DIA_PRODUCAO) % MINUTOS_DIA;
  return `${String(Math.floor(r / 60)).padStart(2, '0')}:${String(r % 60).padStart(2, '0')}`;
}

export function formatarMinutos(min) {
  min = Math.round(min);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}`;
}

/** Normaliza hora (Date do driver ou "HH:MM:SS") para "HH:MM"; '' quando nula. */
export const hhmm = (v) => (v == null ? '' : v instanceof Date ? v.toISOString().slice(11, 16) : String(v).slice(0, 5));

/** Une intervalos [ini, fim] sobrepostos. */
export function unir(intervalos) {
  const ord = [...intervalos].sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const i of ord) {
    const u = out.at(-1);
    if (u && i[0] <= u[1]) u[1] = Math.max(u[1], i[1]);
    else out.push([i[0], i[1]]);
  }
  return out;
}

/** Soma a duração de intervalos [ini, fim]. */
export const somar = (ints) => ints.reduce((s, [a, b]) => s + b - a, 0);
