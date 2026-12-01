# Ponte

Site (PWA) para mandar arquivos e links entre celular e computador em segundos. Funciona com salas de código de 4 números e conexão direta entre os aparelhos (WebRTC/PeerJS). Nada fica salvo: fechou a sala, tudo some.

Publicado em https://pontejv.github.io (repositório `pontejv/pontejv.github.io`, GitHub Pages).

## Onde está cada coisa
- `index.html`: o app inteiro (tela e lógica).
- `sw.js`: o service worker (cache e instalação como app).
- `manifest.webmanifest` e `icone*`: instalação e logo.
- `vendor/`: bibliotecas (PeerJS).
- `worker/`: o retransmissor na Cloudflare (Worker + Durable Object em `wss://ponte.pontejv.workers.dev`). É usado quando a rede bloqueia a conexão direta, e também guarda a "caixa" das conexões salvas. Deploy com `npx wrangler deploy` dentro de `worker/`.

## Publicação
- Push na `main` publica o site. Só faça push quando o usuário pedir.
- **A cada publicação, aumente `VERSAO` no `index.html` e `CACHE` no `sw.js`.** Sem isso, o app instalado não atualiza e fica com a versão (e a logo) velha.

## Regras que nunca podem ser esquecidas
- **Velocidade acima de tudo:** abrir e mandar em segundos. Recuse ou questione qualquer coisa que acrescente passos, login ou cadastro.
- Nada guardado em nuvem. O retransmissor só repassa; não armazena arquivos.
- Custo zero: só serviços gratuitos que não peçam cartão. O usuário já recusou o TURN da Cloudflare (pede cartão) e o da Metered (500 MB/mês).
- A sala não cai quando a tela apaga: reconecta sozinha e só fecha no botão ou depois de 20 minutos parada.
- Repositório público: nada de dados pessoais, chaves ou tokens no código.
