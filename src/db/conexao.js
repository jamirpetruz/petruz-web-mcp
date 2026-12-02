// Pool de conexões com o SQL Server (uma só, criada sob demanda).
import sql from 'mssql';
import { config, NOME_SERVIDOR } from '../config.js';

export { sql };
export const DB = config.banco.nome;
export const QUERY_TIMEOUT_MS = config.timeoutConsultaMs;

let poolPromise;
export function getPool() {
  poolPromise ??= new sql.ConnectionPool({
    server: config.banco.host,
    port: config.banco.porta,
    user: config.banco.usuario,
    password: config.banco.senha,
    database: DB,
    options: { encrypt: false, trustServerCertificate: true, appName: NOME_SERVIDOR },
    connectionTimeout: 15000,
    requestTimeout: QUERY_TIMEOUT_MS,
    pool: { max: 5 },
  }).connect().catch((e) => {
    poolPromise = undefined;
    throw new Error(`Não foi possível conectar ao SQL Server (${e.code ?? e.message}). Verifique se o serviço está no ar e as credenciais no .env.`);
  });
  return poolPromise;
}

/** Executa SQL parametrizado (@nome) e devolve o primeiro resultado. */
export async function run(query, params = {}) {
  const req = (await getPool()).request();
  for (const [k, v] of Object.entries(params)) req.input(k, v);
  return (await req.query(query)).recordset;
}

/** Fecha a pool (usado ao encerrar o processo). */
export async function fecharPool() {
  if (!poolPromise) return;
  const p = poolPromise;
  poolPromise = undefined;
  try { await (await p).close(); } catch { /* já fechada */ }
}
