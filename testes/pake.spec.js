// Testa a prova de identidade (pake.js) e a proteção contra quem se coloca no meio.
const { test, expect } = require('@playwright/test');
const { abrirPonte } = require('./ajuda');

test.beforeEach(async ({ browser }, info) => { info.ponte = await abrirPonte(browser); });
test.afterEach(async ({}, info) => { await info.ponte.ctx.close(); });

// Roda a prova entre dois lados ligados diretamente. Devolve o resultado de cada lado.
const provar = (page, conv, anf) => page.evaluate(async ([conv, anf]) => {
  let A, B;
  const base = { codigo: '482', tempo: 3000 };
  A = Pake.autenticacao({ ...base, papel: 'convidado', vinculo: conv.vinculo || 'canal', modo: conv.modo || 'pin', segredo: conv.segredo, enviar: (m) => setTimeout(() => B.receber(m)) });
  B = Pake.autenticacao({ ...base, papel: 'anfitriao', vinculo: anf.vinculo || 'canal', segredoPara: (modo) => anf[modo] ?? null, enviar: (m) => setTimeout(() => A.receber(m)) });
  const [ra, rb] = await Promise.all([A.resultado, B.resultado]);
  return { convidado: ra, anfitriao: rb };
}, [conv, anf]);

test('mesmo código: os dois lados confirmam', async ({}, info) => {
  const r = await provar(info.ponte.page, { segredo: '153' }, { pin: '153' });
  expect(r.convidado).toEqual({ ok: true, modo: 'pin' });
  expect(r.anfitriao).toEqual({ ok: true, modo: 'pin' });
});

test('chave da sala: modo "sala"', async ({}, info) => {
  const r = await provar(info.ponte.page, { modo: 'sala', segredo: 'abc' }, { sala: 'abc', pin: '153' });
  expect(r.anfitriao).toEqual({ ok: true, modo: 'sala' });
});

test('3 últimos números errados: os dois lados recusam', async ({}, info) => {
  const r = await provar(info.ponte.page, { segredo: '16' }, { pin: '153' });
  expect(r.convidado.ok).toBe(false);
  expect(r.convidado.motivo).toBe('codigo');
  expect(r.anfitriao.ok).toBe(false);
});

test('canais diferentes (alguém no meio): recusa mesmo com o código certo', async ({}, info) => {
  const r = await provar(info.ponte.page, { segredo: '153', vinculo: 'canal-que-o-convidado-ve' }, { pin: '153', vinculo: 'canal-que-o-anfitriao-ve' });
  expect(r.convidado.ok).toBe(false);
  expect(r.anfitriao.ok).toBe(false);
});

test('anfitrião sem o modo pedido recusa ("bloqueado")', async ({}, info) => {
  const r = await provar(info.ponte.page, { segredo: '153' }, {});
  expect(r.convidado).toMatchObject({ ok: false, motivo: 'bloqueado' });
});

test('ponto inválido na mensagem é recusado', async ({}, info) => {
  const r = await info.ponte.page.evaluate(async () => {
    const B = Pake.autenticacao({ codigo: '482', vinculo: 'x', papel: 'anfitriao', segredoPara: () => '153', enviar: () => {}, tempo: 3000 });
    B.receber({ t: '_pake1', modo: 'pin', Y: btoa(String.fromCharCode(...new Uint8Array(32).fill(255))) });
    return B.resultado;
  });
  expect(r.ok).toBe(false);
});

test('o segredo nunca aparece nas mensagens', async ({}, info) => {
  const tudo = await info.ponte.page.evaluate(async () => {
    const msgs = []; let A, B;
    A = Pake.autenticacao({ codigo: '482', vinculo: 'x', papel: 'convidado', modo: 'sala', segredo: 'segredo-da-sala-xyz', enviar: (m) => { msgs.push(m); setTimeout(() => B.receber(m)); } });
    B = Pake.autenticacao({ codigo: '482', vinculo: 'x', papel: 'anfitriao', segredoPara: () => 'segredo-da-sala-xyz', enviar: (m) => { msgs.push(m); setTimeout(() => A.receber(m)); } });
    await A.resultado;
    return JSON.stringify(msgs);
  });
  expect(tudo).not.toContain('segredo-da-sala');
});

// Retransmissor malicioso: faz uma troca de chaves com cada lado e repassa tudo (ataque "no meio").
// Sem a prova, os dois lados conversariam achando que estão protegidos. Com a prova, a conexão é recusada.
test('retransmissor no meio trocando as chaves: a prova falha', async ({}, info) => {
  const { page } = info.ponte;
  const r = await page.evaluate(async () => {
    const fio = (destino) => ({ readyState: 1, bufferedAmount: 0, send(buf) {
      const b = new Uint8Array(buf.buffer ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) : buf);
      setTimeout(() => destino().chegou(desempacotar(b.buffer).m));
    } });
    const L = {};
    L.conv = new ConexaoServidor(fio(() => L.meio1), '', {});
    L.meio1 = new ConexaoServidor(fio(() => L.conv), 'x', {});
    L.meio2 = new ConexaoServidor(fio(() => L.anf), '', {});
    L.anf = new ConexaoServidor(fio(() => L.meio2), 'y', {});
    // o "meio" decifra o que chega de um lado e cifra de novo para o outro
    L.meio1.on('data', (m) => L.meio2.send(m));
    L.meio2.on('data', (m) => L.meio1.send(m));
    for (const k in L) L[k].iniciar();
    await new Promise((ok) => { const t = setInterval(() => { if (Object.values(L).every((c) => c.open)) { clearInterval(t); ok(); } }, 20); });
    let A, B;
    L.conv.on('data', (m) => A.receber(m)); L.anf.on('data', (m) => B.receber(m));
    A = Pake.autenticacao({ codigo: '482', vinculo: L.conv.vinculo(), papel: 'convidado', modo: 'pin', segredo: '153', enviar: (m) => L.conv.send(m), tempo: 4000 });
    B = Pake.autenticacao({ codigo: '482', vinculo: L.anf.vinculo(), papel: 'anfitriao', segredoPara: () => '153', enviar: (m) => L.anf.send(m), tempo: 4000 });
    const [ra, rb] = await Promise.all([A.resultado, B.resultado]);
    return { ra, rb, vinculosDiferentes: L.conv.vinculo() !== L.anf.vinculo() };
  });
  expect(r.vinculosDiferentes).toBe(true);
  expect(r.ra.ok).toBe(false);
  expect(r.rb.ok).toBe(false);
});

test('sem ninguém no meio, os dois lados do retransmissor veem o mesmo canal', async ({}, info) => {
  const r = await info.ponte.page.evaluate(async () => {
    const fio = (destino) => ({ readyState: 1, bufferedAmount: 0, send(buf) { const b = new Uint8Array(buf); setTimeout(() => destino().chegou(desempacotar(b.buffer).m)); } });
    const L = {};
    L.a = new ConexaoServidor(fio(() => L.b), 'x', {});
    L.b = new ConexaoServidor(fio(() => L.a), '', {});
    L.a.iniciar(); L.b.iniciar();
    await new Promise((ok) => { const t = setInterval(() => { if (L.a.open && L.b.open) { clearInterval(t); ok(); } }, 20); });
    return [L.a.vinculo(), L.b.vinculo()];
  });
  expect(r[0]).toBeTruthy();
  expect(r[0]).toBe(r[1]);
});
