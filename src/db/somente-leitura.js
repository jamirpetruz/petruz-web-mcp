// Guarda de somente leitura para consultas livres (petruz_query).
import { getPool, sql } from './conexao.js';

const PROIBIDAS = /\b(insert|update|delete|merge|drop|alter|create|truncate|exec|execute|grant|revoke|deny|backup|restore|dbcc|shutdown|kill|reconfigure|waitfor|openrowset|openquery|opendatasource|into|use|bulk|sp_\w+|xp_\w+)\b/i;

// Contas, senhas, tokens e permissões por usuário. O bloqueio definitivo é o DENY SELECT em scripts/criar-login-leitura.sql.
const TABELAS_BLOQUEADAS = /\b(users|oauth_\w+|gruposusuario|usuariosgrupo|permissoesusuario)\b/i;

// Comentários, textos e identificadores delimitados, numa só passada: um '--' dentro de um texto não é comentário.
const TRECHOS = /--[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|\[(?:[^\]]|\]\])*\]|"(?:[^"]|"")*"/g;

export function validarSelect(texto) {
  // No texto original, para valer também com [Users] e "Users"
  const bloqueada = texto.normalize('NFKC').match(TABELAS_BLOQUEADAS);
  if (bloqueada) throw new Error(`Acesso não permitido: "${bloqueada[1]}" contém dados de usuários do sistema.`);

  const limpo = texto
    .replace(TRECHOS, (t) => (t[0] === "'" ? "''" : t[0] === '[' || t[0] === '"' ? '[x]' : ' '))
    .trim();
  if (!/^(select|with)\b/i.test(limpo)) {
    throw new Error('Apenas consultas de leitura são permitidas: a instrução deve começar com SELECT ou WITH.');
  }
  const m = limpo.match(PROIBIDAS);
  if (m) throw new Error(`Palavra-chave não permitida em consulta somente leitura: "${m[1]}". Reescreva usando apenas SELECT.`);
}

/** Executa dentro de uma transação sempre desfeita, com limite de linhas. */
export async function runReadOnly(query, maxRows) {
  validarSelect(query);
  const tx = new sql.Transaction(await getPool());
  await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
  try {
    const res = await new sql.Request(tx).query(`SET ROWCOUNT ${maxRows + 1};\n${query}\n;SET ROWCOUNT 0;`);
    const rows = res.recordsets?.[0] ?? [];
    return { rows: rows.slice(0, maxRows), truncated: rows.length > maxRows, columns: Object.keys(rows.columns ?? rows[0] ?? {}) };
  } finally {
    try { await tx.rollback(); } catch { /* transação já encerrada */ }
  }
}
