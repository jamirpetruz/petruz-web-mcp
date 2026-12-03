// Catálogo de ferramentas do servidor. Para adicionar uma: crie o arquivo na pasta e inclua no index.js dela.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import banco from './banco/index.js';
import negocio from './negocio/index.js';

export const ferramentas = [...banco, ...negocio];

function registrarAcesso(pessoa, ferramenta, args) {
  const { logAcessos } = config.http;
  fs.mkdirSync(path.dirname(logAcessos), { recursive: true });
  fs.appendFileSync(logAcessos, `${JSON.stringify({ quando: new Date().toISOString(), pessoa, ferramenta, args })}\n`);
}

/** Com "pessoa" (acesso pela rede), cada chamada fica registrada em logs/acessos.log. */
export function registrarFerramentas(server, pessoa) {
  for (const f of ferramentas) {
    server.registerTool(f.nome, f.config, pessoa === undefined ? f.handler : (args, ctx) => {
      registrarAcesso(pessoa, f.nome, args);
      return f.handler(args, ctx);
    });
  }
}
