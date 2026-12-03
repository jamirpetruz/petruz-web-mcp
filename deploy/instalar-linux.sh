#!/usr/bin/env bash
# Registra o MCP como serviço do Linux (systemd): inicia com a máquina e reinicia se cair.
# Rode na pasta do projeto, com o seu usuário (o script pede sudo): bash deploy/instalar-linux.sh
set -euo pipefail

PASTA="$(cd "$(dirname "$0")/.." && pwd)"
NODE="$(command -v node || true)"
[ "$(id -u)" -ne 0 ] || { echo "Rode com um usuário comum, sem sudo."; exit 1; }
[ -n "$NODE" ] || { echo "Node.js não encontrado. Instale a versão 22.13 ou mais nova."; exit 1; }
"$NODE" -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)' \
  || { echo "Node.js $("$NODE" -v) é antigo. Instale a versão 22.13 ou mais nova."; exit 1; }
[ -f "$PASTA/.env" ] || { echo "Falta o .env. Copie com: cp .env.example .env"; exit 1; }

cd "$PASTA"
chmod 600 .env
mkdir -p logs
npm ci --omit=dev

sudo tee /etc/systemd/system/petruz-mcp.service >/dev/null <<EOF
[Unit]
Description=Servidor MCP do PetruzWeb
After=network-online.target
Wants=network-online.target

[Service]
User=$(id -un)
WorkingDirectory=$PASTA
# O dia de produção (06:00) depende da hora local; servidores costumam usar UTC
Environment=TZ=America/Belem
ExecStart="$NODE" src/http.js
Restart=always
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=read-only
ReadWritePaths="$PASTA/logs"

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable petruz-mcp
sudo systemctl restart petruz-mcp
sleep 2
systemctl status petruz-mcp --no-pager
