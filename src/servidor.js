// Fábrica do servidor MCP: uma instância por conexão, com todas as ferramentas registradas.
import { McpServer } from '@modelcontextprotocol/server';
import { NOME_SERVIDOR, VERSAO } from './config.js';
import { registrarFerramentas } from './ferramentas/index.js';

export function createServer() {
  const server = new McpServer({ name: NOME_SERVIDOR, version: VERSAO });
  registrarFerramentas(server);
  return server;
}
