// Catálogo de ferramentas do servidor. Para adicionar uma: crie o arquivo na pasta e inclua no index.js dela.
import banco from './banco/index.js';
import negocio from './negocio/index.js';

export const ferramentas = [...banco, ...negocio];

export function registrarFerramentas(server) {
  for (const f of ferramentas) server.registerTool(f.nome, f.config, f.handler);
}
