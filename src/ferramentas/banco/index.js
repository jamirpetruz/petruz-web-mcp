// Ferramentas genéricas de exploração do banco (esquema e SELECT livre).
import resumoBanco from './resumo-banco.js';
import listarTabelas from './listar-tabelas.js';
import descreverTabela from './descrever-tabela.js';
import buscarColunas from './buscar-colunas.js';
import listarObjetos from './listar-objetos.js';
import definicaoObjeto from './definicao-objeto.js';
import consultaSql from './consulta-sql.js';

export default [
  resumoBanco,
  listarTabelas,
  descreverTabela,
  buscarColunas,
  listarObjetos,
  definicaoObjeto,
  consultaSql,
];
