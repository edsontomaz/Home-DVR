# Home DVR Tapo

DVR residencial leve para Raspberry Pi 3B, preparado para 2× Tapo C320WS, 1× C200 e 1× C100. Recebe RTSP, grava H.264 sem recodificação no HD externo e envia gravações selecionadas ao Google Drive com rclone.

## Recursos do MVP

- Painel web responsivo em português.
- Configuração das quatro câmeras Tapo.
- Gravação em segmentos MP4 de 15 minutos com FFmpeg.
- Retenção automática e proteção de arquivos importantes.
- Envio manual para o Google Drive via rclone.
- Indicadores de CPU, RAM, temperatura e armazenamento.
- Modo demonstração para desenvolver sem as câmeras conectadas.
- Serviço systemd para iniciar automaticamente no Raspberry.

## Iniciar no VS Code

1. Extraia o projeto e abra a pasta `home-dvr` no VS Code.
2. Use Node.js 20 ou superior.
3. Copie `.env.example` para `.env`.
4. Execute `npm start` ou pressione `F5`.
5. Abra `http://localhost:8080`.

Não há pacotes npm para instalar. O projeto utiliza somente módulos nativos do Node.js.

## Configurar as câmeras Tapo

Em cada câmera, no aplicativo Tapo, abra **Configurações > Configurações avançadas > Conta da câmera** e crie o mesmo usuário/senha ou credenciais individuais. Esta versão usa credenciais comuns às quatro câmeras.

Reserve os IPs no roteador e ajuste `config/cameras.json`:

| Local | Modelo | IP sugerido |
|---|---|---|
| Frente | C320WS | 192.168.0.101 |
| Quintal | C320WS | 192.168.0.102 |
| Sala | C200 | 192.168.0.103 |
| Garagem | C100 | 192.168.0.104 |

Teste cada câmera no VLC:

```text
rtsp://USUARIO:SENHA@192.168.0.101:554/stream1
```

Depois edite `.env`:

```dotenv
DEMO_MODE=false
CAMERA_USER=seu_usuario
CAMERA_PASSWORD=sua_senha
RECORDINGS_DIR=/media/dvr/gravacoes
```

> O arquivo `.env` é ignorado pelo Git. Não publique as credenciais.

## Instalação no Raspberry Pi

Use Raspberry Pi OS Lite 64 bits. Conecte o Pi por cabo de rede e utilize um HD externo com fonte própria.

```bash
chmod +x scripts/install-raspberry.sh
./scripts/install-raspberry.sh
npm start
```

### Inicialização automática

Copie o projeto para `/opt/home-dvr`, ajuste o usuário `pi` no arquivo de serviço se necessário e execute:

```bash
sudo cp deploy/home-dvr.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now home-dvr
sudo systemctl status home-dvr
```

## Google Drive

Configure no Raspberry:

```bash
rclone config
```

Crie um remoto chamado `gdrive` e informe um Client ID próprio do Google. Depois teste:

```bash
rclone lsd gdrive:
```

O painel enviará os arquivos para `gdrive:HomeDVR/<camera>`.

## Estrutura

```text
home-dvr/
├── config/cameras.json
├── deploy/home-dvr.service
├── public/                 # painel web
├── scripts/install-raspberry.sh
├── src/                    # API, FFmpeg, armazenamento e sistema
├── test/
├── .env.example
└── package.json
```

## Limites desta versão

- A visualização real HLS será a próxima etapa; o painel atual mostra cartões de demonstração enquanto a gravação RTSP já está implementada.
- Detecção inteligente e PTZ da C200 ainda não estão implementados.
- A fila do rclone é simples e não persiste reinicializações.
- Recomenda-se acesso remoto por VPN; nunca exponha a porta RTSP na internet.

## Segurança

Use uma senha exclusiva na Conta da Câmera, mantenha o Raspberry atualizado, restrinja o painel à rede doméstica e use Tailscale/WireGuard para acesso externo.
