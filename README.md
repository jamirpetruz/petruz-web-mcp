# petruz-web-mcp

Servidor [MCP](https://modelcontextprotocol.io) **somente leitura** para o banco SQL Server `PETRUZ`, usado pelo PetruzWeb. Ele dá ao Claude ferramentas de produção, OEE, PAMCO, paradas, manutenção, qualidade e rendimento, que calculam como o sistema calcula, e ferramentas para explorar o banco.

## Requisitos

- Node.js 22.13 ou mais novo (o projeto usa o 24, veja `.nvmrc`)
- Acesso ao SQL Server, de preferência com um login só de leitura (`db_datareader`)

## Instalação

```powershell
npm install
copy .env.example .env   # preencha DB_PASSWORD e o resto
npm test                 # testes unitários (não usam o banco)
npm run test:integracao  # sobe o servidor e chama todas as ferramentas no banco
```

## Uso

| Comando | O que faz |
| --- | --- |
| `npm start` | Inicia o servidor em stdio (é o que o Claude executa) |
| `npm run dev` | Mesmo que start, reiniciando a cada alteração |
| `npm run inspector` | Abre o MCP Inspector para testar as ferramentas no navegador |
| `npm run analisar` | Gera `relatorio/analise-PETRUZ.md` e `.json` com a análise do banco |

### Conectar ao Claude

**Claude Code:** copie `.mcp.example.json` para `.mcp.json` e ajuste o caminho, ou rode:

```powershell
claude mcp add petruz -- node C:/caminho/para/petruz-web-mcp/src/index.js
```

**Claude Desktop:** acrescente a mesma configuração em `claude_desktop_config.json` (em `mcpServers`), use o caminho completo do `node.exe` e reinicie o app.

### Acesso pela rede, com token

O servidor fica em uma máquina da rede, e cada pessoa entra com o próprio token.

**No servidor:**

```powershell
npm run token -- criar "Maria"    # mostra o token uma única vez
npm run start:rede                # http://<servidor>:3000/mcp
```

- `npm run token -- listar` mostra quem tem acesso, e `npm run token -- revogar "Maria"` cancela na hora, sem reiniciar.
- `tokens.json` guarda só o hash dos tokens. Cada chamada fica registrada em `logs/acessos.log` (pessoa, ferramenta e parâmetros).
- Libere a porta no firewall só para a rede interna (PowerShell como administrador):
  ```powershell
  New-NetFirewallRule -DisplayName "Petruz MCP" -Direction Inbound -Protocol TCP -LocalPort 3000 -RemoteAddress LocalSubnet -Action Allow
  ```
- Para HTTPS, informe `MCP_TLS_CERT` e `MCP_TLS_KEY` (arquivos PEM) no `.env`. Sem isso, o token trafega sem criptografia.

**Em um servidor Linux** (com systemd e Node 22.13+), o instalador registra o MCP como serviço, que inicia com a máquina:

```bash
git clone https://github.com/jamirpetruz/petruz-web-mcp.git
cd petruz-web-mcp
cp .env.example .env && nano .env       # DB_HOST = IP do SQL Server, DB_USER, DB_PASSWORD
bash deploy/instalar-linux.sh
npm run token -- criar "Maria"
sudo ufw allow from 192.168.0.0/24 to any port 3000 proto tcp   # se usar o ufw; ajuste a rede
```

- Ver o que está acontecendo: `journalctl -u petruz-mcp -f`
- Atualizar: `git pull && bash deploy/instalar-linux.sh`

**Com pm2**, em vez do instalador (use um ou outro):

```bash
npm ci --omit=dev
pm2 start ecosystem.config.cjs
pm2 save && pm2 startup    # execute o comando que o startup mostrar
```

- Atualizar: `git pull && npm ci --omit=dev && pm2 restart petruz-mcp`

**Em cada computador, no Claude Code:**

```powershell
claude mcp add --transport http petruz http://<servidor>:3000/mcp --header "Authorization: Bearer <token>"
```

**Em cada computador, no Claude Desktop** (precisa do Node instalado), em `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "petruz": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://<servidor>:3000/mcp", "--allow-http", "--header", "Authorization:${AUTH}"],
      "env": { "AUTH": "Bearer <token>" }
    }
  }
}
```

## Ferramentas

| Ferramenta | Para quê |
| --- | --- |
| `petruz_cadastros` | Fábricas, setores, linhas, máquinas e motivos PAMCO (converte nomes em códigos) |
| `petruz_producao_dia` | Programado × produzido × desperdício por linha num dia de produção |
| `petruz_oee` | OEE por linha (disponibilidade × desempenho × qualidade) |
| `petruz_pamco_dia` | Minutos por estado PAMCO, paradas, paradas curtas e maior parada |
| `petruz_ranking_paradas` | Pareto de paradas por motivo, máquina, linha, grupo ou estado |
| `petruz_manutencao` | OS por status e tipo, MTTR, OS abertas, máquinas com mais OS, Fuguais |
| `petruz_qualidade` | Conformidade dos checklists e lista de não conformidades |
| `petruz_rendimento` | Rendimento dos lotes de açaí por mês, fábrica, fornecedor, região ou tipo |
| `petruz_database_summary` | Visão geral do banco |
| `petruz_list_tables` / `petruz_describe_table` | Tabelas, colunas, índices e FKs |
| `petruz_search_columns` | Procura colunas pelo nome em tabelas e views |
| `petruz_list_objects` / `petruz_get_object_definition` | Views, procedures, funções e o código delas |
| `petruz_query` | SELECT livre, com guarda de somente leitura e transação sempre desfeita |

A fábrica pode ser informada pelo código (`5`) ou por parte do nome (`"Castanhal"`). Sem ela, vale `MCP_FABRICA_PADRAO`.

## Estrutura

```
src/
  index.js              ponto de entrada (stdio)
  http.js               ponto de entrada pela rede (HTTP com token)
  tokens.js             criação, revogação e conferência dos tokens
  servidor.js           cria o McpServer e registra as ferramentas
  config.js             lê o .env e valida a configuração
  db/
    conexao.js          pool do SQL Server e run() parametrizado
    somente-leitura.js  validação e execução do SELECT livre
  dominio/              regras de negócio puras, portadas do PHP do PetruzWeb
    tempo.js            dia de produção (06:00 → 05:59) e intervalos
    oee.js              OEE, capacidade das máquinas, produção que passa do dia
    pamco.js            linha do tempo e análise PAMCO
  ferramentas/
    definir.js          formato comum { nome, config, handler }
    index.js            catálogo e registro de todas as ferramentas
    banco/              uma ferramenta por arquivo: exploração do banco
    negocio/            uma ferramenta por arquivo: indicadores do PetruzWeb
      compartilhado.js  parâmetros, resolução de fábrica/período e trechos SQL
  util/formatacao.js    respostas em markdown/JSON e limite de tamanho
deploy/instalar-linux.sh   instala como serviço no Linux (systemd)
scripts/analisar-banco.js  relatório de saúde e estrutura do banco
test/
  dominio.test.js       testes unitários (node:test)
  integracao.js         teste ponta a ponta contra o banco
```

### Adicionar uma ferramenta

1. Crie `src/ferramentas/negocio/minha-ferramenta.js` exportando `definirFerramenta('petruz_minha', { title, description, inputSchema }, handler)`.
2. Importe o arquivo em `src/ferramentas/negocio/index.js` e o inclua na lista.
3. Ponha a regra de cálculo em `src/dominio/` (com teste em `test/dominio.test.js`) e o SQL na ferramenta, sempre com parâmetros (`@nome`).
4. Acrescente o nome em `test/integracao.js`.

## Regras importantes

- **Dia de produção:** vai das 06:00 às 05:59 do dia seguinte. No diário, lançamentos antes das 06:00 ficam no cabeçalho do dia seguinte.
- **OEE:** paradas (motivos `tipo = 1`) de todas as máquinas da linha são unidas e só contam dentro do horário programado, como no painel do sistema.
- **MTTR:** usa os campos `DataInicioEnc/HoraInicioEnc → DataFimEnc/HoraFimEnc`. `DataInicio/DataFim` guardam o prazo da OS.

## Segurança

- Todas as ferramentas só leem. `petruz_query` aceita apenas `SELECT`/`WITH`, bloqueia palavras de escrita e roda numa transação desfeita.
- `petruz_query` recusa as tabelas de usuários (`Users`, `oauth_*`, grupos e permissões por usuário). O script de login abaixo também nega a leitura delas no SQL Server.
- Use um login só de leitura em vez de `sa`: a guarda é por análise de texto e não substitui a permissão do banco. O script [`scripts/criar-login-leitura.sql`](scripts/criar-login-leitura.sql) cria o login `petruz_mcp` (`db_datareader` + `DENY` de escrita):
  ```powershell
  sqlcmd -S 127.0.0.1,1433 -U sa -i scripts\criar-login-leitura.sql -v SENHA="<senha forte>"
  ```
  Depois troque no `.env`: `DB_USER=petruz_mcp` e `DB_PASSWORD=<a mesma senha>`.
- `.env` e `relatorio/` estão no `.gitignore`, porque contêm a senha e dados do banco.
