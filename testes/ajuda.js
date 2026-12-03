// Prepara uma aba da Ponte para teste:
// - pula a apresentação da 1ª visita;
// - troca o retransmissor de produção pelo local (wrangler dev);
// - caminho direto: usa o servidor PeerJS local (direto: true) ou bloqueia o PeerJS, forçando o retransmissor.
// retransmissor/peerPorta: para os testes de invasão (servidores do invasor em 8788 e 9001)
async function abrirPonte(browser, { direto = false, storage, retransmissor = 'ws://127.0.0.1:8787', peerPorta = 9000 } = {}) {
  const ctx = await browser.newContext({ bypassCSP: true, acceptDownloads: true, storageState: storage });
  await ctx.addInitScript(([direto, retransmissor, peerPorta]) => {
    localStorage.setItem('ponte-viu-apresentacao', '1');
    const Original = window.WebSocket;
    window.WebSocket = function (url, ...resto) {
      url = String(url).replace('wss://ponte.pontejv.workers.dev', retransmissor);
      if (url.includes('0.peerjs.com')) url = direto ? url.replace(/wss:\/\/0\.peerjs\.com(:443)?/, 'ws://127.0.0.1:' + peerPorta) : 'ws://127.0.0.1:9/bloqueado';
      return new Original(url, ...resto);
    };
    window.WebSocket.prototype = Original.prototype;
    Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  }, [direto, retransmissor, peerPorta]);
  await ctx.route(/peerjs\.com/, async (r) => {
    if (!direto) return r.abort();
    const u = new URL(r.request().url());
    const resp = await r.fetch({ url: 'http://127.0.0.1:' + peerPorta + u.pathname + u.search });
    await r.fulfill({ response: resp, headers: { ...resp.headers(), 'access-control-allow-origin': '*' } });
  });
  const page = await ctx.newPage();
  const erros = [];
  page.on('pageerror', (e) => erros.push(e.message));
  await page.goto('/');
  return { ctx, page, erros };
}

// Gera a sala em "a" e devolve o código de 6 números (sem espaço)
async function gerarSala(a) {
  const { expect } = require('@playwright/test');
  await a.page.click('#btGerar');
  await expect(a.page.locator('#txtCodigo')).toHaveText(/^\d{3} \d{3}$/);
  await expect(a.page.locator('#txtStatus')).toHaveText(/Esperando/, { timeout: 20_000 });
  return (await a.page.locator('#txtCodigo').textContent()).replace(/\D/g, '');
}

module.exports = { abrirPonte, gerarSala };
