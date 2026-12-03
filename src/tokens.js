// Tokens de acesso pela rede, um por pessoa. O arquivo guarda só o hash: o token aparece uma única vez, ao ser criado.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { config } from './config.js';

const hash = (token) => createHash('sha256').update(token).digest('hex');

/** Lista de { nome, hash, criado_em }. Lida a cada uso, para que revogar valha na hora. */
export function lerTokens() {
  try {
    return JSON.parse(fs.readFileSync(config.http.arquivoTokens, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

const gravar = (tokens) => fs.writeFileSync(config.http.arquivoTokens, `${JSON.stringify(tokens, null, 2)}\n`, { mode: 0o600 });

export function criarToken(nome) {
  const tokens = lerTokens();
  if (tokens.some((t) => t.nome === nome)) throw new Error(`Já existe um token para "${nome}". Revogue-o antes de criar outro.`);
  const token = randomBytes(32).toString('base64url');
  gravar([...tokens, { nome, hash: hash(token), criado_em: new Date().toISOString() }]);
  return token;
}

export function revogarToken(nome) {
  const tokens = lerTokens();
  const restantes = tokens.filter((t) => t.nome !== nome);
  if (restantes.length === tokens.length) throw new Error(`Não há token para "${nome}".`);
  gravar(restantes);
}

/** Nome da pessoa dona do token enviado em "Authorization: Bearer ...", ou undefined. */
export function identificar(authorization) {
  const token = /^Bearer (\S+)$/i.exec(authorization ?? '')?.[1];
  if (!token) return undefined;
  const h = hash(token);
  return lerTokens().find((t) => t.hash === h)?.nome;
}
