// Dois navegadores de verdade: um cria a sala, o outro entra, e um arquivo vai de um para o outro
// pelo retransmissor (local), cifrado. Confere byte a byte que chegou igual.
const { test, expect } = require('@playwright/test');
const crypto = require('crypto');
const { abrirPonte } = require('./ajuda');

test('cria sala, aceita a entrada e manda texto e arquivo', async ({ browser }) => {
  test.setTimeout(90_000);
  const a = await abrirPonte(browser);
  const b = await abrirPonte(browser);

  await a.page.click('#btGerar');
  await expect(a.page.locator('#txtCodigo')).toHaveText(/^\d{4}$/);
  await expect(a.page.locator('#txtStatus')).toHaveText(/Esperando/, { timeout: 20_000 });
  const codigo = await a.page.locator('#txtCodigo').textContent();

  await b.page.fill('#inCodigo', codigo);
  // o anfitrião aprova a entrada
  await a.page.locator('#pedidos .pedido button.pri').click({ timeout: 30_000 });
  await expect(a.page.locator('#cadeado')).toBeVisible({ timeout: 15_000 });
  await expect(b.page.locator('#caixaEspera')).toBeHidden();

  // texto
  await b.page.fill('#inTexto', 'oi do outro aparelho');
  await b.page.click('#btTexto');
  await expect(a.page.locator('#itens .txt')).toHaveText('oi do outro aparelho', { timeout: 15_000 });

  // arquivo de 3 MB com conteúdo aleatório
  const conteudo = crypto.randomBytes(3 * 1024 * 1024);
  await a.page.setInputFiles('#fileIn', { name: 'teste.bin', mimeType: 'application/octet-stream', buffer: conteudo });
  await a.page.click('#btTexto');
  await expect(b.page.locator('#itens a[download="teste.bin"]')).toBeVisible({ timeout: 45_000 });

  const download = b.page.waitForEvent('download');
  await b.page.locator('#itens a[download="teste.bin"]').click();
  const recebido = require('fs').readFileSync(await (await download).path());
  expect(crypto.createHash('sha256').update(recebido).digest('hex')).toBe(crypto.createHash('sha256').update(conteudo).digest('hex'));

  expect(a.erros).toEqual([]);
  expect(b.erros).toEqual([]);
  await a.ctx.close(); await b.ctx.close();
});
