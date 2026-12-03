// Gerencia os tokens de acesso pela rede.
// Uso: npm run token -- criar "Maria" | listar | revogar "Maria"
import { criarToken, lerTokens, revogarToken } from '../src/tokens.js';

const [acao, nome] = process.argv.slice(2);
try {
  if (acao === 'criar' && nome) {
    console.log(`Token de ${nome} (copie agora, ele não será mostrado de novo):\n\n${criarToken(nome)}\n`);
  } else if (acao === 'revogar' && nome) {
    revogarToken(nome);
    console.log(`Token de ${nome} revogado.`);
  } else if (acao === 'listar') {
    const tokens = lerTokens();
    console.log(tokens.length ? tokens.map((t) => `${t.nome} (criado em ${t.criado_em.slice(0, 10)})`).join('\n') : 'Nenhum token criado.');
  } else {
    throw new Error('Uso: npm run token -- criar "Nome" | listar | revogar "Nome"');
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
