// Fábrica do servidor MCP: uma instância por conexão, com todas as ferramentas registradas.
import { McpServer } from '@modelcontextprotocol/server';
import { NOME_SERVIDOR, VERSAO } from './config.js';
import { registrarFerramentas } from './ferramentas/index.js';

/** Pela rede, o contexto traz a pessoa identificada pelo token; em stdio não há. */
export function createServer(contexto) {
  const server = new McpServer({ name: NOME_SERVIDOR, version: VERSAO });
  registrarFerramentas(server, contexto?.authInfo?.clientId);
  return server;
}
