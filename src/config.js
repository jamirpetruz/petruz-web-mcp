// Configuração lida do .env (raiz do projeto) ou das variáveis de ambiente.
import path from 'node:path';

export const RAIZ = path.join(import.meta.dirname, '..');
try { process.loadEnvFile(path.join(RAIZ, '.env')); } catch { /* sem .env: usa variáveis do ambiente */ }

const numero = (nome, padrao) => {
  const v = process.env[nome];
  if (v == null || v === '') return padrao;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${nome} deve ser numérico (recebido "${v}").`);
  return n;
};

export const config = Object.freeze({
  banco: Object.freeze({
    host: process.env.DB_HOST ?? '127.0.0.1',
    porta: numero('DB_PORT', 1433),
    usuario: process.env.DB_USER ?? 'sa',
    senha: process.env.DB_PASSWORD,
    nome: process.env.DB_NAME ?? 'PETRUZ',
  }),
  timeoutConsultaMs: numero('MCP_QUERY_TIMEOUT_MS', 30000),
  fabricaPadrao: process.env.MCP_FABRICA_PADRAO || undefined,
  // Acesso pela rede (npm run start:rede)
  http: Object.freeze({
    host: process.env.MCP_HOST || '0.0.0.0',
    porta: numero('MCP_PORT', 3000),
    certificado: process.env.MCP_TLS_CERT || undefined,
    chave: process.env.MCP_TLS_KEY || undefined,
    arquivoTokens: process.env.MCP_TOKENS_ARQUIVO || path.join(RAIZ, 'tokens.json'),
    logAcessos: process.env.MCP_LOG_ACESSOS || path.join(RAIZ, 'logs', 'acessos.log'),
  }),
  perfilMaxLinhas: numero('PERFIL_MAX_LINHAS', 200000),
});

export const NOME_SERVIDOR = 'petruz-mcp-server';
export const VERSAO = '1.2.0';
