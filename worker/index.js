// Ponte — plano B: retransmissor.
// Quando a rede bloqueia a conexão direta (empresa, faculdade), os aparelhos
// se ligam por aqui (WebSocket na porta 443) e este Worker só repassa os dados.
// Nada é guardado: cada sala vive na memória de um Durable Object e some ao fechar.
//
// Quadro binário: [1 byte tamanho do id][id][resto da mensagem]
//   convidado -> aqui: id vazio            | aqui -> anfitrião: id = quem mandou
//   anfitrião -> aqui: id = destinatário   | aqui -> convidado: id vazio
import { DurableObject } from 'cloudflare:workers';

const ORIGENS = ['https://pontejv.github.io', 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:5174', 'http://127.0.0.1:5174'];
const enc = new TextEncoder();
const dec = new TextDecoder();

export default {
  async fetch(req, env) {
    // /sala/123 = sala por código (1234 = versão antiga) · /sala/ap-xxxx = "caixa de chamados" de um aparelho (conexões salvas)
    const m = new URL(req.url).pathname.match(/^\/sala\/(\d{3,4}|ap-[a-z0-9]{12,48})$/);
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

  anfitriao() { return this.ctx.getWebSockets('host').find((w) => w.readyState === 1); }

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
    const chave = (url.searchParams.get('chave') || '').slice(0, 64);
    const host = this.anfitriao();
    // o mesmo anfitrião voltando (tela apagou, app reabriu): mesma chave → troca a conexão velha pela nova
    const volta = papel === 'host' && host && chave && (host.deserializeAttachment() || {}).chave === chave;
    if (papel === 'host' && host && !volta) return this.recusar('ocupado');
    if (papel !== 'host' && !host) return this.recusar('sem-host');

    const [cli, srv] = Object.values(new WebSocketPair());
    if (papel === 'host') {
      this.ctx.acceptWebSocket(srv, ['host']);
      srv.serializeAttachment({ chave });
      if (volta) {
        // os convidados se reconectam sozinhos com a chave e entram sem pedir de novo
        try { host.close(4005, 'substituido'); } catch {}
        for (const g of this.ctx.getWebSockets('g')) try { g.close(4006, 'host-voltou'); } catch {}
      }
    } else {
      const id = crypto.randomUUID().slice(0, 8);
      const nome = (url.searchParams.get('nome') || 'Outro aparelho').slice(0, 40);
      const uid = (url.searchParams.get('uid') || '').slice(0, 40);
      const extra = (url.searchParams.get('extra') || '').slice(0, 1000); // chamado de conexão salva
      this.ctx.acceptWebSocket(srv, ['g', 'g:' + id]);
      srv.serializeAttachment({ id });
      srv.send(JSON.stringify({ t: 'ok' }));
      host.send(JSON.stringify({ t: 'entrou', id, nome, chave, uid, extra }));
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
      if (this.anfitriao()) { try { ws.close(); } catch {} return; } // foi trocado por uma conexão nova
      for (const g of this.ctx.getWebSockets('g')) try { g.close(4002, 'host-saiu'); } catch {}
    } else if (tags.includes('g')) {
      const host = this.anfitriao(); const a = ws.deserializeAttachment();
      if (host && a) try { host.send(JSON.stringify({ t: 'saiu', id: a.id })); } catch {}
    }
    try { ws.close(); } catch {}
  }

  webSocketError(ws) { this.webSocketClose(ws); }
}
