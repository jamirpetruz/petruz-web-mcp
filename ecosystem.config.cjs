// Inicia o MCP pela rede com o pm2: pm2 start ecosystem.config.cjs
module.exports = {
  apps: [{
    name: 'petruz-mcp',
    script: 'src/http.js',
    cwd: __dirname,
    restart_delay: 5000,
    // O dia de produção (06:00) depende da hora local; servidores costumam usar UTC
    env: { TZ: 'America/Belem' },
  }],
};
