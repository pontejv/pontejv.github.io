// Dois navegadores de verdade, com os servidores locais (retransmissor e PeerJS).
// Confere: sala com código de 6 números, aprovação, envio de texto e arquivo (byte a byte),
// código errado recusado, código bloqueado depois de 3 erros e conexões salvas.
const { test, expect } = require('@playwright/test');
const crypto = require('crypto');
const fs = require('fs');
const { abrirPonte, gerarSala } = require('./ajuda');

const errado = (cod) => cod.slice(0, 3) + String((Number(cod.slice(3)) + 1) % 1000).padStart(3, '0');

async function conectar(a, b, codigo) {
  await b.page.fill('#inCodigo', codigo);
  await a.page.locator('#pedidos .pedido button.pri').click({ timeout: 30_000 });
  await expect(a.page.locator('#cadeado')).toBeVisible({ timeout: 15_000 });
  await expect(b.page.locator('#cadeado')).toBeVisible({ timeout: 15_000 });
}

async function mandarArquivo(de, para, mb) {
  const conteudo = crypto.randomBytes(mb * 1024 * 1024);
  await de.page.setInputFiles('#fileIn', { name: 'teste.bin', mimeType: 'application/octet-stream', buffer: conteudo });
  await de.page.click('#btTexto');
  const link = para.page.locator('#itens a[download="teste.bin"]');
  await expect(link).toBeVisible({ timeout: 60_000 });
  const download = para.page.waitForEvent('download');
  await link.click();
  const recebido = fs.readFileSync(await (await download).path());
  expect(crypto.createHash('sha256').update(recebido).digest('hex')).toBe(crypto.createHash('sha256').update(conteudo).digest('hex'));
}

for (const direto of [false, true]) {
  test(`sala completa ${direto ? 'pela conexão direta' : 'pelo retransmissor'}: entra, aprova, texto e arquivo`, async ({ browser }) => {
    test.setTimeout(120_000);
    const a = await abrirPonte(browser, { direto });
    const b = await abrirPonte(browser, { direto });
    const codigo = await gerarSala(a);
    await conectar(a, b, codigo);
    await expect(a.page.locator('#txtCadeado')).toHaveText(direto ? /direto/ : /retransmissor/);

    await b.page.fill('#inTexto', 'oi do outro aparelho');
    await b.page.click('#btTexto');
    await expect(a.page.locator('#itens .txt')).toHaveText('oi do outro aparelho', { timeout: 15_000 });
    await mandarArquivo(a, b, 3);

    expect(a.erros).toEqual([]);
    expect(b.erros).toEqual([]);
    await a.ctx.close(); await b.ctx.close();
  });
}

test('código com os 3 últimos números errados é recusado, sem pedir aprovação', async ({ browser }) => {
  const a = await abrirPonte(browser);
  const b = await abrirPonte(browser);
  const codigo = await gerarSala(a);
  await b.page.fill('#inCodigo', errado(codigo));
  await expect(b.page.locator('#errInicio')).toHaveText('Os 3 últimos números não conferem. Confira o código e tente de novo.', { timeout: 20_000 });
  await expect(a.page.locator('#pedidos .pedido button')).toHaveCount(0); // não pediu aprovação
  await expect(a.page.locator('#avisoErro')).toHaveText('Alguém tentou entrar com o código errado (1 de 3).'); // quem gerou o código fica sabendo
  // com o código certo, entra normalmente
  await conectar(a, b, codigo);
  await a.ctx.close(); await b.ctx.close();
});

test('depois de 3 tentativas erradas o código para de valer', async ({ browser }) => {
  test.setTimeout(120_000);
  const a = await abrirPonte(browser);
  const codigo = await gerarSala(a);
  for (let i = 0; i < 3; i++) {
    const b = await abrirPonte(browser);
    await b.page.fill('#inCodigo', errado(codigo));
    await expect(b.page.locator('#errInicio')).toHaveText(/não conferem/, { timeout: 20_000 });
    await b.ctx.close();
  }
  await expect(a.page.locator('#errInicio')).toHaveText(/errou o código 3 vezes/, { timeout: 10_000 });
  await expect(a.page.locator('#vInicio')).toBeVisible();
  // nem o código certo entra mais
  const c = await abrirPonte(browser);
  await c.page.fill('#inCodigo', codigo);
  await expect(c.page.locator('#errInicio')).not.toHaveText('', { timeout: 20_000 });
  await expect(c.page.locator('#cadeado')).toBeHidden();
  await a.ctx.close(); await c.ctx.close();
});

test('errar 2 vezes com os mesmos 6 números avisa que alguém pode estar interferindo', async ({ browser }) => {
  const a = await abrirPonte(browser), b = await abrirPonte(browser);
  const codigo = await gerarSala(a);
  await b.page.fill('#inCodigo', errado(codigo));
  await expect(b.page.locator('#errInicio')).toHaveText(/não conferem/, { timeout: 20_000 });
  await b.page.fill('#inCodigo', errado(codigo));
  await expect(b.page.locator('#errInicio')).toHaveText(/mesmo com o código conferido. Alguém pode estar interferindo/, { timeout: 20_000 });
  await expect(a.page.locator('#avisoErro')).toHaveText(/\(2 de 3\)/);
  await a.ctx.close(); await b.ctx.close();
});

test('código de 4 números avisa que agora são 6', async ({ browser }) => {
  const b = await abrirPonte(browser);
  await b.page.fill('#inCodigo', '1234');
  await b.page.click('#btEntrar');
  await expect(b.page.locator('#errInicio')).toHaveText(/agora tem 6 números/);
  await b.ctx.close();
});

test('conexão salva: chama o outro aparelho e entra sem código e sem aprovação', async ({ browser }) => {
  test.setTimeout(120_000);
  const a = await abrirPonte(browser);
  const b = await abrirPonte(browser);
  await conectar(a, b, await gerarSala(a));

  await a.page.click('#btSalvar');
  await a.page.fill('#inNomePar', 'casa');
  await a.page.click('#btConfirmarSalvar');
  await expect(a.page.locator('#btSalvar')).toHaveText('✓ casa', { timeout: 10_000 });
  await expect(b.page.locator('#btSalvar')).toHaveText('✓ casa', { timeout: 10_000 });
  const parA = await a.page.evaluate(() => JSON.parse(localStorage.getItem('ponte-pares'))[0]);
  const parB = await b.page.evaluate(() => JSON.parse(localStorage.getItem('ponte-pares'))[0]);
  expect(parA.chave).toBe(parB.chave);
  expect(parA.v).toBe(2);

  // fecha a sala e abre de novo pela conexão salva
  await a.page.click('#btFechar'); await a.page.click('#btFecharSala');
  await expect(b.page.locator('#vInicio')).toBeVisible({ timeout: 15_000 });
  await a.page.click('#btSalvas'); await a.page.click('#listaSalvas .nm');
  await b.page.locator('#chamados .pedido button.pri').click({ timeout: 30_000 });
  await expect(a.page.locator('#cadeado')).toBeVisible({ timeout: 20_000 });
  await expect(b.page.locator('#cadeado')).toBeVisible({ timeout: 20_000 });
  await expect(a.page.locator('#pedidos .pedido')).toHaveCount(0); // não pediu aprovação
  await a.ctx.close(); await b.ctx.close();
});

test('conexão salva antiga (chave que já passou pelo servidor) ganha uma chave nova sozinha', async ({ browser }) => {
  test.setTimeout(120_000);
  const a = await abrirPonte(browser);
  const b = await abrirPonte(browser);
  const apA = await a.page.evaluate(() => localStorage.getItem('ponte-aparelho'));
  const apB = await b.page.evaluate(() => localStorage.getItem('ponte-aparelho'));
  // como a versão 18 guardava: sem "v", com a chave que ia no chamado
  const velha = 'chave-que-o-servidor-ja-viu';
  await a.page.evaluate(([o, k]) => localStorage.setItem('ponte-pares', JSON.stringify([{ id: 'par1', nome: 'antiga', chave: k, outro: o }])), [apB, velha]);
  await b.page.evaluate(([o, k]) => localStorage.setItem('ponte-pares', JSON.stringify([{ id: 'par1', nome: 'antiga', chave: k, outro: o }])), [apA, velha]);
  await a.page.reload(); await b.page.reload();

  await a.page.click('#btSalvas'); await a.page.click('#listaSalvas .nm');
  await b.page.locator('#chamados .pedido button.pri').click({ timeout: 30_000 });
  await expect(a.page.locator('#cadeado')).toBeVisible({ timeout: 20_000 });

  const ler = (x) => x.page.evaluate(() => JSON.parse(localStorage.getItem('ponte-pares'))[0]);
  await expect.poll(async () => (await ler(a)).v, { timeout: 10_000 }).toBe(2);
  const [pa, pb] = [await ler(a), await ler(b)];
  expect(pa.chave).toBe(pb.chave);
  expect(pa.chave).not.toBe(velha);
  expect(pa.pendente).toBeUndefined();
  await a.ctx.close(); await b.ctx.close();
});

for (const direto of [false, true]) {
  test(`a sala volta sozinha depois de recarregar a página, sem pedir aprovação de novo (${direto ? 'direta' : 'retransmissor'})`, async ({ browser }) => {
    test.setTimeout(120_000);
    const a = await abrirPonte(browser, { direto });
    const b = await abrirPonte(browser, { direto });
    await conectar(a, b, await gerarSala(a));
    await b.page.reload();
    await expect(b.page.locator('#cadeado')).toBeVisible({ timeout: 30_000 });
    await expect(a.page.locator('#pedidos .pedido')).toHaveCount(0);
    await b.page.fill('#inTexto', 'voltei');
    await b.page.click('#btTexto');
    await expect(a.page.locator('#itens .txt').last()).toHaveText('voltei', { timeout: 15_000 });
    await a.ctx.close(); await b.ctx.close();
  });
}

test('os segredos (3 últimos números, chave da sala e da conexão salva) nunca passam pelos servidores', async ({ browser }) => {
  test.setTimeout(120_000);
  const a = await abrirPonte(browser, { direto: true });
  const b = await abrirPonte(browser, { direto: true });
  const visto = [];
  for (const x of [a, b]) {
    x.page.on('websocket', (ws) => {
      visto.push(ws.url());
      ws.on('framesent', (f) => visto.push(String(f.payload)));
      ws.on('framereceived', (f) => visto.push(String(f.payload)));
    });
    x.page.on('request', (r) => visto.push(r.url()));
  }
  const codigo = await gerarSala(a);
  await conectar(a, b, codigo);
  await a.page.click('#btSalvar'); await a.page.fill('#inNomePar', 'casa'); await a.page.click('#btConfirmarSalvar');
  await expect(b.page.locator('#btSalvar')).toHaveText('✓ casa', { timeout: 10_000 });
  const chaveSala = await a.page.evaluate(() => chaveSala);
  await a.page.click('#btFechar'); await a.page.click('#btFecharSala');
  await expect(b.page.locator('#vInicio')).toBeVisible({ timeout: 15_000 });
  await a.page.click('#btSalvas'); await a.page.click('#listaSalvas .nm');
  await b.page.locator('#chamados .pedido button.pri').click({ timeout: 30_000 });
  await expect(a.page.locator('#cadeado')).toBeVisible({ timeout: 20_000 });
  const chavePar = await a.page.evaluate(() => JSON.parse(localStorage.getItem('ponte-pares'))[0].chave);

  const tudo = visto.join('\n');
  expect(tudo).toContain('peerjs');          // conferiu mesmo o tráfego com os servidores
  expect(tudo).toContain('ap-');             // e o chamado da conexão salva
  expect(tudo).not.toContain(chaveSala);
  expect(tudo).not.toContain(chavePar);
  await a.ctx.close(); await b.ctx.close();
});

test('sala deixada aberta: o início mostra "Voltar" e "Fechar a sala", e fechar encerra para os dois', async ({ browser }) => {
  const a = await abrirPonte(browser);
  const b = await abrirPonte(browser);
  const codigo = await gerarSala(a);
  await conectar(a, b, codigo);
  await a.page.click('#btFechar');
  await a.page.click('#btDeixarAberta');
  const visivel = codigo.slice(0, 3) + ' ' + codigo.slice(3);
  await expect(a.page.locator('#btVoltarSala')).toHaveText('Voltar para a sala ' + visivel);
  await expect(a.page.locator('#btFecharAberta')).toHaveText('Fechar a sala ' + visivel);
  await expect(a.page.locator('#btGerar')).toBeHidden();   // código novo só depois de fechar
  await expect(a.page.locator('#inCodigo')).toBeHidden();  // entrar em outra sala também
  await a.page.click('#btVoltarSala');                     // "Voltar" volta para a mesma sala, ainda conectada
  await expect(a.page.locator('#vSala')).toBeVisible();
  await expect(a.page.locator('#cadeado')).toBeVisible();
  await a.page.click('#btFechar');
  await a.page.click('#btDeixarAberta');
  await a.page.click('#btFecharAberta');
  await expect(a.page.locator('#btGerar')).toBeVisible();
  await expect(a.page.locator('#inCodigo')).toBeVisible();
  await expect(a.page.locator('#btFecharAberta')).toBeHidden();
  await expect(a.page.locator('#btVoltarSala')).toBeHidden();
  await expect(b.page.locator('#vSala')).toBeHidden({ timeout: 15_000 }); // fechou para o outro também
  await a.ctx.close(); await b.ctx.close();
});
