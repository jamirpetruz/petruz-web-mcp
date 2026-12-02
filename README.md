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
- Use um login com `db_datareader` em vez de `sa`: a guarda é por análise de texto e não substitui a permissão do banco.
- `.env` e `relatorio/` estão no `.gitignore`, porque contêm a senha e dados do banco.
