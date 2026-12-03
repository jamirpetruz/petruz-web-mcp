// Ponto de entrada para uso pela rede: mesmo servidor MCP, por HTTP(S), com um token por pessoa.
// Crie os tokens com: npm run token -- criar "Nome". Rode: npm run start:rede
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { config, NOME_SERVIDOR } from './config.js';
import { DB, fecharPool } from './db/conexao.js';
import { createServer } from './servidor.js';
import { identificar, lerTokens } from './tokens.js';

const { host, porta, certificado, chave } = config.http;
if (Boolean(certificado) !== Boolean(chave)) throw new Error('Para usar HTTPS, informe MCP_TLS_CERT e MCP_TLS_KEY juntos.');

const responderMcp = toNodeHandler(createMcpHandler(createServer, { onerror: (e) => console.error('Erro no MCP:', e.message) }));

function atender(req, res) {
  const recusar = (status, erro, cabecalhos = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...cabecalhos }).end(JSON.stringify({ erro }));
  };
  if (req.url.split('?')[0] !== '/mcp') return recusar(404, 'Use o endereço /mcp.');
  let nome;
  try {
    nome = identificar(req.headers.authorization);
  } catch (e) {
    console.error('Não foi possível ler os tokens:', e.message);
    return recusar(500, 'Erro ao conferir o token.');
  }
  if (!nome) {
    console.error(`${new Date().toISOString()} acesso recusado de ${req.socket.remoteAddress}`);
    return recusar(401, 'Token ausente ou inválido.', { 'WWW-Authenticate': 'Bearer' });
  }
  req.auth = { token: '', clientId: nome, scopes: [] };
  return responderMcp(req, res);
}

const servidor = certificado
  ? https.createServer({ cert: fs.readFileSync(certificado), key: fs.readFileSync(chave) }, atender)
  : http.createServer(atender);

servidor.listen(porta, host, () => {
  console.error(`${NOME_SERVIDOR} em ${certificado ? 'https' : 'http'}://${host}:${servidor.address().port}/mcp (banco ${DB})`);
  if (!certificado) console.error('Aviso: sem HTTPS, o token trafega sem criptografia. Use só em rede confiável.');
  if (!lerTokens().length) console.error('Nenhum token criado ainda: ninguém consegue entrar. Crie com: npm run token -- criar "Nome"');
});

for (const sinal of ['SIGINT', 'SIGTERM']) {
  process.on(sinal, async () => { servidor.close(); await fecharPool(); process.exit(0); });
}
