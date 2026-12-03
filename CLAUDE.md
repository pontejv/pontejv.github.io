# Ponte

Site (PWA) para mandar arquivos e links entre quaisquer aparelhos em segundos. Funciona com salas de código de 6 números (3 acham a sala, 3 só os aparelhos conhecem) e conexão direta entre os aparelhos (WebRTC/PeerJS). Nada fica salvo: fechou a sala, tudo some.

Publicado em https://pontejv.github.io (repositório `pontejv/pontejv.github.io`, GitHub Pages).

## Onde está cada coisa
- `index.html`: as telas (apresentação, início, sala) e a CSP.
- `app.js`: toda a lógica. `style.css`: o visual.
- `pake.js`: a prova de identidade (CPace em ristretto255) que toda conexão faz antes de qualquer outra mensagem.
- `README.md` e `LICENSE` (MIT).
- `sw.js`: o service worker (cache e instalação como app).
- `manifest.webmanifest` e `icone*`: instalação e logo.
- `vendor/`: bibliotecas (PeerJS e `ristretto.js`, gerado da @noble/curves com `npm run vendor`).
- `worker/`: o retransmissor na Cloudflare (Worker + Durable Object em `wss://ponte.pontejv.workers.dev`). É usado quando a rede bloqueia a conexão direta, e também guarda a "caixa" das conexões salvas. Deploy com `npx wrangler deploy` dentro de `worker/`.

## Rodar e testar
- Servidor local: configuração `ponte` em `.claude/launch.json` (http://localhost:5173).
- Testes: `npm install` e depois `npm test` (Playwright). Sobem o site em localhost:5173 e o retransmissor local com o wrangler (127.0.0.1:8787); nada fala com produção.
  - `testes/estatico.spec.js`: CSP, VERSAO = CACHE, arquivos do service worker, origens do Worker, nada de chave no código.
  - `testes/criptografia.spec.js`: ECDH + AES-GCM do `app.js` (chega igual, retransmissor só vê bytes embaralhados, pacote alterado é descartado).
  - `testes/pake.spec.js`: a prova de identidade (código certo/errado, canal diferente, ataque "no meio" no retransmissor).
  - `testes/retransmissor.spec.js`: o Worker (origem, formato da sala, "ocupado", "sem-host", repasse).
  - `testes/ataques.spec.js`: testes de invasão (retransmissor malicioso em `testes/invasor/`, PeerJS que mente, código vazado, injeção antes da prova, chamado forjado/repetido, conteúdo malicioso). O teste "LIMITE" mostra o ataque que funciona: servidor invadido + 6 números vazados + aceitar sem conferir.
  - `testes/ponta-a-ponta.spec.js`: dois navegadores (retransmissor e conexão direta com PeerJS local), aprovação, arquivo conferido byte a byte, código errado, bloqueio após 3 erros, conexões salvas (e troca de chave das antigas), volta após recarregar, e que nenhum segredo passa pelos servidores.
- CI: `.github/workflows/testes.yml` roda tudo a cada push. Só publique com os testes passando. Mudou segurança ou protocolo? Acrescente ou ajuste teste junto.

## Publicação
- Push na `main` publica o site. Só faça push quando o usuário pedir.
- **A cada publicação, aumente `VERSAO` no `app.js` e `CACHE` no `sw.js`.** Sem isso, o app instalado não atualiza e fica com a versão (e a logo) velha. Arquivo novo do app entra na lista `ARQUIVOS` do `sw.js`.

## Regras que nunca podem ser esquecidas
- **Velocidade acima de tudo:** abrir e mandar em segundos. Recuse ou questione qualquer coisa que acrescente passos, login ou cadastro.
- **App clean:** explicações ficam na tela de apresentação ("Como funciona"), não espalhadas no app. A apresentação aparece sozinha só na 1ª visita.
- **Segurança que dá para provar:** tudo pelo retransmissor vai cifrado de ponta a ponta (ECDH + AES-GCM); nunca mandar nada em claro por ele.
- **Segredos nunca passam pelos servidores** (PeerJS e retransmissor): os 3 últimos números do código, a chave da sala e a chave das conexões salvas. Toda conexão faz a prova do `pake.js` amarrada ao canal antes de qualquer outra mensagem. O teste "os segredos nunca passam pelos servidores" confere isso.
- O `worker/` não muda sem necessidade: mudança nele precisa de `npx wrangler deploy` dentro de `worker/`; o Claude pode fazer esse deploy (o usuário autorizou), sempre depois dos testes passando. A CSP do `index.html` lista os únicos endereços permitidos: serviço novo precisa entrar nela (e ser explicado na apresentação).
- Nada guardado em nuvem. O retransmissor só repassa; não armazena arquivos.
- Custo zero: só serviços gratuitos que não peçam cartão. O usuário já recusou o TURN da Cloudflare (pede cartão) e o da Metered (500 MB/mês).
- A sala não cai quando a tela apaga: reconecta sozinha e só fecha no botão (Sair → fechar a sala) ou depois de 20 minutos parada.
- Quem recebe não aceita arquivo por arquivo (o usuário recusou). Só a entrada na sala é aprovada.
- Repositório público: nada de dados pessoais, chaves ou tokens no código. O usuário autorizou o nome do autor (João Vitor Fernandes Silva), o curso (Engenharia de Software) e a faculdade (ULBRA). Escrever sempre como estudante, nunca como "projeto da ULBRA".
