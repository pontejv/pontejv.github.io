// ================================================================
//  Ponte — prova de que os dois aparelhos conhecem o mesmo segredo
//
//  Usa o CPace (PAKE do IETF, draft-irtf-cfrg-cpace) no grupo ristretto255
//  (@noble/curves, em vendor/ristretto.js) com SHA-512 do próprio navegador.
//
//  Para que serve: os servidores (PeerJS e o retransmissor) só apresentam um
//  aparelho ao outro. Quem controlasse um deles poderia se colocar no meio e
//  trocar as chaves. Aqui os dois lados provam um ao outro que conhecem o mesmo
//  segredo, que nunca passa pelos servidores:
//    - "pin":  os 3 últimos dígitos do código (os 3 primeiros só acham a sala);
//    - "sala": a chave da sala, para quem já foi aceito e está voltando, ou a
//              chave de uma conexão salva.
//  A prova fica amarrada ao canal criptografado de verdade (impressões digitais
//  do DTLS na conexão direta; chaves ECDH no retransmissor). Se alguém estiver
//  no meio, cada lado vê um canal diferente, e a prova falha.
//
//  O segredo nunca é enviado. Quem está no meio, sem saber o segredo, tem uma
//  única tentativa por conexão e não consegue testar palpites depois.
// ================================================================
(() => {
  const te = new TextEncoder();
  const { Point, ORDER } = globalThis.Ristretto;
  const DSI = te.encode('CPaceRistretto255');
  const TEMPO = 15000;

  // ---------- utilidades ----------
  const juntar = (...partes) => {
    const out = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
    let i = 0; for (const p of partes) { out.set(p, i); i += p.length; }
    return out;
  };
  const bytes = (x) => (typeof x === 'string' ? te.encode(x) : x);
  function leb128(n) { const out = []; do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; out.push(b); } while (n); return Uint8Array.from(out); }
  const comTamanho = (x) => { x = bytes(x); return juntar(leb128(x.length), x); };
  const lv = (...partes) => juntar(...partes.map(comTamanho));
  const sha512 = async (b) => new Uint8Array(await crypto.subtle.digest('SHA-512', b));
  const paraB64 = (b) => btoa(String.fromCharCode(...b));
  const deB64 = (s) => { if (typeof s !== 'string' || s.length > 200) throw new Error('formato'); return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };
  function iguais(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; }
  async function hmac(chave, texto, tamanho = 32) {
    const k = await crypto.subtle.importKey('raw', bytes(chave), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
    return new Uint8Array(await crypto.subtle.sign('HMAC', k, bytes(texto))).slice(0, tamanho);
  }
  function escalarAleatorio() {
    for (;;) {
      const r = crypto.getRandomValues(new Uint8Array(64));
      let n = 0n; for (let i = 63; i >= 0; i--) n = (n << 8n) + BigInt(r[i]);
      n %= ORDER; if (n !== 0n) return n;
    }
  }

  // ---------- CPace ----------
  // gerador G: depende do segredo (PRS) e do canal (CI). Ninguém conhece "log de G".
  async function gerador(prs, ci, sid) {
    const p = comTamanho(prs), d = comTamanho(DSI);
    const zpad = new Uint8Array(Math.max(0, 128 - 1 - p.length - d.length));
    return Point.hashToCurve(await sha512(lv(DSI, prs, zpad, ci, sid)));
  }
  function lerPonto(b64) {
    const P = Point.fromBytes(deB64(b64)); // recusa o que não for um ponto válido
    if (P.is0()) throw new Error('ponto neutro');
    return P;
  }
  // chave da sessão (ISK). Ya/ADa: convidado (inicia); Yb/ADb: anfitrião (responde)
  async function chaveDaSessao(K, sid, Ya, Yb) {
    if (K.is0()) throw new Error('ponto neutro');
    return sha512(juntar(lv(juntar(DSI, te.encode('_ISK')), sid, K.toBytes()), lv(Ya, 'convidado'), lv(Yb, 'anfitriao')));
  }

  // ---------- a conversa entre os dois aparelhos ----------
  // convidado → { _pake1: modo, Y }      anfitrião → { _pake2: Y }
  // convidado → { _pake3: prova }        anfitrião → { _pake4: prova }   (ou _pake-erro)
  // O anfitrião só responde a sua prova depois de conferir a do convidado.
  //
  // opções: papel ('convidado' | 'anfitriao'), codigo, vinculo (o canal), enviar(msg)
  //   convidado: modo ('pin' | 'sala') e segredo
  //   anfitrião: segredoPara(modo) → segredo, ou null para recusar
  // devolve { receber(msg), cancelar(), resultado: Promise<{ ok, modo, motivo }> }
  function autenticacao(op) {
    let terminar, fim = false, y, G, isk, provaEsperada, modo = op.modo;
    const resultado = new Promise((ok) => { terminar = ok; });
    const acabar = (r) => { if (fim) return; fim = true; clearTimeout(t); terminar({ modo, ...r }); };
    const falhar = (motivo, avisar) => { if (avisar) { try { op.enviar({ t: '_pake-erro', motivo }); } catch {} } acabar({ ok: false, motivo }); };
    const t = setTimeout(() => acabar({ ok: false, motivo: 'tempo' }), op.tempo || TEMPO);
    const ci = lv('ponte-v2', op.codigo, op.vinculo);
    const sid = new Uint8Array(0);
    let fila = Promise.resolve();

    const passo = {
      // convidado começa
      async comecar() {
        if (op.papel !== 'convidado') return;
        if (!op.segredo) return falhar('sem-segredo');
        y = escalarAleatorio(); G = await gerador(modo + ':' + op.segredo, ci, sid);
        this.Ya = G.multiply(y).toBytes();
        op.enviar({ t: '_pake1', v: 1, modo, Y: paraB64(this.Ya) });
      },
      // anfitrião: chegou o pedido do convidado
      async _pake1(m) {
        if (op.papel !== 'anfitriao' || G) return;
        modo = m.modo === 'sala' ? 'sala' : 'pin';
        const segredo = op.segredoPara(modo);
        if (!segredo) return falhar('bloqueado', true);
        const Ya = lerPonto(m.Y).toBytes();
        y = escalarAleatorio(); G = await gerador(modo + ':' + segredo, ci, sid);
        const Yb = G.multiply(y).toBytes();
        isk = await chaveDaSessao(lerPonto(m.Y).multiply(y), sid, Ya, Yb);
        provaEsperada = await hmac(isk, 'prova do convidado');
        op.enviar({ t: '_pake2', Y: paraB64(Yb) });
      },
      // convidado: chegou a resposta do anfitrião → manda a sua prova
      async _pake2(m) {
        if (op.papel !== 'convidado' || !G || isk) return;
        const Yb = lerPonto(m.Y);
        isk = await chaveDaSessao(Yb.multiply(y), sid, this.Ya, Yb.toBytes());
        provaEsperada = await hmac(isk, 'prova do anfitriao');
        op.enviar({ t: '_pake3', prova: paraB64(await hmac(isk, 'prova do convidado')) });
      },
      // anfitrião: confere a prova do convidado; se bate, manda a sua
      async _pake3(m) {
        if (op.papel !== 'anfitriao' || !provaEsperada) return;
        if (!iguais(deB64(m.prova), provaEsperada)) return falhar('codigo', true);
        op.enviar({ t: '_pake4', prova: paraB64(await hmac(isk, 'prova do anfitriao')) });
        acabar({ ok: true });
      },
      // convidado: confere a prova do anfitrião
      async _pake4(m) {
        if (op.papel !== 'convidado' || !provaEsperada) return;
        if (!iguais(deB64(m.prova), provaEsperada)) return falhar('codigo');
        acabar({ ok: true });
      },
    };

    const executar = (fn) => { fila = fila.then(fn).catch((e) => { console.warn('autenticação', e); falhar('invalido', true); }); };
    executar(() => passo.comecar());
    return {
      resultado,
      receber(m) {
        if (fim || !m) return;
        if (m.t === '_pake-erro') return acabar({ ok: false, motivo: ['codigo', 'bloqueado'].includes(m.motivo) ? m.motivo : 'invalido' });
        const f = passo[m.t]; if (f) executar(() => f.call(passo, m));
      },
      cancelar() { acabar({ ok: false, motivo: 'fechou' }); },
    };
  }

  // Etiqueta que prova quem fez um chamado de conexão salva, sem mandar a chave
  const etiqueta = async (chave, texto) => paraB64(await hmac(chave, 'chamado|' + texto));
  const conferirEtiqueta = async (chave, texto, tag) => { try { return iguais(deB64(tag), deB64(await etiqueta(chave, texto))); } catch { return false; } };

  globalThis.Pake = Object.freeze({ autenticacao, etiqueta, conferirEtiqueta, paraB64 });
})();
