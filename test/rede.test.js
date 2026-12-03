// Acesso pela rede: sobe o servidor HTTP numa porta livre, com tokens temporários. Precisa do banco. Rode: npm run test:rede
import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, it } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'petruz-mcp-'));
Object.assign(process.env, {
  MCP_TOKENS_ARQUIVO: path.join(pasta, 'tokens.json'), MCP_LOG_ACESSOS: path.join(pasta, 'acessos.log'),
  MCP_HOST: '127.0.0.1', MCP_PORT: '0', MCP_TLS_CERT: '', MCP_TLS_KEY: '',
});
const { criarToken, revogarToken } = await import('../src/tokens.js');

let processo, url;
before(async () => {
  processo = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'src', 'http.js')], { stdio: ['ignore', 'ignore', 'pipe'] });
  url = await new Promise((ok, erro) => {
    let saida = '';
    processo.stderr.on('data', (d) => { saida += d; const m = /http:\/\/\S+\/mcp/.exec(saida); if (m) ok(m[0]); });
    processo.on('exit', () => erro(new Error(saida)));
  });
});
after(() => { processo.kill(); fs.rmSync(pasta, { recursive: true, force: true }); });

const status = async (headers = {}) => (await fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
})).status;

it('recusa sem token e com token errado', async () => {
  assert.equal(await status(), 401);
  assert.equal(await status({ Authorization: 'Bearer errado' }), 401);
});

it('com token válido consulta o banco e registra o acesso; revogado, deixa de entrar', async () => {
  const Authorization = `Bearer ${criarToken('Maria')}`;
  const client = new Client({ name: 'teste-rede', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization } } }));
  assert.equal((await client.listTools()).tools.length, 15);
  const r = await client.callTool({ name: 'petruz_cadastros', arguments: { tipo: 'fabricas' } });
  assert.ok(!r.isError && r.content[0].text.includes('CASTANHAL'), r.content[0].text);
  await client.close();

  const log = fs.readFileSync(process.env.MCP_LOG_ACESSOS, 'utf8');
  assert.match(log, /Maria.*petruz_cadastros.*fabricas/);
  assert.ok(!log.includes(Authorization.slice(7)), 'o token não pode ir para o log');

  revogarToken('Maria');
  assert.equal(await status({ Authorization }), 401);
});
