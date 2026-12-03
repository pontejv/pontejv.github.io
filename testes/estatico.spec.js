// Conferências sem navegador: as travas de segurança e as regras de publicação continuam no lugar.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ler = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('a CSP só libera o próprio site, o PeerJS e o retransmissor', () => {
  const html = ler('index.html');
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  const regras = Object.fromEntries(csp.split(';').map((r) => r.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  expect(regras['default-src']).toEqual(["'self'"]);
  expect(regras['script-src']).toEqual(["'self'"]);
  expect(regras['connect-src'].sort()).toEqual(["'self'", 'https://0.peerjs.com', 'wss://0.peerjs.com', 'wss://ponte.pontejv.workers.dev'].sort());
  expect(regras['object-src']).toEqual(["'none'"]);
  expect(regras['form-action']).toEqual(["'none'"]);
  expect(csp).not.toContain('unsafe-inline');
  expect(csp).not.toContain('unsafe-eval');
});

test('VERSAO do app.js e CACHE do sw.js andam juntos', () => {
  const versao = Number(ler('app.js').match(/const VERSAO = (\d+);/)[1]);
  const cache = Number(ler('sw.js').match(/const CACHE = 'ponte-v(\d+)';/)[1]);
  expect(cache).toBe(versao);
});

test('todo arquivo guardado pelo service worker existe', () => {
  const lista = JSON.parse(ler('sw.js').match(/const ARQUIVOS = (\[[^\]]+\]);/)[1].replace(/'/g, '"'));
  for (const f of lista) if (f !== './') expect(fs.existsSync(path.join(__dirname, '..', f)), f).toBe(true);
});

test('o retransmissor só aceita o endereço oficial e o servidor local', () => {
  const origens = JSON.parse(ler('worker/index.js').match(/const ORIGENS = (\[[^\]]+\]);/)[1].replace(/'/g, '"'));
  for (const o of origens) expect(o === 'https://pontejv.github.io' || /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(o), o).toBe(true);
});

test('nenhuma chave ou token no código', () => {
  for (const f of ['app.js', 'sw.js', 'index.html', 'worker/index.js', 'worker/wrangler.toml']) {
    expect(ler(f), f).not.toMatch(/(api[_-]?key|secret|token|password)\s*[:=]\s*['"][^'"]{8,}/i);
  }
});
