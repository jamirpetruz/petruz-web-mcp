#!/usr/bin/env node
// Ponto de entrada: servidor MCP (stdio) para consultar o banco SQL Server PETRUZ, somente leitura.
// Credenciais em .env (veja .env.example). Rode: npm start
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { NOME_SERVIDOR } from './config.js';
import { DB, fecharPool } from './db/conexao.js';
import { createServer } from './servidor.js';

serveStdio(createServer);
console.error(`${NOME_SERVIDOR} rodando em stdio (banco ${DB})`);

for (const sinal of ['SIGINT', 'SIGTERM']) {
  process.on(sinal, async () => { await fecharPool(); process.exit(0); });
}
