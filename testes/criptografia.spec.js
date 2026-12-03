// Testa a criptografia de verdade do app.js (no navegador, com o código publicado):
// dois lados combinam uma chave (ECDH P-256) e tudo que passa pelo retransmissor vai cifrado (AES-GCM).
const { test, expect } = require('@playwright/test');
const { abrirPonte } = require('./ajuda');

test.beforeEach(async ({ browser }, info) => { info.ponte = await abrirPonte(browser); });
test.afterEach(async ({}, info) => { await info.ponte.ctx.close(); });

test('empacotar e desempacotar devolvem a mesma mensagem, com bytes', async ({}, info) => {
  const r = await info.ponte.page.evaluate(() => {
    const bytes = new Uint8Array(1000).map((_, i) => i % 256);
    const pac = empacotar('abc123', { t: 'chunk', id: 'x', data: bytes.buffer });
    const { de, m } = desempacotar(pac.buffer);
    return { de, t: m.t, iguais: new Uint8Array(m.data).every((b, i) => b === bytes[i]) && m.data.byteLength === 1000 };
  });
  expect(r).toEqual({ de: 'abc123', t: 'chunk', iguais: true });
});

// Liga dois ConexaoServidor por um "retransmissor" falso que anota tudo o que passa por ele
async function ligarDoisLados(page) {
  await page.evaluate(() => {
    window.__visto = [];
    const fio = (destino) => ({ readyState: 1, bufferedAmount: 0, send(buf) {
      const b = new Uint8Array(buf.buffer ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) : buf);
      window.__visto.push(b);
      if (window.__adulterar && b.length > 200) b[b.length - 5] ^= 1;
      setTimeout(() => destino().chegou(desempacotar(b.buffer).m), 0);
    } });
    window.__a = new ConexaoServidor(fio(() => window.__b), 'conv1', {});
    window.__b = new ConexaoServidor(fio(() => window.__a), '', {});
    window.__recebidas = [];
    window.__b.on('data', (m) => window.__recebidas.push(m));
    window.__a.iniciar(); window.__b.iniciar();
  });
  await page.waitForFunction(() => window.__a.open && window.__b.open);
}

test('os dois lados combinam a chave e a mensagem chega igual', async ({}, info) => {
  const { page } = info.ponte;
  await ligarDoisLados(page);
  await page.evaluate(() => window.__a.send({ t: 'text', text: 'segredo-da-ponte-123' }));
  await page.waitForFunction(() => window.__recebidas.length === 1);
  expect(await page.evaluate(() => window.__recebidas[0].text)).toBe('segredo-da-ponte-123');
});

test('o retransmissor só vê bytes embaralhados', async ({}, info) => {
  const { page } = info.ponte;
  await ligarDoisLados(page);
  await page.evaluate(() => {
    window.__a.send({ t: 'text', text: 'segredo-da-ponte-123' });
    window.__a.send({ t: 'chunk', id: 'f', data: new TextEncoder().encode('conteudo-do-arquivo-secreto'.repeat(20)).buffer });
  });
  await page.waitForFunction(() => window.__recebidas.length === 2);
  const vazou = await page.evaluate(() => {
    const tudo = window.__visto.map((b) => new TextDecoder('latin1').decode(b)).join('|');
    return ['segredo-da-ponte', 'conteudo-do-arquivo', '"text"', '"chunk"'].filter((s) => tudo.includes(s));
  });
  expect(vazou).toEqual([]);
});

test('pacote alterado no caminho é descartado', async ({}, info) => {
  const { page } = info.ponte;
  await ligarDoisLados(page);
  await page.evaluate(() => { window.__adulterar = true; window.__a.send({ t: 'text', text: 'x'.repeat(300) }); });
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__recebidas.length)).toBe(0);
});

test('cada pacote usa um IV novo (mesma mensagem, bytes diferentes)', async ({}, info) => {
  const { page } = info.ponte;
  await ligarDoisLados(page);
  await page.evaluate(() => { window.__visto.length = 0; window.__a.send({ t: 'text', text: 'igual' }); window.__a.send({ t: 'text', text: 'igual' }); });
  await page.waitForFunction(() => window.__recebidas.length === 2);
  const [p1, p2] = await page.evaluate(() => window.__visto.map((b) => Array.from(b).join(',')));
  expect(p1).not.toBe(p2);
});
