// Ferramentas de negócio do PetruzWeb: produção, OEE, PAMCO, paradas, manutenção, qualidade e rendimento.
import cadastros from './cadastros.js';
import producaoDia from './producao-dia.js';
import oee from './oee.js';
import pamcoDia from './pamco-dia.js';
import rankingParadas from './ranking-paradas.js';
import manutencao from './manutencao.js';
import qualidade from './qualidade.js';
import rendimento from './rendimento.js';

export default [
  cadastros,
  producaoDia,
  oee,
  pamcoDia,
  rankingParadas,
  manutencao,
  qualidade,
  rendimento,
];
