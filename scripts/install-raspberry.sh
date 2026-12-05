#!/usr/bin/env bash
set -euo pipefail
if [[ ${EUID} -eq 0 ]]; then echo "Execute como usuário normal; o script solicitará sudo quando necessário."; exit 1; fi
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
sudo apt update
sudo apt install -y ffmpeg rclone nodejs npm
sudo mkdir -p /media/dvr/gravacoes
sudo chown -R "$USER":"$USER" /media/dvr
[[ -f "$PROJECT_DIR/.env" ]] || cp "$PROJECT_DIR/.env.example" "$PROJECT_DIR/.env"
echo "Dependências instaladas. Edite $PROJECT_DIR/.env e config/cameras.json."
