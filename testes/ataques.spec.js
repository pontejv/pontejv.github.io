// ================================================================
//  Testes de invasão: o mesmo código publicado, atacado nos piores casos.
//  Tudo local: nada aqui toca nos servidores de produção.
//    - "Cloudflare invadida": retransmissor malicioso (testes/invasor/retransmissor-malicioso.js, porta 8788)
//    - "PeerJS invadido": servidor de sinalização que entrega o convidado ao invasor (porta 9001)
//    - invasor de fora: conhece o código, injeta mensagens, forja chamados, manda conteúdo malicioso
//  Cada teste anota o que o invasor conseguiu ver (aparece no relatório do Playwright).
// ================================================================
const { test, expect } = require('@playwright/test');
const WebSocket = require('ws');
const { abrirPonte, gerarSala } = require('./ajuda');

const MAU = 'http://127.0.0.1:8788';
const MAU_WS = 'ws://127.0.0.1:8788';
// só o que o invasor viu nas salas deste teste (os testes rodam em paralelo)
const logDoInvasor = async (...salas) => (await (await fetch(MAU + '/log')).json()).filter((l) => salas.includes(l.sala));
const anotar = (tipo, texto) => test.info().annotations.push({ type: tipo, description: texto });

async function salvarConexao(a, b, nome = 'casa') {
  await a.page.click('#btSalvar'); await a.page.fill('#inNomePar', nome); await a.page.click('#btConfirmarSalvar');
  await expect(b.page.locator('#btSalvar')).toHaveText('✓ ' + nome, { timeout: 10_000 });
}
async function conectar(a, b, codigo) {
  await b.page.fill('#inCodigo', codigo);
  await a.page.locator('#pedidos .pedido button.pri').click({ timeout: 30_000 });
  await expect(b.page.locator('#cadeado')).toBeVisible({ timeout: 15_000 });
}
async function fecharSala(x) { await x.page.click('#btFechar'); await x.page.click('#btFecharSala'); }

// ---------------------------------------------------------------
// 1. Cloudflare invadida: o retransmissor faz uma troca de chaves com cada lado e tenta ler tudo
// ---------------------------------------------------------------
test('Cloudflare invadida, 1ª conexão: o retransmissor no meio não lê nada e a sala não abre', async ({ browser }) => {
  const a = await abrirPonte(browser, { retransmissor: MAU_WS });
  const b = await abrirPonte(browser, { retransmissor: MAU_WS });
  const codigo = await gerarSala(a);
  await b.page.fill('#inCodigo', codigo);
  await expect(b.page.locator('#errInicio')).toHaveText(/não conferem/, { timeout: 20_000 });
  await expect(a.page.locator('#pedidos .pedido button')).toHaveCount(0);
  // os dois lados percebem: quem gerou vê "código errado", quem digitou tenta de novo e é avisado
  await expect(a.page.locator('#avisoErro')).toHaveText(/código errado \(1 de 3\)/);
  await b.page.fill('#inCodigo', codigo);
  await expect(b.page.locator('#errInicio')).toHaveText(/Alguém pode estar interferindo/, { timeout: 20_000 });

  const log = await logDoInvasor(codigo.slice(0, 4));
  const tipos = [...new Set(log.map((l) => l.t))];
  anotar('invasor viu', 'mensagens decifradas: ' + tipos.join(', '));
  expect(log.length).toBeGreaterThan(0);                              // ele decifrou a camada do retransmissor...
  expect(tipos.every((t) => String(t).startsWith('_pake'))).toBe(true); // ...mas só viu a prova, nada mais
  await a.ctx.close(); await b.ctx.close();
});

test('Cloudflare invadida, conexão salva: o invasor vê o chamado mas não entra nem lê', async ({ browser }) => {
  test.setTimeout(120_000);
  // os dois aparelhos se conheceram antes, com servidores honestos
  const a0 = await abrirPonte(browser), b0 = await abrirPonte(browser);
  await conectar(a0, b0, await gerarSala(a0));
  await salvarConexao(a0, b0);
  await fecharSala(a0);
  await expect(b0.page.locator('#vInicio')).toBeVisible({ timeout: 15_000 });
  const chavePar = await a0.page.evaluate(() => JSON.parse(localStorage.getItem('ponte-pares'))[0].chave);
  const [sa, sb] = [await a0.ctx.storageState(), await b0.ctx.storageState()];
  await a0.ctx.close(); await b0.ctx.close();

  // agora o retransmissor é do invasor
  const a = await abrirPonte(browser, { retransmissor: MAU_WS, storage: sa });
  const b = await abrirPonte(browser, { retransmissor: MAU_WS, storage: sb });
  await a.page.click('#btSalvas'); await a.page.click('#listaSalvas .nm');
  await b.page.locator('#chamados .pedido button.pri').click({ timeout: 30_000 });
  await expect(b.page.locator('#errInicio')).toHaveText(/Não consegui confirmar que é o mesmo aparelho/, { timeout: 20_000 });
  await expect(a.page.locator('#cadeado')).toBeHidden();

  const [cod4, apB] = [await a.page.evaluate(() => codigo), await b.page.evaluate(() => localStorage.getItem('ponte-aparelho'))];
  const log = await logDoInvasor(cod4, 'ap-' + apB);
  const chamado = log.find((l) => l.t === 'chamado');
  anotar('invasor viu', 'chamado: ' + (chamado && chamado.msg));
  anotar('invasor viu', 'mensagens decifradas na sala: ' + [...new Set(log.filter((l) => l.t !== 'chamado').map((l) => l.t))].join(', '));
  expect(JSON.stringify(log)).not.toContain(chavePar);
  expect(log.filter((l) => l.t !== 'chamado').every((l) => String(l.t).startsWith('_pake'))).toBe(true);
  await a.ctx.close(); await b.ctx.close();
});

// ---------------------------------------------------------------
// 2. PeerJS invadido: o servidor de sinalização entrega o convidado ao invasor,
//    que se conecta ao anfitrião de verdade e repassa tudo (ataque "no meio" na conexão direta)
// ---------------------------------------------------------------
async function invasorNaSinalizacao(browser, cod4, { pin } = {}) {
  const inv = await abrirPonte(browser, { direto: true }); // o invasor fala com o PeerJS de verdade (9000)
  await inv.page.evaluate(async ([cod4, pin]) => {
    window.__visto = [];
    const real = new Peer();
    await new Promise((ok) => real.on('open', ok));
    // "PeerJS que mente": no servidor 9001, quem atende pelo nome da sala é o invasor
    const falso = new Peer(PREFIXO + cod4, { host: '127.0.0.1', port: 9001, path: '/', secure: false });
    await new Promise((ok) => falso.on('open', ok));
    falso.on('connection', (cg) => {
      const filaG = [], filaH = [];
      let ch = null, pg = null, ph = null;
      const deG = (m) => { if (pin && String(m.t).startsWith('_pake')) return pg ? pg.receber(m) : filaG.push(m); window.__visto.push({ de: 'convidado', m }); ch && ch.open ? ch.send(m) : filaG.push(m); };
      const deH = (m) => { if (pin && String(m.t).startsWith('_pake')) return ph ? ph.receber(m) : filaH.push(m); window.__visto.push({ de: 'anfitriao', m }); cg.send(m); };
      cg.on('data', deG);
      cg.on('open', () => {
        ch = real.connect(PREFIXO + cod4, { reliable: true, metadata: cg.metadata });
        ch.on('data', deH);
        ch.on('open', () => {
          if (pin) {
            // o invasor sabe os 2 últimos números: faz uma prova separada com cada lado, cada uma no seu canal
            pg = Pake.autenticacao({ papel: 'anfitriao', codigo: cod4, vinculo: vinculoDe(cg), enviar: (m) => cg.send(m), segredoPara: () => pin });
            ph = Pake.autenticacao({ papel: 'convidado', codigo: cod4, vinculo: vinculoDe(ch), enviar: (m) => ch.send(m), modo: 'pin', segredo: pin });
            for (const m of filaG.splice(0)) pg.receber(m);
            for (const m of filaH.splice(0)) ph.receber(m);
          } else for (const m of filaG.splice(0)) ch.send(m);
        });
      });
    });
  }, [cod4, pin || '']);
  return inv;
}
const vistoPeloInvasor = (inv) => inv.page.evaluate(() => window.__visto.map((x) => ({ de: x.de, t: x.m.t, texto: JSON.stringify(x.m).slice(0, 300) })));

test('PeerJS invadido, 1ª conexão: o invasor no meio da conexão direta não lê nada', async ({ browser }) => {
  const a = await abrirPonte(browser, { direto: true });
  const codigo = await gerarSala(a);
  const inv = await invasorNaSinalizacao(browser, codigo.slice(0, 4));
  const b = await abrirPonte(browser, { direto: true, peerPorta: 9001 }); // o convidado caiu no servidor que mente
  await b.page.fill('#inCodigo', codigo);
  await expect(b.page.locator('#errInicio')).toHaveText(/não conferem/, { timeout: 20_000 });
  await expect(a.page.locator('#pedidos .pedido button')).toHaveCount(0);
  await expect(a.page.locator('#avisoErro')).toHaveText(/código errado \(1 de 3\)/);

  const visto = await vistoPeloInvasor(inv);
  anotar('invasor viu', visto.map((v) => v.de + ':' + v.t).join(', '));
  expect(visto.length).toBeGreaterThan(0);
  expect(visto.every((v) => String(v.t).startsWith('_pake'))).toBe(true);
  await a.ctx.close(); await b.ctx.close(); await inv.ctx.close();
});

test('LIMITE: PeerJS invadido + invasor que viu os 6 números + anfitrião que aceita sem conferir → o invasor lê tudo', async ({ browser }) => {
  const a = await abrirPonte(browser, { direto: true });
  const codigo = await gerarSala(a);
  const inv = await invasorNaSinalizacao(browser, codigo.slice(0, 4), { pin: codigo.slice(4) });
  const b = await abrirPonte(browser, { direto: true, peerPorta: 9001 });
  await b.page.fill('#inCodigo', codigo);
  // o anfitrião vê um pedido normal ("Computador quer entrar") e aceita
  await a.page.locator('#pedidos .pedido button.pri').click({ timeout: 30_000 });
  await expect(b.page.locator('#cadeado')).toBeVisible({ timeout: 15_000 });
  await a.page.fill('#inTexto', 'senha do banco 1234');
  await a.page.click('#btTexto');
  await expect(b.page.locator('#itens .txt')).toHaveText('senha do banco 1234', { timeout: 15_000 });

  const visto = await vistoPeloInvasor(inv);
  anotar('invasor viu', visto.map((v) => v.de + ':' + v.t).join(', '));
  expect(JSON.stringify(visto)).toContain('senha do banco 1234'); // o ataque funciona: este é o limite do sistema
  await a.ctx.close(); await b.ctx.close(); await inv.ctx.close();
});

// ---------------------------------------------------------------
// 3. Invasor de fora (sem controlar servidor nenhum)
// ---------------------------------------------------------------
test('quem viu o código entra junto: o anfitrião vê dois pedidos iguais (fraqueza)', async ({ browser }) => {
  const a = await abrirPonte(browser), b = await abrirPonte(browser), inv = await abrirPonte(browser);
  const codigo = await gerarSala(a);
  await b.page.fill('#inCodigo', codigo);
  await inv.page.fill('#inCodigo', codigo);
  await expect(a.page.locator('#pedidos .pedido')).toHaveCount(2, { timeout: 20_000 });
  const textos = await a.page.locator('#pedidos .pedido .nm').allTextContents();
  anotar('anfitrião vê', textos.join(' | '));
  expect(textos[0]).toBe(textos[1]); // impossível saber qual é o aparelho certo
  await a.ctx.close(); await b.ctx.close(); await inv.ctx.close();
});

test('invasor que só sabe os 4 primeiros números: mensagens antes da prova são ignoradas', async ({ browser }) => {
  const a = await abrirPonte(browser), inv = await abrirPonte(browser);
  const codigo = await gerarSala(a);
  await inv.page.evaluate(async (cod4) => {
    const ws = new WebSocket('wss://ponte.pontejv.workers.dev/sala/' + cod4 + '?papel=guest&nome=Celular');
    ws.binaryType = 'arraybuffer';
    const c = new ConexaoServidor(ws, '', {});
    ws.onmessage = (e) => { if (typeof e.data === 'string') { if (JSON.parse(e.data).t === 'ok') c.iniciar(); return; } c.chegou(desempacotar(e.data).m); };
    await new Promise((ok) => { const t = setInterval(() => { if (c.open) { clearInterval(t); ok(); } }, 20); });
    const item = { id: 'x', kind: 'text', text: 'INJETADO', from: 'Celular', time: Date.now() };
    for (const m of [{ t: 'aceito', chave: 'x' }, { t: 'hello', nome: 'Invasor' }, { t: 'text', item }, { t: 'file-start', item: { ...item, kind: 'file', name: 'virus.exe', size: 3 } },
      { t: 'par', par: { id: 'p', nome: 'invasor', chave: 'k' }, de: 'ap' }, { t: 'bye' }, { t: 'fechou' }]) c.send(m);
  }, codigo.slice(0, 4));
  await a.page.waitForTimeout(1500);
  await expect(a.page.locator('#vSala')).toBeVisible();            // "bye"/"fechou" não fecharam a sala
  await expect(a.page.locator('#itens li')).toHaveCount(0);        // nada injetado apareceu
  expect(await a.page.evaluate(() => localStorage.getItem('ponte-pares'))).toBeNull(); // nenhuma conexão salva forjada
  await a.ctx.close(); await inv.ctx.close();
});

test('chamado de conexão salva forjado é ignorado; repetido (replay) aparece, mas não conecta', async ({ browser }) => {
  test.setTimeout(120_000);
  const a = await abrirPonte(browser), b = await abrirPonte(browser);
  await conectar(a, b, await gerarSala(a));
  await salvarConexao(a, b);
  await fecharSala(a);
  await expect(b.page.locator('#vInicio')).toBeVisible({ timeout: 15_000 });
  const [par, apB] = await b.page.evaluate(() => [JSON.parse(localStorage.getItem('ponte-pares'))[0], localStorage.getItem('ponte-aparelho')]);

  // o invasor captura um chamado de verdade (o retransmissor vê a URL)
  let capturado = null;
  a.page.on('websocket', (ws) => { if (ws.url().includes('/sala/ap-')) capturado = capturado || new URL(ws.url()).searchParams.get('extra'); });
  await a.page.click('#btSalvas'); await a.page.click('#listaSalvas .nm');
  await expect(b.page.locator('#chamados .pedido')).toHaveCount(1, { timeout: 20_000 });
  await fecharSala(a);
  await expect(b.page.locator('#chamados .pedido')).toHaveCount(0, { timeout: 15_000 });
  expect(capturado).toBeTruthy();
  expect(capturado).not.toContain(par.chave);

  const chamar = (extra) => new Promise((ok) => {
    const ws = new WebSocket('ws://127.0.0.1:8787/sala/ap-' + apB + '?' + new URLSearchParams({ papel: 'guest', nome: 'Invasor', extra }), { headers: { Origin: 'http://localhost:5173' } });
    ws.on('open', () => setTimeout(() => { ws.close(); ok(); }, 500)); ws.on('error', ok);
  });
  // forjado: sabe o id da conexão e do aparelho, mas não tem a chave
  await chamar(JSON.stringify({ par: par.id, codigo: '1234', quando: Date.now(), de: 'x', nome: 'Invasor', tag: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' }));
  await chamar(JSON.stringify({ par: par.id, codigo: '1234', quando: Date.now(), de: 'x', nome: 'Invasor', chave: 'chute' }));
  await b.page.waitForTimeout(1000);
  await expect(b.page.locator('#chamados .pedido')).toHaveCount(0);

  // repetido: o aviso aparece de novo (fraqueza leve), mas entrar não conecta em nada
  await chamar(capturado);
  await expect(b.page.locator('#chamados .pedido')).toHaveCount(1, { timeout: 5_000 });
  anotar('fraqueza', 'chamado repetido em até 10 min mostra o aviso "está chamando" de novo');
  await b.page.locator('#chamados .pedido button.pri').click();
  await expect(b.page.locator('#errInicio')).not.toHaveText('', { timeout: 20_000 });
  await expect(b.page.locator('#cadeado')).toBeHidden();
  await a.ctx.close(); await b.ctx.close();
});

test('participante aceito mandando conteúdo malicioso: nada executa no outro aparelho', async ({ browser }) => {
  const a = await abrirPonte(browser), inv = await abrirPonte(browser);
  await conectar(a, inv, await gerarSala(a));
  await inv.page.evaluate(() => enviarPara({ t: 'hello', nome: '<img src=x onerror="window.__xss=1">' }));
  await inv.page.fill('#inTexto', '<img src=x onerror="window.__xss=2"> javascript:window.__xss=3 https://ok.example/"><script>window.__xss=4</script>');
  await inv.page.click('#btTexto');
  await inv.page.setInputFiles('#fileIn', { name: '"><img src=x onerror=window.__xss=5>.png', mimeType: 'text/html', buffer: Buffer.from('<script>window.parent.__xss=6</script>') });
  await inv.page.click('#btTexto');
  await expect(a.page.locator('#itens li')).toHaveCount(2, { timeout: 15_000 });
  await a.page.waitForTimeout(1000);
  expect(await a.page.evaluate(() => window.__xss)).toBeUndefined();
  expect(await a.page.locator('#itens a[href^="javascript:"]').count()).toBe(0);
  expect(await a.page.locator('#itens script, #itens img[onerror]').count()).toBe(0);
  await a.ctx.close(); await inv.ctx.close();
});
