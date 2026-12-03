# Ponte

[![Testes](https://github.com/pontejv/pontejv.github.io/actions/workflows/testes.yml/badge.svg)](https://github.com/pontejv/pontejv.github.io/actions/workflows/testes.yml)

Mande arquivos e links entre quaisquer aparelhos em segundos: do celular para o computador, de um computador para outro, de celular para celular. Sem conta, sem cadastro, nada fica salvo.

**Use em: https://pontejv.github.io**

1. Abra o Ponte nos dois aparelhos.
2. Em um deles, toque em **Gerar código**. No outro, digite os 6 números.
3. Aceite a entrada e mande o que quiser.

Feito por João Vitor Fernandes Silva, estudante de Engenharia de Software na ULBRA.

## Como funciona

```
 aparelho A ──────── conexão direta (WebRTC, DTLS) ──────── aparelho B
     │                                                           │
     └──── ou, se a rede bloquear: retransmissor (Cloudflare) ────┘
           (ECDH + AES-GCM: ele só vê bytes embaralhados)
```

- **Encontro:** quem gera o código se registra no servidor público do [PeerJS](https://peerjs.com) como `ponte-cp-v2-XXX`, com os 3 primeiros números. O servidor só troca os "endereços" (sinalização WebRTC).
- **Conexão direta:** canal WebRTC entre os aparelhos, com criptografia obrigatória (DTLS). O arquivo não passa por servidor.
- **Retransmissor (plano B):** redes de empresa e faculdade costumam bloquear a conexão direta. Aí os dados passam por um Cloudflare Worker (`worker/`), por WebSocket na porta 443. Antes, os aparelhos combinam uma chave (ECDH P-256) e cada pedaço sai cifrado com AES-GCM de 256 bits.
- **Nada salvo:** sem banco de dados. O que é enviado fica só na memória das abas abertas (arquivos acima de 16 MB vão para uma área privada do navegador, a OPFS, apagada ao fechar a sala).

### Por que nem os servidores conseguem ler

Os servidores só apresentam um aparelho ao outro. Mas quem controlasse um deles poderia tentar se colocar no meio e trocar as chaves. Para impedir isso:

- O código tem **6 números**. Os 3 primeiros acham a sala (os servidores veem). Os **3 últimos nunca saem dos aparelhos**.
- Com eles, os dois lados fazem um **PAKE** ([CPace](https://datatracker.ietf.org/doc/draft-irtf-cfrg-cpace/), do IETF, no grupo ristretto255): provam um ao outro que conhecem os mesmos números sem enviá-los (`pake.js`).
- A prova fica **amarrada ao canal criptografado de verdade**: as impressões digitais do DTLS na conexão direta, as chaves ECDH no retransmissor. Se alguém estiver no meio, cada lado vê um canal diferente, e a prova falha.
- Quem tenta adivinhar tem **1 chance em 1.000 por tentativa**, e o código para de valer depois de **3 erros**.
- Mesmo com o código certo, quem abriu a sala **aprova cada aparelho**.
- **Conexões salvas** usam uma chave que fica só nos dois aparelhos. O chamado leva só uma etiqueta (HMAC) feita com ela, e a sala confere sozinha que o outro lado é o mesmo aparelho de sempre.

O que isso não cobre: quem controlasse esta conta do GitHub poderia publicar um `app.js` diferente. Nenhum site resolve isso sozinho; o código é aberto para qualquer um conferir.

### O retransmissor (`worker/`)

Um Cloudflare Worker com um Durable Object por sala. Ele:

- só aceita conexões vindas de `pontejv.github.io`;
- só repassa bytes entre os aparelhos da sala (não decifra nada e não grava nada);
- mantém a sala na memória enquanto alguém está conectado;
- não tem limite próprio de tamanho de arquivo: o arquivo vai em pedaços de 64 KB.

## Estrutura

| Arquivo | O quê |
|---|---|
| `index.html` | As telas e a Content Security Policy (CSP) |
| `app.js` | Toda a lógica do app |
| `pake.js` | A prova de que os dois aparelhos conhecem o mesmo segredo (CPace) |
| `style.css` | O visual |
| `sw.js` | Service worker (abre instantâneo e instala como app) |
| `vendor/` | PeerJS e ristretto255 (`@noble/curves`, auditada) |
| `worker/` | O retransmissor na Cloudflare |
| `testes/` | Testes automáticos |

O site não tem build: os arquivos são servidos como estão pelo GitHub Pages. O `package.json` serve só para os testes e para gerar `vendor/ristretto.js` (`npm run vendor`).

## Rodar e testar

```bash
npm install
npm test
```

Os testes (Playwright) sobem o site, o retransmissor (local, com o `wrangler`) e um servidor PeerJS local. Nada fala com os servidores de produção. Eles conferem a CSP, a criptografia, a prova de identidade (inclusive um ataque "no meio"), o retransmissor e salas completas com dois navegadores trocando arquivos byte a byte. Rodam sozinhos a cada push no [GitHub Actions](https://github.com/pontejv/pontejv.github.io/actions).

Para ver o site localmente: `node testes/servidor.js` e abra http://localhost:5173.

## Publicar

- **Site:** push na `main` publica no GitHub Pages. A cada publicação, aumente `VERSAO` no `app.js` e `CACHE` no `sw.js` (os testes conferem).
- **Retransmissor:** `npx wrangler deploy` dentro de `worker/`.

## Licença

[MIT](LICENSE). Bibliotecas em `vendor/`: PeerJS (MIT) e @noble/curves (MIT).
