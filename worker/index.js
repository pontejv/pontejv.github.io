// Ponte — plano B: retransmissor.
// Quando a rede bloqueia a conexão direta (empresa, faculdade), os aparelhos
// se ligam por aqui (WebSocket na porta 443) e este Worker só repassa os dados.
// Nada é guardado: cada sala vive na memória de um Durable Object e some ao fechar.
//
// Quadro binário: [1 byte tamanho do id][id][resto da mensagem]
//   convidado -> aqui: id vazio            | aqui -> anfitrião: id = quem mandou
//   anfitrião -> aqui: id = destinatário   | aqui -> convidado: id vazio
import { DurableObject } from 'cloudflare:workers';

const ORIGENS = ['https://pontejv.github.io', 'http://localhost:5173', 'http://127.0.0.1:5173'];
const enc = new TextEncoder();
const dec = new TextDecoder();

export default {
  async fetch(req, env) {
    const m = new URL(req.url).pathname.match(/^\/sala\/(\d{4})$/);
    if (!m || req.headers.get('Upgrade') !== 'websocket') return new Response('Ponte', { status: 404 });
    if (!ORIGENS.includes(req.headers.get('Origin') || '')) return new Response('proibido', { status: 403 });
    return env.SALAS.get(env.SALAS.idFromName(m[1])).fetch(req);
  },
};

export class Sala extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // "ping" mantém a conexão viva sem acordar o objeto (não conta no limite grátis)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  anfitriao() { return this.ctx.getWebSockets('host')[0]; }

  recusar(motivo) {
    const [cli, srv] = Object.values(new WebSocketPair());
    srv.accept();
    srv.send(JSON.stringify({ t: motivo }));
    srv.close(4000, motivo);
    return new Response(null, { status: 101, webSocket: cli });
  }

  async fetch(req) {
    const url = new URL(req.url);
    const papel = url.searchParams.get('papel');
    const host = this.anfitriao();
    if (papel === 'host' && host) return this.recusar('ocupado');
    if (papel !== 'host' && !host) return this.recusar('sem-host');

    const [cli, srv] = Object.values(new WebSocketPair());
    if (papel === 'host') {
      this.ctx.acceptWebSocket(srv, ['host']);
    } else {
      const id = crypto.randomUUID().slice(0, 8);
      const nome = (url.searchParams.get('nome') || 'Outro aparelho').slice(0, 40);
      this.ctx.acceptWebSocket(srv, ['g', 'g:' + id]);
      srv.serializeAttachment({ id });
      srv.send(JSON.stringify({ t: 'ok' }));
      host.send(JSON.stringify({ t: 'entrou', id, nome }));
    }
    return new Response(null, { status: 101, webSocket: cli });
  }

  webSocketMessage(ws, msg) {
    const souHost = this.ctx.getTags(ws).includes('host');
    if (typeof msg === 'string') {
      // controle: o anfitrião pode tirar alguém da sala
      let m; try { m = JSON.parse(msg); } catch { return; }
      if (souHost && m.t === 'expulsar') for (const g of this.ctx.getWebSockets('g:' + m.id)) g.close(4003, 'fim');
      return;
    }
    const u = new Uint8Array(msg);
    const n = u[0];
    const corpo = u.subarray(1 + n);
    if (souHost) {
      const para = dec.decode(u.subarray(1, 1 + n));
      const out = new Uint8Array(1 + corpo.length);
      out.set(corpo, 1);
      for (const g of this.ctx.getWebSockets('g:' + para)) g.send(out);
    } else {
      const host = this.anfitriao(); if (!host) return;
      const idb = enc.encode(ws.deserializeAttachment().id);
      const out = new Uint8Array(1 + idb.length + corpo.length);
      out[0] = idb.length; out.set(idb, 1); out.set(corpo, 1 + idb.length);
      host.send(out);
    }
  }

  webSocketClose(ws) {
    const tags = this.ctx.getTags(ws);
    if (tags.includes('host')) {
      for (const g of this.ctx.getWebSockets('g')) try { g.close(4002, 'host-saiu'); } catch {}
    } else if (tags.includes('g')) {
      const host = this.anfitriao(); const a = ws.deserializeAttachment();
      if (host && a) try { host.send(JSON.stringify({ t: 'saiu', id: a.id })); } catch {}
    }
    try { ws.close(); } catch {}
  }

  webSocketError(ws) { this.webSocketClose(ws); }
}
