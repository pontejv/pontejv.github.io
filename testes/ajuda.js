// Prepara uma aba da Ponte para teste:
// - pula a apresentação da 1ª visita;
// - troca o retransmissor de produção pelo local (wrangler dev);
// - bloqueia o servidor do PeerJS, para forçar o caminho pelo retransmissor (o caminho cifrado pela Ponte).
async function abrirPonte(browser) {
  const ctx = await browser.newContext({ bypassCSP: true, acceptDownloads: true });
  await ctx.addInitScript(() => {
    localStorage.setItem('ponte-viu-apresentacao', '1');
    const Original = window.WebSocket;
    window.WebSocket = function (url, ...resto) {
      url = String(url).replace('wss://ponte.pontejv.workers.dev', 'ws://127.0.0.1:8787');
      if (url.includes('peerjs.com')) url = 'ws://127.0.0.1:9/bloqueado';
      return new Original(url, ...resto);
    };
    window.WebSocket.prototype = Original.prototype;
    Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  });
  await ctx.route(/peerjs\.com/, (r) => r.abort());
  const page = await ctx.newPage();
  const erros = [];
  page.on('pageerror', (e) => erros.push(e.message));
  await page.goto('/');
  return { ctx, page, erros };
}

module.exports = { abrirPonte };
