// Testa o retransmissor (worker/index.js) rodando local com o wrangler.
const { test, expect } = require('@playwright/test');
const WebSocket = require('ws');

const BASE = 'ws://127.0.0.1:8787/sala/';
const ORIGEM = 'http://localhost:5173';
let n = 1000 + Math.floor(Math.random() * 8000);
const codigoNovo = () => String(n++);

function conectar(caminho, origem = ORIGEM) {
  const ws = new WebSocket(BASE + caminho, { headers: { Origin: origem } });
  ws.binaryType = 'arraybuffer';
  ws.msgs = [];
  ws.on('message', (d, bin) => ws.msgs.push(bin ? new Uint8Array(d) : d.toString()));
  return ws;
}
const aberto = (ws) => new Promise((ok, erro) => { ws.once('open', ok); ws.once('error', erro); ws.once('unexpected-response', (_, r) => erro(new Error('HTTP ' + r.statusCode))); });
const esperar = async (fn, ms = 5000) => { const fim = Date.now() + ms; while (Date.now() < fim) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 20)); } throw new Error('demorou demais'); };
const json = (ws, t) => esperar(() => ws.msgs.find((m) => typeof m === 'string' && m.includes('"t":"' + t + '"')));

test('recusa sites que não são a Ponte', async () => {
  const ws = conectar(codigoNovo() + '?papel=host', 'https://site-malicioso.example');
  await expect(aberto(ws)).rejects.toThrow('HTTP 403');
});

test('recusa endereços fora do formato de sala', async () => {
  await expect(aberto(conectar('12?papel=host'))).rejects.toThrow('HTTP 404');
  await expect(aberto(conectar('abcd?papel=host'))).rejects.toThrow('HTTP 404');
  await expect(aberto(conectar('12345?papel=host'))).rejects.toThrow('HTTP 404');
});

test('convidado sem anfitrião recebe "sem-host"', async () => {
  const ws = conectar(codigoNovo() + '?papel=guest');
  await json(ws, 'sem-host');
});

test('segundo anfitrião no mesmo código recebe "ocupado"', async () => {
  const cod = codigoNovo();
  const a = conectar(cod + '?papel=host&chave=aaa'); await aberto(a);
  const b = conectar(cod + '?papel=host&chave=bbb');
  await json(b, 'ocupado');
  a.close();
});

test('repassa os dados entre anfitrião e convidado, sem misturar', async () => {
  const cod = codigoNovo();
  const host = conectar(cod + '?papel=host&chave=k1'); await aberto(host);
  const g = conectar(cod + '?papel=guest&nome=Teste'); await aberto(g);
  await json(g, 'ok');
  const entrou = JSON.parse(await json(host, 'entrou'));
  expect(entrou.nome).toBe('Teste');

  // convidado -> anfitrião: o retransmissor coloca o id de quem mandou
  g.send(Uint8Array.from([0, 7, 8, 9]));
  const chegou = await esperar(() => host.msgs.find((m) => m instanceof Uint8Array));
  const n = chegou[0];
  expect(new TextDecoder().decode(chegou.subarray(1, 1 + n))).toBe(entrou.id);
  expect(Array.from(chegou.subarray(1 + n))).toEqual([7, 8, 9]);

  // anfitrião -> convidado certo
  const id = new TextEncoder().encode(entrou.id);
  host.send(Uint8Array.from([id.length, ...id, 1, 2, 3]));
  const volta = await esperar(() => g.msgs.find((m) => m instanceof Uint8Array));
  expect(Array.from(volta)).toEqual([0, 1, 2, 3]);

  // quando o anfitrião sai, o convidado é desligado
  const fechou = new Promise((ok) => g.once('close', (c) => ok(c)));
  host.close();
  expect(await fechou).toBe(4002);
});
