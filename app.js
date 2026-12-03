// ================================================================
//  Ponte — transferência direta entre aparelhos (WebRTC via PeerJS)
//  O servidor público do PeerJS só apresenta um aparelho ao outro;
//  os arquivos vão direto de um para o outro, sem passar por nuvem.
// ================================================================
const VERSAO = 26;
const PREFIXO = 'ponte-cp-v2-';
const DIGITOS = 3;         // os 3 primeiros números: acham a sala (os servidores veem)
const DIGITOS_PIN = 3;     // os 3 últimos: só os aparelhos conhecem (provam que é o aparelho certo, ver pake.js)
const DIGITOS_TOTAL = DIGITOS + DIGITOS_PIN;
const MAX_ERROS_PIN = 3;   // depois de 3 tentativas com o código errado, o código para de valer
const CHUNK = 64 * 1024;
const $ = (id) => document.getElementById(id);
const ehCelular = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
// Nome que o outro lado vê ("iPhone · Safari", "Computador Windows · Edge"), para saber quem está pedindo para entrar
function nomeDoAparelho() {
  const ua = navigator.userAgent;
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1); // iPad novo finge ser Mac
  const sist = /iPhone|iPod/.test(ua) ? 'iPhone' : ipad ? 'iPad'
    : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android' : 'Tablet Android')
    : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'Chromebook'
    : /Macintosh|Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux'
    : ehCelular ? 'Celular' : 'Computador';
  const nav = /Edg/.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet'
    : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
  return nav ? sist + ' · ' + nav : sist;
}
const MEU_NOME = nomeDoAparelho();

let peer = null, conns = [], souHost = false, codigo = '';
let itens = [];            // {id, kind, name, size, mime, text, from, time, mine, blob, url, progress, done}
const recebendo = {};      // id -> {parts, got}
let filaEnvio = Promise.resolve();

// ---------- utilidades ----------
const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sortear = (n) => String(crypto.getRandomValues(new Uint32Array(1))[0] % 10 ** n).padStart(n, '0');
const gerarCodigo = () => sortear(DIGITOS);
const gerarPin = () => sortear(DIGITOS_PIN);
// "482 715": os 6 números como a pessoa vê e digita
const codigoVisivel = () => { const c = codigo + pinSala; return c.length === 6 ? c.slice(0, 3) + ' ' + c.slice(3) : c; };
function fmtTam(b) { if (b < 1024) return b + ' B'; if (b < 1048576) return Math.round(b / 1024) + ' KB'; if (b < 1073741824) return (b / 1048576).toFixed(1) + ' MB'; return (b / 1073741824).toFixed(2) + ' GB'; }
const fmtHora = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const fmtData = (t) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
function icone(mime, nome) {
  const ext = (nome.match(/\.([a-z0-9]{1,4})$/i) || [])[1];
  if (ext) return ext;
  if (/^image\//.test(mime)) return 'img'; if (/^video\//.test(mime)) return 'vid'; if (/^audio\//.test(mime)) return 'som';
  return 'arq';
}
function mostrar(v) {
  for (const s of ['vInicio', 'vSala', 'vSobre']) $(s).classList.toggle('hidden', s !== v);
  // fundo animado só fora da sala; parado na sala (economiza bateria) e para quem pediu menos movimento
  const comFundo = v !== 'vSala', fundo = $('fundoPonte');
  document.body.classList.toggle('com-fundo', comFundo);
  // no meio da tela inicial (no lugar da logo); na apresentação, grande no topo, atrás do texto
  const destino = v === 'vSobre' ? $('vagaSobre') : $('vagaPonte');
  if (fundo.parentNode !== destino) destino.append(fundo);
  if (comFundo && !matchMedia('(prefers-reduced-motion: reduce)').matches) fundo.unpauseAnimations(); else fundo.pauseAnimations();
  $('btVoltarSala').classList.toggle('hidden', !(v === 'vInicio' && naSala));
  // com sala aberta: só "Voltar para a sala" e "Fechar a sala"; depois de fechar voltam "Gerar código" e o campo do código
  $('btGerar').classList.toggle('hidden', naSala);
  $('blocoEntrar').classList.toggle('hidden', naSala);
  $('btFecharAberta').classList.toggle('hidden', !naSala);
  if (naSala) {
    $('btVoltarSala').textContent = 'Voltar para a sala ' + codigoVisivel();
    $('btFecharAberta').textContent = 'Fechar a sala ' + codigoVisivel();
  }
  window.scrollTo(0, 0);
}
function setStatus(txt, estado) { $('txtStatus').textContent = txt; $('dot').className = 'dot ' + (estado || ''); }
let naSala = false; // existe uma sala aberta neste aparelho (mesmo que a tela mostrada seja o início)


// ---------- início ----------

// Saiu deixando a sala aberta e foi criar/entrar em outra: fecha a antiga antes
function sairDaAnterior() { if (naSala) fecharSala(''); }
$('btGerar').onclick = () => { sairDaAnterior(); criarSala(); };
const entrarPeloCampo = () => { sairDaAnterior(); entrarSala($('inCodigo').value); };
$('btEntrar').onclick = entrarPeloCampo;
$('inCodigo').addEventListener('keydown', (e) => { if (e.key === 'Enter') entrarPeloCampo(); });
$('inCodigo').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, DIGITOS_TOTAL); $('errInicio').textContent = ''; if (e.target.value.length === DIGITOS_TOTAL) entrarPeloCampo(); });
$('btVoltarSala').onclick = () => mostrar('vSala');
$('btFecharAberta').onclick = () => fecharSala(''); // fecha para os dois, como "Sair e fechar a sala"

// ---------- apresentação ----------
// Só aparece sozinha na primeira visita (nunca no app instalado, no "Compartilhar" ou voltando para uma sala).
// Depois fica no link "Como funciona", no rodapé do início.
$('btComoFunciona').onclick = () => mostrar('vSobre');
$('btUsar').onclick = $('btUsarAgora').onclick = () => mostrar('vInicio');
(() => {
  const instalado = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const primeira = !localStorage.getItem('ponte-viu-apresentacao') && !instalado && !location.search && !localStorage.getItem('ponte-sala');
  localStorage.setItem('ponte-viu-apresentacao', '1');
  mostrar(primeira ? 'vSobre' : 'vInicio');
})();

function novoPeer(id) {
  if (typeof Peer === 'undefined') throw new Error('Sem internet: não consegui carregar a Ponte.');
  return new Peer(id, { debug: 1, config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] } });
}

function entrarNaTelaDaSala() {
  itens = []; conns = []; $('itens').innerHTML = ''; $('inTexto').value = '';
  selecionados = []; renderSelecao();
  $('caixaEspera').classList.remove('hidden'); $('vazio').classList.add('hidden');
  $('cadeado').classList.add('hidden');
  naSala = true;
  mostrar('vSala');
}

// ---------- sala que não cai ----------
// Depois de entrar, a sala só fecha no botão "Fechar sala" ou com 20 min sem mandar/receber nada.
// Se a tela apagar, o app for fechado ou a internet oscilar, a Ponte volta sozinha pra mesma sala:
// quem já foi aceito recebe uma "chave" da sala e volta sem precisar ser aceito de novo.
const INATIVIDADE = 20 * 60 * 1000;
let salaAtiva = false;    // a sala está "de pé" (sobrevive a quedas)
let chaveSala = '';       // segredo da sala, só quem foi aceito conhece (nunca passa pelos servidores)
let pinSala = '';         // os 3 últimos números do código
let fichaSala = '';       // anfitrião: identifica esta sala no retransmissor (para voltar a ela); não é segredo
let errosPin = 0;         // anfitrião: tentativas de entrar com o código que não deram certo
let meuId = uid();        // identifica este aparelho na sala (para trocar a conexão velha pela nova)
let ultimaAtividade = 0, ultimoSalvo = 0, tReconectar = null, soltarTrava = null;
let saiuDeVez = false;    // anfitrião: o convidado apertou "Fechar sala" (não vai voltar)

function salvarSala() {
  if (!salaAtiva) return;
  ultimoSalvo = Date.now();
  localStorage.setItem('ponte-sala', JSON.stringify({ codigo, pin: pinSala, ficha: fichaSala, souHost, chave: chaveSala, id: meuId, ultima: ultimaAtividade }));
}
function atividade() { ultimaAtividade = Date.now(); if (Date.now() - ultimoSalvo > 10000) salvarSala(); }
function ativarSala() {
  if (salaAtiva) return;
  salaAtiva = true; atividade(); salvarSala();
  if (salaPar && souHost) iniciarChamado(); // sala aberta a partir de uma conexão salva: chama o outro aparelho
  // avisa outras abas que esta sala já está aberta aqui (não restauram em dobro)
  if (navigator.locks && !soltarTrava) navigator.locks.request('ponte-sala', () => new Promise((r) => { soltarTrava = r; }));
}
function desativarSala() {
  salaAtiva = false; chaveSala = ''; pinSala = ''; fichaSala = ''; errosPin = 0;
  clearTimeout(tReconectar); tReconectar = null;
  localStorage.removeItem('ponte-sala');
  if (soltarTrava) { soltarTrava(); soltarTrava = null; }
}
function verificarInatividade() {
  if (salaAtiva && Date.now() - ultimaAtividade > INATIVIDADE) fecharSala('A sala fechou depois de 20 minutos sem uso.');
}
setInterval(verificarInatividade, 30000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !salaAtiva) return;
  verificarInatividade();
  if (!salaAtiva) return;
  manterTelaAcesa();
  if (souHost) reabrirAnfitriao(0);
  else if (!conns.some((c) => c.open)) agendarReconexao(0);
  else conferirConexoes(1500); // a tela voltou: a conexão ainda está viva? Se não, reconecta já
});

// ---------- sinal de vida ----------
// Os aparelhos trocam um "ping" a cada 3 s. Conexão que parou de responder é trocada por uma nova
// na hora, em vez de esperar o navegador perceber sozinho (o que pode levar dezenas de segundos).
function conferirConexoes(prazo) {
  const desde = Date.now();
  for (const c of conns) if (c.open && c._temPong) { try { c.send({ t: 'ping' }); } catch {} }
  setTimeout(() => {
    for (const c of conns.slice()) if (c.open && c._temPong && (c._visto || 0) < desde) derrubarConexao(c);
  }, prazo);
}
function derrubarConexao(c) { console.warn('conexão sem resposta, refazendo'); try { c.close(); } catch {} }
setInterval(() => {
  if (!salaAtiva || document.visibilityState !== 'visible') return;
  for (const c of conns.slice()) {
    if (!c.open) continue;
    if (c._temPong && Date.now() - (c._visto || 0) > 9000) { derrubarConexao(c); continue; }
    try { c.send({ t: 'ping' }); } catch {}
  }
}, 3000);

// Desmonta peer e retransmissor sem mexer na tela nem nos itens
function limparTransporte() {
  for (const c of conns) try { c.close(); } catch {}
  conns = [];
  if (peer) { peer.removeAllListeners(); peer.destroy(); peer = null; }
  fecharServidor();
}

// ---------- anfitrião ----------
function criarSala(par) {
  limparTransporte(); desativarSala();
  souHost = true; codigo = gerarCodigo(); pinSala = gerarPin(); fichaSala = uid() + uid(); errosPin = 0; peerFalhou = false;
  // sala de conexão salva: usa a chave do par, então o outro aparelho entra sem precisar aceitar
  salaPar = par || null; chaveSala = par ? par.chave : uid() + uid(); rotacaoFeita = false;
  entrarNaTelaDaSala();
  $('txtCodigo').textContent = codigoVisivel();
  setStatus(par ? 'Chamando ' + par.nome + '…' : 'Preparando a sala…');
  conectarAnfitriao(0);
}

function conectarAnfitriao(tentativa) {
  let meu;
  try { meu = peer = novoPeer(PREFIXO + codigo); } catch (e) { if (!salaAtiva) voltarInicio(e.message); else reabrirAnfitriao(5000); return; }
  if (!wsSala) servidorAnfitriao(codigo);
  meu.on('open', () => { peerFalhou = false; ativarSala(); if (!conns.some((c) => c.open)) setStatus(textoEspera()); });
  meu.on('connection', (c) => ligarConexao(c));
  meu.on('error', (e) => {
    if (peer !== meu) return;
    console.warn(e);
    if (e.type === 'unavailable-id') {
      // sala nova: o código já é de outra pessoa → sorteia outro
      if (!salaAtiva) { if (tentativa < 8) trocarCodigo(tentativa + 1); return; }
      // sala que voltou: o código antigo ainda não foi liberado → tenta de novo daqui a pouco
      return reabrirAnfitriao(5000);
    }
    peerFalhou = true;
    if (!salaAtiva) {
      if (wsSala && wsSala.readyState <= 1) { if (wsSala.readyState === 1) ativarSala(); return; } // segue pelo retransmissor
      return voltarInicio('Sem conexão com a internet. Tente de novo.');
    }
    reabrirAnfitriao(5000);
  });
  meu.on('disconnected', () => { if (peer === meu && !meu.destroyed) setTimeout(() => { if (peer === meu && !meu.destroyed && meu.disconnected) meu.reconnect(); }, 1000); });
}

function trocarCodigo(tentativa) {
  if (peer) { peer.removeAllListeners(); peer.destroy(); peer = null; }
  fecharServidor();
  codigo = gerarCodigo(); $('txtCodigo').textContent = codigoVisivel();
  conectarAnfitriao(tentativa);
}

// Garante que o anfitrião continua achável: refaz o que tiver caído (sem derrubar conexões que ainda estão vivas)
let tReabrir = null;
function reabrirAnfitriao(ms) {
  clearTimeout(tReabrir);
  tReabrir = setTimeout(() => {
    if (!salaAtiva || !souHost) return;
    if (!peer || peer.destroyed) { peer = null; conectarAnfitriao(0); }
    else if (peer.disconnected) peer.reconnect();
    if (!wsSala || wsSala.readyState > 1) { wsSala = null; servidorAnfitriao(codigo); }
  }, ms);
}

// ---------- convidado ----------
// Pelo código: 6 números (4 acham a sala, 2 provam que é a sala certa).
// Por conexão salva: só os 4 da sala, e a chave da conexão salva faz a prova.
function entrarSala(cod, par, chavePar) {
  cod = (cod || '').replace(/\D/g, '');
  if (!par && cod.length !== DIGITOS_TOTAL) {
    $('errInicio').textContent = cod.length === 4 ? 'O código agora tem 6 números. Se o outro aparelho mostra só 4, atualize o Ponte nele.' : 'O código tem 6 números.';
    return;
  }
  if (par && cod.length !== DIGITOS) return;
  limparTransporte(); desativarSala();
  souHost = false; codigo = cod.slice(0, DIGITOS); pinSala = par ? '' : cod.slice(DIGITOS); meuId = uid();
  salaPar = par || null; if (par) chaveSala = chavePar;
  entrarNaTelaDaSala();
  $('caixaEspera').classList.add('hidden');
  setStatus(par ? 'Conectando com ' + par.nome + '…' : 'Procurando a sala ' + codigoVisivel() + '…');
  conectarConvidado(codigo);
}

// Não deu pra entrar: na primeira vez avisa e volta; numa sala que já estava aberta, tenta de novo
function falhaConvidado(msg) {
  if (!salaAtiva) return voltarInicio(msg);
  limparTransporte();
  agendarReconexao(2000);
}
// Reconectando há mais de 2 min: avisa que o outro pode ter fechado (o aviso de "fechar" se perde
// se o aparelho dele estava sem internet). Continua tentando por trás até os 20 min; se voltar, o aviso some.
const AVISO_QUEDA = 2 * 60 * 1000;
let desdeQueda = 0;
function conferirQueda() {
  const ver = salaAtiva && !souHost && desdeQueda && Date.now() - desdeQueda > AVISO_QUEDA && !conns.some((c) => c.open);
  $('avisoQueda').classList.toggle('hidden', !ver);
}
setInterval(conferirQueda, 5000);
$('btAvisoFechar').onclick = () => fecharSala('');

function agendarReconexao(ms) {
  if (!salaAtiva || souHost) return;
  if (!desdeQueda) desdeQueda = Date.now();
  $('cadeado').classList.add('hidden'); // sem conexão, sem cadeado
  setStatus('Reconectando…', 'off');
  clearTimeout(tReconectar);
  tReconectar = setTimeout(() => {
    tReconectar = null;
    if (!salaAtiva || conns.some((c) => c.open)) return;
    limparTransporte();
    conectarConvidado(codigo);
  }, ms);
}

function conectarConvidado(cod) {
  let meuPeer;
  try { meuPeer = peer = novoPeer(); } catch (e) { return falhaConvidado(e.message); }
  let direta = null, desistiu = false;
  // Plano B: a conexão direta não abriu (rede de empresa/faculdade bloqueando) → vai pelo retransmissor
  const planoB = () => {
    if (desistiu || peer !== meuPeer || (direta && direta.open)) return;
    desistiu = true;
    if (direta) direta.removeAllListeners();
    meuPeer.removeAllListeners(); meuPeer.destroy(); peer = null;
    servidorConvidado(cod);
  };
  meuPeer.on('open', () => {
    direta = meuPeer.connect(PREFIXO + cod, { reliable: true, metadata: { nome: MEU_NOME, id: meuId } });
    ligarConexao(direta);
    setTimeout(planoB, 7000);
  });
  meuPeer.on('error', (e) => { if (!conns.some((c) => c.open)) planoB(); else console.warn(e); });
  setTimeout(() => { if (!meuPeer.open) planoB(); }, 7000); // nem o servidor de apresentação respondeu
}

// Conectado pelo servidor: tenta abrir o caminho direto por trás. Se der certo, o anfitrião troca a conexão
// velha pela nova sozinho; se não der (rede bloqueia), continua tudo pelo servidor sem ninguém perceber.
function tentarDireta() {
  if (!salaAtiva || souHost || peer || !conns.some((c) => c.open && c.viaServidor)) return;
  const ocupado = itens.some((i) => i.kind === 'file' && !i.erro && (i.mine ? !i.entregue : !i.done));
  if (ocupado) return setTimeout(tentarDireta, 20000); // não troca de caminho no meio de um arquivo
  let p;
  try { p = peer = novoPeer(); } catch { peer = null; return; }
  const desiste = () => { if (peer === p) peer = null; p.removeAllListeners(); p.destroy(); };
  p.on('open', () => {
    const d = p.connect(PREFIXO + codigo, { reliable: true, metadata: { nome: MEU_NOME, id: meuId } });
    d._extra = true; // caminho extra: se não der certo, só é descartado
    ligarConexao(d);
    setTimeout(() => { if (!d._aceito) desiste(); }, 7000);
  });
  p.on('error', desiste);
  setTimeout(() => { if (!p.open) desiste(); }, 7000);
}

// Tela acesa enquanto a sala está conectada (o celular não apaga no meio de um envio)
let travaTela = null;
async function manterTelaAcesa() {
  try { if ('wakeLock' in navigator && !travaTela && document.visibilityState === 'visible') { travaTela = await navigator.wakeLock.request('screen'); travaTela.addEventListener('release', () => { travaTela = null; }); } } catch {}
}

// Fecha de verdade (botão, 20 min parado ou o anfitrião fechou): avisa o outro lado e esquece a sala
function fecharSala(msg) {
  for (const c of conns) { try { c.send({ t: souHost ? 'fechou' : 'bye' }); } catch {} }
  for (const i of itens) if (i.url) URL.revokeObjectURL(i.url);
  itens = [];
  voltarInicio(msg);
}

function voltarInicio(msg) {
  desativarSala();
  pararChamado(); salaPar = null; $('formSalvar').classList.add('hidden');
  clearTimeout(tReabrir);
  if (travaTela) { travaTela.release().catch(() => {}); travaTela = null; }
  $('pedidos').innerHTML = '';
  encerrarConexoes();
  limparMinhaPasta();
  naSala = false; desdeQueda = 0; $('avisoQueda').classList.add('hidden');
  mostrar('vInicio');
  $('errInicio').textContent = msg || '';
}

function encerrarConexoes() {
  const ws = wsSala, p = peer, cs = conns;
  wsSala = null; peer = null; conns = [];
  setTimeout(() => {
    for (const c of cs) try { c.close(); } catch {}
    if (p) { p.removeAllListeners(); p.destroy(); }
    if (ws) { ws._fim = true; try { ws.close(); } catch {} }
    for (const k in viaServidor) delete viaServidor[k];
  }, 150);
}

// ---------- plano B: retransmissor ----------
// Se a rede bloqueia a conexão direta (empresa, faculdade), os dados passam pelo
// nosso Worker na Cloudflare (porta 443, como qualquer site). Ele só repassa, não guarda nada.
const SERVIDOR = 'wss://ponte.pontejv.workers.dev/sala/';
const tEnc = new TextEncoder(), tDec = new TextDecoder();
let wsSala = null;       // conexão com o retransmissor (o anfitrião usa uma só para todos)
let peerFalhou = false;  // anfitrião: o caminho direto (PeerJS) caiu e só sobrou o retransmissor
const viaServidor = {};  // anfitrião: id do convidado -> conexão

// [1 byte tam. do id][id][4 bytes tam. do json][json][bytes do pedaço de arquivo]
function empacotar(para, msg) {
  const bin = msg.data instanceof ArrayBuffer ? new Uint8Array(msg.data) : null;
  const id = tEnc.encode(para || '');
  const js = tEnc.encode(JSON.stringify(bin ? { ...msg, data: undefined, _bin: 1 } : msg));
  const out = new Uint8Array(5 + id.length + js.length + (bin ? bin.length : 0));
  out[0] = id.length; out.set(id, 1);
  new DataView(out.buffer).setUint32(1 + id.length, js.length);
  out.set(js, 5 + id.length);
  if (bin) out.set(bin, 5 + id.length + js.length);
  return out;
}
function desempacotar(buf) {
  const u = new Uint8Array(buf), n = u[0];
  const len = new DataView(buf).getUint32(1 + n);
  const m = JSON.parse(tDec.decode(u.subarray(5 + n, 5 + n + len)));
  if (m._bin) { m.data = buf.slice(5 + n + len); delete m._bin; }
  return { de: tDec.decode(u.subarray(1, 1 + n)), m };
}

// Imita a conexão do PeerJS (on/send/close/open): o resto da Ponte nem percebe a diferença.
// Criptografia de ponta a ponta: os dois aparelhos combinam uma chave (ECDH P-256) e tudo
// que passa pelo retransmissor vai cifrado com AES-GCM. O retransmissor só vê bytes embaralhados.
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
class ConexaoServidor {
  constructor(ws, para, metadata) {
    this.ws = ws; this.para = para; this.metadata = metadata; this.open = false; this.viaServidor = true; this.h = {};
    this.pendente = 0; this.filaTx = Promise.resolve(); this.filaRx = Promise.resolve();
    this.chave = new Promise((ok) => { this._chaveOk = ok; });
    this.meuPar = crypto.subtle.generateKey(ECDH, false, ['deriveKey']);
  }
  on(ev, fn) { (this.h[ev] = this.h[ev] || []).push(fn); }
  emit(ev, x) { for (const f of this.h[ev] || []) f(x); }
  get dataChannel() { return { bufferedAmount: this.ws.bufferedAmount + this.pendente }; }
  cru(msg) { if (this.ws.readyState === 1) this.ws.send(empacotar(this.para, msg)); }
  // manda a minha metade da chave; a sala só "abre" quando a chave combinada estiver pronta
  async iniciar() {
    this.chave.then(() => { if (!this.fechada) this.abrir(); });
    setTimeout(() => {
      if (this.cifrada || this.fechada) return;
      console.warn('o outro aparelho não combinou a chave (versão antiga do Ponte?)');
      if (!this.para && !salaAtiva) { this.ws._fim = true; falhaConvidado('O outro aparelho está com uma versão antiga do Ponte. Atualize o app nele e tente de novo.'); }
      this.close();
    }, 10000);
    try { const par = await this.meuPar; this.cru({ t: '_k', data: await crypto.subtle.exportKey('raw', par.publicKey) }); } catch (e) { console.warn(e); }
  }
  async combinarChave(pub) {
    if (this.cifrada) return;
    try {
      const par = await this.meuPar;
      const outro = await crypto.subtle.importKey('raw', pub, ECDH, false, []);
      const k = await crypto.subtle.deriveKey({ name: 'ECDH', public: outro }, par.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      this._pubs = [Pake.paraB64(new Uint8Array(await crypto.subtle.exportKey('raw', par.publicKey))), Pake.paraB64(new Uint8Array(pub))];
      this.cifrada = true; this._chaveOk(k);
    } catch (e) { console.warn('chave inválida', e); }
  }
  // cifra em ordem (uma fila), sem travar quem chamou
  send(msg) {
    const plano = empacotar('', msg), tam = plano.length;
    this.pendente += tam;
    this.filaTx = this.filaTx.then(async () => {
      try {
        const k = await this.chave, iv = crypto.getRandomValues(new Uint8Array(12));
        const cifrado = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, plano));
        const pacote = new Uint8Array(12 + cifrado.length); pacote.set(iv); pacote.set(cifrado, 12);
        this.cru({ _e: 1, data: pacote.buffer });
      } catch (e) { console.warn(e); } finally { this.pendente -= tam; }
    });
  }
  // chegou do retransmissor: a chave do outro, ou um pacote cifrado (o resto é ignorado)
  chegou(m) {
    if (m.t === '_k') return this.combinarChave(m.data);
    if (!m._e) return;
    this.filaRx = this.filaRx.then(async () => {
      try {
        const k = await this.chave, u = new Uint8Array(m.data);
        const plano = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, k, u.subarray(12));
        this.emit('data', desempacotar(plano).m);
      } catch (e) { console.warn('pacote inválido', e); }
    });
  }
  // as duas chaves públicas deste canal: a prova do pake.js fica amarrada a elas
  vinculo() { return this._pubs ? 'retransmissor:' + this._pubs.slice().sort().join('|') : null; }
  abrir() { this.open = true; this.emit('open'); }
  caiu() { if (this.fechada) return; this.fechada = true; this.open = false; this.emit('close'); }
  close() {
    if (this.para) { try { this.ws.send(JSON.stringify({ t: 'expulsar', id: this.para })); } catch {} delete viaServidor[this.para]; }
    else { this.ws._fim = true; try { this.ws.close(); } catch {} }
    this.caiu();
  }
}

function abrirServidor(cod, papel) {
  // "chave" aqui é só a ficha do anfitrião (para voltar à mesma sala); o segredo da sala nunca vai para o servidor
  const q = new URLSearchParams({ papel, nome: MEU_NOME, chave: papel === 'host' ? fichaSala : '', uid: meuId });
  const ws = new WebSocket(SERVIDOR + cod + '?' + q);
  ws.binaryType = 'arraybuffer';
  ws._ping = setInterval(() => { if (ws.readyState === 1) ws.send('ping'); }, 30000);
  ws.addEventListener('open', () => { ws._abriu = true; });
  ws.addEventListener('close', () => clearInterval(ws._ping));
  return ws;
}

function fecharServidor() {
  if (wsSala) { const ws = wsSala; wsSala = null; ws._fim = true; try { ws.close(); } catch {} }
  for (const k in viaServidor) delete viaServidor[k];
}

// Anfitrião: espera também pelo retransmissor, para quem não conseguir chegar direto
function servidorAnfitriao(cod) {
  const ws = abrirServidor(cod, 'host'); wsSala = ws;
  ws.onopen = () => {
    if (peerFalhou) ativarSala(); // caminho direto bloqueado: a sala fica de pé só pelo retransmissor
    if (!conns.some((c) => c.open)) setStatus(textoEspera());
  };
  ws.onmessage = (e) => {
    if (typeof e.data === 'string') {
      if (e.data === 'pong') return;
      const m = JSON.parse(e.data);
      if (m.t === 'ocupado') { ws._fim = true; if (salaAtiva) { wsSala = null; reabrirAnfitriao(5000); } else trocarCodigo(1); }
      else if (m.t === 'entrou') { const c = new ConexaoServidor(ws, m.id, { nome: m.nome, id: m.uid }); viaServidor[m.id] = c; ligarConexao(c); c.iniciar(); }
      else if (m.t === 'saiu') { const c = viaServidor[m.id]; delete viaServidor[m.id]; if (c) c.caiu(); }
      return;
    }
    const { de, m } = desempacotar(e.data); const c = viaServidor[de]; if (c) c.chegou(m);
  };
  ws.onclose = () => {
    for (const id in viaServidor) { viaServidor[id].caiu(); delete viaServidor[id]; }
    if (ws._fim || wsSala !== ws) return;
    // só desiste se a sala ainda nem abriu e o caminho direto também falhou
    if (!ws._abriu && peerFalhou && !salaAtiva) return voltarInicio('Sem conexão com a internet. Tente de novo.');
    // caiu sem querer (celular dormiu, rede oscilou): volta a esperar pelo retransmissor
    setTimeout(() => { if (wsSala === ws && souHost) { wsSala = null; servidorAnfitriao(cod); } }, 3000);
  };
}

// Convidado: entra pelo retransmissor quando a conexão direta não abriu
function servidorConvidado(cod) {
  setStatus('Conectando pelo servidor…');
  const ws = abrirServidor(cod, 'guest'); wsSala = ws;
  const c = new ConexaoServidor(ws, '', { nome: 'Outro aparelho' });
  let entrou = false;
  ligarConexao(c);
  ws.onmessage = (e) => {
    if (typeof e.data === 'string') {
      if (e.data === 'pong') return;
      const m = JSON.parse(e.data);
      if (m.t === 'ok') { entrou = true; c.iniciar(); }
      else if (m.t === 'sem-host') { ws._fim = true; falhaConvidado('Sala não encontrada. Confira o código (e se a sala ainda está aberta no outro aparelho).'); }
      return;
    }
    c.chegou(desempacotar(e.data).m);
  };
  ws.onclose = () => {
    if (!ws._fim && wsSala === ws && !entrou) return falhaConvidado('Não consegui conectar. Confira a internet e tente de novo.');
    c.caiu();
  };
}

// ---------- conexão ----------
// Toda conexão começa com a prova de que o outro aparelho conhece o segredo (pake.js).
// Antes disso, nada passa. Só entra na lista "conns" quem foi aceito por quem criou a sala.
function ligarConexao(c) {
  c.on('open', () => {
    const md = c.metadata || {};
    c._nome = md.nome || 'Outro aparelho'; c._id = md.id;
    autenticarConexao(c);
  });
  c.on('data', (m) => receber(c, m));
  c.on('close', () => {
    if (c._pake) c._pake.cancelar();
    tirarPedido(c);
    const eraMinha = conns.includes(c);
    conns = conns.filter((x) => x !== c);
    if (!naSala || !eraMinha) return;
    if (!conns.some((x) => x.open)) {
      interromperTransferencias();
      if (!souHost && salaAtiva) return agendarReconexao(200);
    }
    atualizarStatusConectado();
  });
  c.on('error', (e) => console.warn('conn', e));
}

// O canal criptografado de verdade: impressões digitais do DTLS (conexão direta) ou chaves ECDH (retransmissor).
// Quem estiver no meio faz cada lado ver um canal diferente, e a prova falha.
function vinculoDe(c) {
  if (c.viaServidor) return c.vinculo();
  const pc = c.peerConnection;
  const digitais = (d) => ((d && d.sdp) || '').split(/\r?\n/).filter((l) => l.startsWith('a=fingerprint:')).map((l) => l.trim().toLowerCase()).sort().join(',');
  const minha = digitais(pc && pc.localDescription), dele = digitais(pc && pc.remoteDescription);
  return minha && dele ? 'dtls:' + [minha, dele].sort().join('|') : null;
}

function autenticarConexao(c) {
  const vinculo = vinculoDe(c);
  if (!vinculo) { console.warn('canal sem impressão digital'); try { c.close(); } catch {} return; }
  if (souHost) {
    // aparelho com o Ponte antigo não sabe fazer a prova: avisa quem está com a sala
    setTimeout(() => { if (!c._autenticado && !c._pakeComecou && c.open) { avisoVersaoAntiga(); try { c.close(); } catch {} } }, 12000);
  } else if (!conns.some((x) => x.open)) setStatus(salaAtiva ? 'Reconectando…' : 'Conferindo o código…', salaAtiva ? 'off' : '');
  const pedido = chaveSala ? 'sala' : 'pin';
  c._pake = Pake.autenticacao({
    papel: souHost ? 'anfitriao' : 'convidado', codigo, vinculo, enviar: (m) => c.send(m),
    modo: pedido, segredo: pedido === 'sala' ? chaveSala : pinSala,
    segredoPara: (modo) => {
      c._pakeComecou = true;
      if (modo === 'sala') return chaveSala || null;
      if (!pinSala || errosPin >= MAX_ERROS_PIN) return null;
      errosPin++; // só volta a diminuir se a prova der certo
      return pinSala;
    },
  });
  for (const m of c._antes || []) c._pake.receber(m);
  c._antes = null;
  c._pake.resultado.then((r) => (r.ok ? autenticada(c, r.modo) : falhaAutenticacao(c, r)));
}

function autenticada(c, modo) {
  c._autenticado = true; c._modo = modo;
  if (!souHost) {
    if (!conns.some((x) => x.open)) setStatus(salaAtiva ? 'Reconectando…' : 'Esperando o outro aparelho aceitar…', salaAtiva ? 'off' : '');
    return;
  }
  if (modo === 'pin') { errosPin = Math.max(0, errosPin - 1); pedirAprovacao(c); }
  else aceitar(c); // já foi aceito antes nesta sala, ou é a conexão salva: volta direto
}

function falhaAutenticacao(c, r) {
  setTimeout(() => { try { c.close(); } catch {} }, 1000); // dá tempo do aviso de erro chegar ao outro lado
  if (r.motivo === 'fechou') {
    if (souHost || c._extra || conns.some((x) => x.open)) return;
    if (salaAtiva) return agendarReconexao(2000);
    return voltarInicio('Não consegui conectar. Tente de novo.');
  }
  if (souHost) {
    if (r.modo !== 'pin') return;
    // o código para de valer depois de 3 erros; sem ninguém na sala, fecha e pede um código novo
    if (errosPin >= MAX_ERROS_PIN && !conns.some((x) => x.open) && !salaPar) {
      return voltarInicio('Alguém errou o código 3 vezes. Por segurança, a sala foi fechada. Gere um código novo.');
    }
    // quem gerou o código também fica sabendo (se o outro jura que digitou certo, algo está errado no caminho)
    avisoErroCodigo();
    return;
  }
  if (c._extra) return; // caminho direto extra que não deu certo: segue pelo que já funciona
  if (r.motivo === 'tempo' || r.motivo === 'invalido') {
    if (salaAtiva) return agendarReconexao(3000);
    return voltarInicio('O outro aparelho não respondeu. Confira o código e, se não der certo, atualize o Ponte nos dois aparelhos.');
  }
  if (r.modo === 'pin') {
    if (r.motivo === 'bloqueado') return voltarInicio('Esse código parou de valer depois de 3 tentativas erradas. Peça um código novo.');
    // o aparelho não tem como saber se foi erro de digitação ou alguém no meio do caminho.
    // Mas errar 2 vezes com os mesmos 6 números (que a pessoa acabou de conferir) quase nunca é digitação.
    const tentado = codigo + pinSala, repetiu = ultimoCodigoErrado === tentado;
    ultimoCodigoErrado = tentado;
    return voltarInicio(repetiu
      ? 'Não conectou, mesmo com o código conferido. Alguém pode estar interferindo na conexão. Peça um código novo ou tente em outra rede (por exemplo, os dados móveis).'
      : 'Os 3 últimos números não conferem. Confira o código e tente de novo.');
  }
  voltarInicio(salaPar ? 'Não consegui confirmar que é o mesmo aparelho de "' + salaPar.nome + '". Por segurança, não conectei.' : 'Não consegui confirmar o outro aparelho. Por segurança, a sala foi fechada.');
}

let ultimoCodigoErrado = ''; // convidado: últimos 6 números que não conferiram

function avisoErroCodigo() {
  let li = $('avisoErro');
  if (!li) {
    li = document.createElement('li'); li.className = 'pedido'; li.id = 'avisoErro';
    li.innerHTML = '<span class="nm"></span>';
    $('pedidos').appendChild(li);
  }
  li.querySelector('.nm').textContent = errosPin >= MAX_ERROS_PIN
    ? 'Alguém errou o código 3 vezes. O código parou de valer.'
    : 'Alguém tentou entrar com o código errado (' + errosPin + ' de ' + MAX_ERROS_PIN + ').';
  clearTimeout(li._some); li._some = setTimeout(() => li.remove(), 60000);
}

function avisoVersaoAntiga() {
  if ($('avisoAntigo')) return;
  const li = document.createElement('li'); li.className = 'pedido'; li.id = 'avisoAntigo';
  li.innerHTML = '<span class="nm"></span>';
  li.querySelector('.nm').textContent = 'Um aparelho com o Ponte desatualizado tentou entrar. Atualize o app nele.';
  $('pedidos').appendChild(li);
  setTimeout(() => li.remove(), 15000);
}

function aceitar(c) {
  tirarPedido(c);
  $('avisoErro')?.remove(); // o aparelho certo entrou: o aviso de código errado não serve mais
  c._aceito = true;
  const velhas = conns.filter((o) => c._id && o._id === c._id); // conexão antiga do mesmo aparelho, que caiu
  conns = conns.filter((o) => !velhas.includes(o)).concat(c);
  for (const o of velhas) try { o.close(); } catch {}
  c.send({ t: 'aceito', nome: MEU_NOME, chave: chaveSala, ap: APARELHO });
  saiuDeVez = false; atividade(); pararChamado();
  conectado();
  trocarChaveDoPar(c);
}

// Caiu no meio de um envio: marca o que ficou pela metade (é só mandar de novo)
function interromperTransferencias() {
  for (const id in recebendo) {
    const r = recebendo[id]; r.erro = true;
    if (r.w) { r.w.abort().catch(() => {}); r.w = null; }
    delete recebendo[id];
    const it = itens.find((i) => i.id === id); if (it) { it.erro = 'interrompido, mande de novo'; renderItem(it); }
  }
  for (const it of itens) if (it.mine && it.kind === 'file' && !it.entregue && !it.erro) { it.erro = 'interrompido, mande de novo'; renderItem(it); }
}

function pedirAprovacao(c) {
  const li = document.createElement('li'); li.className = 'pedido'; c._pedido = li;
  li.innerHTML = '<span class="nm"></span><div class="row"><button class="pri">Aceitar</button><button>Recusar</button></div>';
  li.querySelector('.nm').textContent = c._nome + ' quer entrar';
  const [ok, nao] = li.querySelectorAll('button');
  ok.onclick = () => aceitar(c);
  nao.onclick = () => { tirarPedido(c); try { c.send({ t: 'recusado' }); } catch {} setTimeout(() => c.close(), 300); };
  $('pedidos').appendChild(li);
  if (navigator.vibrate) navigator.vibrate(60);
}
function tirarPedido(c) { if (c._pedido) { c._pedido.remove(); c._pedido = null; } }

// Ao conectar: some o código, e se veio algo compartilhado do celular, envia sozinho
let autoEnviar = false;
function conectado() {
  $('caixaEspera').classList.add('hidden');
  atualizarStatusConectado();
  manterTelaAcesa();
  if (autoEnviar) { autoEnviar = false; enviar(); }
  else if (!itens.length) $('vazio').classList.remove('hidden');
}

function atualizarStatusConectado() {
  const abertas = conns.filter((c) => c.open);
  if (abertas.length) { desdeQueda = 0; conferirQueda(); }
  // "Salvar conexão" só aparece com exatamente dois aparelhos; se os dois já têm conexão salva, mostra o nome dela
  const jaSalva = abertas.length === 1 && (salaPar || pares.find((p) => p.outro && p.outro === abertas[0]._ap));
  $('btSalvar').classList.toggle('hidden', abertas.length !== 1);
  $('btSalvar').disabled = !!jaSalva;
  $('btSalvar').textContent = jaSalva ? '✓ ' + jaSalva.nome : 'Salvar conexão';
  if (abertas.length !== 1 || jaSalva) $('formSalvar').classList.add('hidden');
  $('cadeado').classList.toggle('hidden', !abertas.length);
  $('txtCadeado').textContent = abertas.some((c) => c.viaServidor) ? 'Criptografado · via retransmissor' : 'Criptografado · direto';
  if (abertas.length) setStatus('Conectado com ' + [...new Set(abertas.map((c) => c._nome))].join(', ') + ' · ' + codigoVisivel(), 'on');
  else if (souHost) { setStatus(saiuDeVez ? 'O outro aparelho saiu. Código: ' + codigoVisivel() : tChamado ? textoEspera() : 'Esperando o outro aparelho… Código: ' + codigoVisivel(), 'off'); $('txtCodigo').textContent = codigoVisivel(); $('caixaEspera').classList.remove('hidden'); }
  else setStatus(salaAtiva ? 'Reconectando…' : 'Desconectado da sala', 'off');
}

function enviarPara(msg, exceto) { for (const c of conns) if (c !== exceto && c.open) c.send(msg); }

async function esperarBuffer() {
  // controle de fluxo: não enche a memória do canal com arquivo grande
  while (conns.some((c) => c.open && ((c.dataChannel && c.dataChannel.bufferedAmount > 2 * 1048576) || (c.bufferSize || 0) > 16))) await sleep(15);
}

// ---------- arquivos grandes direto no disco (OPFS) ----------
// Arquivo grande recebido vai pedaço por pedaço para uma área privada do navegador,
// em vez de ficar inteiro na memória (o que faria o celular fechar a Ponte).
// Só esta aba enxerga; tudo é apagado ao fechar a sala (ou ao abrir a Ponte de novo, se ela foi fechada à força).
const DISCO_A_PARTIR = 16 * 1048576;
const SESSAO = uid();
const temDisco = !!(navigator.storage && navigator.storage.getDirectory && window.FileSystemFileHandle && 'createWritable' in FileSystemFileHandle.prototype);
let pastaSessao = null;
// cada aba segura um "cadeado" enquanto está aberta: pasta sem dono é de aba que já fechou
if (navigator.locks) navigator.locks.request('ponte-' + SESSAO, () => new Promise(() => {}));

async function pastaRecebendo() { return (await navigator.storage.getDirectory()).getDirectoryHandle('recebendo', { create: true }); }
async function minhaPasta() {
  if (!pastaSessao) pastaSessao = (await pastaRecebendo()).getDirectoryHandle(SESSAO, { create: true });
  return pastaSessao;
}

function abrirNoDisco(r, id) {
  if (!temDisco) return;
  r.fila = (async () => {
    r.fh = await (await minhaPasta()).getFileHandle(id, { create: true });
    r.w = await r.fh.createWritable();
  })().catch((e) => { console.warn('sem disco, usando memória', e); r.w = null; });
}

function falhaDisco(c, r, id, e) {
  if (r.erro) return;
  console.warn('disco', e);
  r.erro = e; r.parts = [];
  if (r.w) { r.w.abort().catch(() => {}); r.w = null; }
  const it = itens.find((i) => i.id === id);
  if (it) { it.erro = e && e.name === 'QuotaExceededError' ? 'sem espaço no aparelho' : 'erro ao salvar'; renderItem(it); }
  try { c.send({ t: 'falhou', id }); } catch {}
}

async function limparMinhaPasta() {
  for (const id in recebendo) { const r = recebendo[id]; if (r.w) r.w.abort().catch(() => {}); delete recebendo[id]; }
  if (!temDisco || !pastaSessao) return;
  pastaSessao = null;
  try { await (await pastaRecebendo()).removeEntry(SESSAO, { recursive: true }); } catch (e) { console.warn(e); }
}

// Ao abrir: apaga o que sobrou de abas que fecharam no meio de um recebimento
(async () => {
  if (!temDisco) return;
  try {
    const vivos = new Set(navigator.locks ? (await navigator.locks.query()).held.map((l) => l.name) : []);
    const pasta = await pastaRecebendo();
    for await (const nome of pasta.keys()) {
      if (nome !== SESSAO && !vivos.has('ponte-' + nome)) await pasta.removeEntry(nome, { recursive: true }).catch(() => {});
    }
  } catch (e) { console.warn(e); }
})();

// ---------- conexões salvas ----------
// Salva só "quem é o outro aparelho" (nada do que foi enviado). Cada aparelho tem uma caixa de chamados
// no retransmissor: tocar numa conexão salva abre uma sala e chama o outro aparelho, que só toca em Entrar.
// A chave da conexão salva fica só nos dois aparelhos: o chamado leva uma etiqueta feita com ela (não a chave),
// e na sala ela é a prova do pake.js de que é o mesmo aparelho de sempre.
// Conexões salvas antes da versão 19 tiveram a chave passando pelo retransmissor: são trocadas por uma
// chave nova na primeira conexão (par-nova). Durante a troca, cada lado aceita também a chave pendente/antiga.
const APARELHO = localStorage.getItem('ponte-aparelho') || (() => { const v = (uid() + uid()).replace(/[^a-z0-9]/g, '').slice(0, 32); localStorage.setItem('ponte-aparelho', v); return v; })();
const SEGREDO_AP = localStorage.getItem('ponte-aparelho-chave') || (() => { const v = uid() + uid(); localStorage.setItem('ponte-aparelho-chave', v); return v; })();
let pares = (() => { try { return JSON.parse(localStorage.getItem('ponte-pares') || '[]'); } catch { return []; } })();
let salaPar = null;       // conexão salva desta sala (se veio de uma)
let parPendente = null;   // salvando: esperando o outro aparelho confirmar
let tChamado = null, wsCaixa = null;
let rotacaoFeita = false; // anfitrião: já pediu a troca da chave da conexão salva nesta sala
const ignorados = {};     // par -> até quando ignorar chamados ("Agora não")

function textoEspera() { return salaPar && tChamado ? 'Chamando ' + salaPar.nome + '…' : 'Esperando o outro aparelho…'; }

function gravarPares() { localStorage.setItem('ponte-pares', JSON.stringify(pares)); renderSalvas(); ligarCaixa(); }

function renderSalvas() {
  $('caixaSalvas').classList.toggle('hidden', !pares.length);
  const ul = $('listaSalvas'); ul.innerHTML = '';
  for (const p of pares) {
    const li = document.createElement('li');
    li.innerHTML = '<button class="nm"></button><button class="tira" title="Apagar" aria-label="Apagar">×</button>';
    const [nm, tira] = li.querySelectorAll('button');
    nm.textContent = p.nome;
    nm.onclick = () => { $('popSalvas').classList.add('hidden'); criarSala(p); };
    tira.onclick = (e) => {
      e.stopPropagation();
      if (!confirm('Apagar a conexão "' + p.nome + '"?')) return;
      pares = pares.filter((x) => x !== p); gravarPares();
    };
    ul.appendChild(li);
  }
  if (!pares.length) $('popSalvas').classList.add('hidden');
}
$('btSalvas').onclick = (e) => { e.stopPropagation(); $('popSalvas').classList.toggle('hidden'); $('pop').classList.add('hidden'); };
$('popSalvas').onclick = (e) => e.stopPropagation();
document.addEventListener('click', () => $('popSalvas').classList.add('hidden'));

// Na sala: salvar a conexão com o outro aparelho
$('btSalvar').onclick = () => {
  const outro = conns.find((c) => c.open);
  const curto = (n) => n.split(' · ')[0]; // só o aparelho, sem o navegador
  $('inNomePar').value = (curto(MEU_NOME) + '-' + curto((outro && outro._nome) || 'outro')).toLowerCase();
  $('formSalvar').classList.remove('hidden'); $('inNomePar').focus(); $('inNomePar').select();
};
$('inNomePar').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btConfirmarSalvar').click(); });
$('btConfirmarSalvar').onclick = () => {
  const c = conns.find((x) => x.open); const nome = $('inNomePar').value.trim().slice(0, 40);
  if (!c || !nome) return;
  parPendente = { id: uid(), nome, chave: uid() + uid(), v: 2 };
  c.send({ t: 'par', par: parPendente, de: APARELHO });
  $('btConfirmarSalvar').textContent = 'Salvando…';
};
function guardarPar(p) {
  pares = pares.filter((x) => x.outro !== p.outro && x.id !== p.id); // um par por aparelho
  pares.unshift(p); gravarPares();
  salaPar = p;
  $('formSalvar').classList.add('hidden'); $('btConfirmarSalvar').textContent = 'Salvar';
  atualizarStatusConectado();
  setStatus('Conexão salva: ' + p.nome, 'on'); setTimeout(atualizarStatusConectado, 2500);
}
function parRecebido(c, m) {
  if (!m.par || !m.de) return;
  guardarPar({ id: m.par.id, nome: String(m.par.nome).slice(0, 40), chave: String(m.par.chave), outro: m.de, v: 2 });
  c.send({ t: 'par-ok', id: m.par.id, de: APARELHO });
}
function parConfirmado(m) {
  if (!parPendente || parPendente.id !== m.id || !m.de) return;
  const p = { ...parPendente, outro: m.de }; parPendente = null;
  guardarPar(p);
}

// Troca a chave de uma conexão salva antiga (quem abriu a sala pede; o outro confirma)
function trocarChaveDoPar(c) {
  const p = salaPar;
  if (!souHost || !p || p.v === 2 || rotacaoFeita || c._modo !== 'sala') return;
  rotacaoFeita = true;
  p.pendente = uid() + uid(); gravarPares();
  try { c.send({ t: 'par-nova', id: p.id, chave: p.pendente }); } catch {}
}
function parNovaRecebida(c, m) {
  const p = pares.find((x) => x.id === m.id); if (!p || !m.chave) return;
  p.antiga = chaveSala || p.chave; p.chave = String(m.chave); p.v = 2; delete p.pendente; gravarPares();
  try { c.send({ t: 'par-nova-ok', id: p.id }); } catch {}
}
function parNovaConfirmada(m) {
  const p = pares.find((x) => x.id === m.id); if (!p || !p.pendente) return;
  p.chave = p.pendente; p.v = 2; delete p.pendente; delete p.antiga; gravarPares();
}
// Qual chave o outro aparelho usou no chamado (a etiqueta foi feita com a chave principal dele)
async function chaveDoChamado(p, x) {
  const texto = [p.id, x.codigo, x.quando, x.de].join('|');
  for (const qual of ['chave', 'pendente', 'antiga']) {
    if (!p[qual] || !(await Pake.conferirEtiqueta(p[qual], texto, x.tag))) continue;
    if (qual === 'pendente') { p.chave = p.pendente; p.v = 2; delete p.pendente; delete p.antiga; gravarPares(); }
    else if (qual === 'chave' && p.antiga) { delete p.antiga; gravarPares(); }
    return qual === 'pendente' ? p.chave : p[qual];
  }
  return null;
}

// Caixa de chamados deste aparelho (só fica ligada se houver conexão salva)
function ligarCaixa() {
  if (!pares.length) { if (wsCaixa) { wsCaixa._fim = true; try { wsCaixa.close(); } catch {} wsCaixa = null; } return; }
  if (wsCaixa && wsCaixa.readyState <= 1) return;
  const ws = wsCaixa = new WebSocket(SERVIDOR + 'ap-' + APARELHO + '?' + new URLSearchParams({ papel: 'host', chave: SEGREDO_AP }));
  ws._ping = setInterval(() => { if (ws.readyState === 1) ws.send('ping'); }, 30000);
  ws.onopen = () => { ws._abriu = true; };
  ws.onmessage = async (e) => {
    if (typeof e.data !== 'string' || e.data === 'pong') return;
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.t !== 'entrou') return;
    try { ws.send(JSON.stringify({ t: 'expulsar', id: m.id })); } catch {} // chamado entregue
    let x; try { x = JSON.parse(m.extra); } catch { return; }
    const p = x && pares.find((q) => q.id === x.par);
    if (!p || !/^\d{3}$/.test(x.codigo) || typeof x.tag !== 'string' || !(Math.abs(Date.now() - x.quando) < 10 * 60 * 1000)) return;
    const chave = await chaveDoChamado(p, x);
    if (chave) chamadoRecebido(p, x, chave);
  };
  ws.onclose = (e) => {
    clearInterval(ws._ping);
    if (ws._fim || wsCaixa !== ws) return;
    wsCaixa = null;
    if (e.code === 4005) return; // outra aba deste aparelho assumiu a caixa; volta quando esta aba aparecer
    setTimeout(ligarCaixa, ws._abriu ? 2000 : 10000);
  };
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') ligarCaixa(); });

// Quem chama: a cada 3 s avisa a caixa do outro aparelho até ele entrar
function iniciarChamado() {
  pararChamado();
  const p = salaPar;
  const chamar = async () => {
    if (salaPar !== p || !salaAtiva || conns.some((c) => c.open)) return pararChamado();
    const quando = Date.now();
    const tag = await Pake.etiqueta(chaveSala, [p.id, codigo, quando, APARELHO].join('|'));
    if (salaPar !== p || !salaAtiva) return;
    const extra = JSON.stringify({ par: p.id, codigo, quando, de: APARELHO, nome: MEU_NOME, tag });
    const ws = new WebSocket(SERVIDOR + 'ap-' + p.outro + '?' + new URLSearchParams({ papel: 'guest', nome: MEU_NOME, extra }));
    ws.onmessage = (e) => { if (e.data === '{"t":"sem-host"}' && !conns.length) setStatus('Chamando ' + p.nome + '… (abra a Ponte no outro aparelho)'); };
    setTimeout(() => { try { ws.close(); } catch {} }, 4000);
  };
  tChamado = setInterval(chamar, 3000); chamar();
  setStatus(textoEspera());
}
function pararChamado() { if (tChamado) { clearInterval(tChamado); tChamado = null; } }

// Quem recebe: aviso no início com "Entrar"
function chamadoRecebido(p, x, chave) {
  // os dois tocaram na conexão ao mesmo tempo: um entra na sala do outro (decide pelo id do aparelho)
  if (naSala) {
    if (salaPar && salaPar.id === p.id && souHost && !conns.some((c) => c.open) && APARELHO > x.de) { voltarInicio(''); setTimeout(() => entrarSala(x.codigo, p, chave), 200); }
    return;
  }
  if ((ignorados[p.id] || 0) > Date.now()) return;
  let li = $('chamado-' + p.id);
  if (!li) {
    li = document.createElement('li'); li.className = 'pedido'; li.id = 'chamado-' + p.id;
    li.innerHTML = '<span class="nm"></span><div class="row"><button class="pri">Entrar</button><button>Agora não</button></div>';
    const [ok, nao] = li.querySelectorAll('button');
    ok.onclick = () => { li.remove(); entrarSala(li._codigo, p, li._chave); };
    nao.onclick = () => { li.remove(); ignorados[p.id] = Date.now() + 60000; };
    $('chamados').appendChild(li);
    if (navigator.vibrate) navigator.vibrate([60, 80, 60]);
  }
  li.querySelector('.nm').textContent = x.nome + ' está chamando · ' + p.nome;
  li._codigo = x.codigo; li._chave = chave;
  clearTimeout(li._some); li._some = setTimeout(() => li.remove(), 8000); // o outro desistiu
}

renderSalvas();
ligarCaixa();

// ---------- receber ----------
function receber(c, m) {
  if (!m || !m.t) return;
  // a prova de identidade vem antes de tudo; sem ela, nada mais é aceito desta conexão
  if (String(m.t).startsWith('_pake')) { if (c._pake) c._pake.receber(m); else (c._antes = c._antes || []).push(m); return; }
  if (!c._autenticado) return;
  c._visto = Date.now();
  if (m.t === 'ping') { try { c.send({ t: 'pong' }); } catch {} return; }
  if (m.t === 'pong') { c._temPong = true; return; }
  if (!souHost && !c._aceito) {
    if (m.t === 'aceito') {
      clearTimeout(tReconectar); tReconectar = null;
      c._aceito = true; c._nome = m.nome || c._nome; c._ap = m.ap;
      if (m.chave) chaveSala = m.chave;
      try { c.send({ t: 'ap', ap: APARELHO }); } catch {} // pro anfitrião saber se esta conexão já está salva
      conns.push(c); ativarSala(); atividade(); conectado();
      // entrou pelo servidor (mais lento): de vez em quando tenta voltar pro caminho direto
      if (c.viaServidor) for (const ms of [8000, 30000, 90000]) setTimeout(tentarDireta, ms);
    }
    else if (m.t === 'recusado') voltarInicio('O outro aparelho recusou a entrada.');
    return;
  }
  if (souHost && !c._aceito) return; // ignora quem ainda não foi aceito
  if (m.t === 'ap') { c._ap = m.ap; return atualizarStatusConectado(); }
  if (m.t === 'par') return parRecebido(c, m);
  if (m.t === 'par-ok') return parConfirmado(m);
  if (m.t === 'par-nova') return parNovaRecebida(c, m);
  if (m.t === 'par-nova-ok') return parNovaConfirmada(m);
  if (souHost && m.t !== 'hello' && m.t !== 'bye' && m.t !== 'ack') enviarPara(m, c); // host repassa p/ outros (sala com 3+)
  if (m.t === 'text' || m.t === 'file-start' || m.t === 'chunk' || m.t === 'file-end') atividade();
  switch (m.t) {
    case 'hello': c._nome = m.nome; atualizarStatusConectado(); break;
    case 'bye':
      // o outro escolheu "Sair e fechar a sala": fecha para todos, seja quem for que gerou o código
      return fecharSala('A sala foi fechada no outro aparelho.');
    case 'fechou': return fecharSala('A sala foi fechada no outro aparelho.');
    case 'text': addItem({ ...m.item, mine: false, done: true }); break;
    case 'file-start': {
      const r = recebendo[m.item.id] = { parts: [], got: 0 };
      addItem({ ...m.item, mine: false, progress: 0 });
      if (m.item.size >= DISCO_A_PARTIR) abrirNoDisco(r, m.item.id);
      break;
    }
    case 'chunk': {
      const r = recebendo[m.id]; if (!r || r.erro) return;
      const data = m.data instanceof ArrayBuffer ? m.data : m.data.buffer ? m.data.buffer.slice(m.data.byteOffset, m.data.byteOffset + m.data.byteLength) : m.data;
      r.got += data.byteLength;
      if (r.fila) r.fila = r.fila.then(() => (r.erro ? null : r.w ? r.w.write(data) : r.parts.push(data))).catch((e) => falhaDisco(c, r, m.id, e));
      else r.parts.push(data);
      const it = itens.find((i) => i.id === m.id); if (it) { it.progress = it.size ? r.got / it.size : 1; atualizarProgresso(it); }
      break;
    }
    case 'file-end': {
      const r = recebendo[m.id]; const it = itens.find((i) => i.id === m.id); if (!r || !it) return;
      const pronto = (blob) => {
        delete recebendo[m.id];
        it.blob = blob; it.done = true; it.progress = 1; renderItem(it);
        c.send({ t: 'ack', id: m.id });
      };
      if (!r.fila) { pronto(new Blob(r.parts, { type: it.mime || 'application/octet-stream' })); break; }
      r.fila.then(async () => {
        if (r.erro) return;
        if (!r.w) return pronto(new Blob(r.parts, { type: it.mime || 'application/octet-stream' }));
        await r.w.close(); r.w = null;
        pronto(await r.fh.getFile());
      }).catch((e) => falhaDisco(c, r, m.id, e));
      break;
    }
    case 'ack': { const it = itens.find((i) => i.id === m.id); if (it) { it.entregue = true; renderItem(it); } break; }
    case 'falhou': { const it = itens.find((i) => i.id === m.id && i.mine); if (it) { it.erro = 'não coube no outro aparelho'; renderItem(it); } break; }
  }
}

// ---------- enviar ----------
// Arquivos escolhidos ficam separados aqui até tocar em Enviar (dá pra escrever uma descrição antes)
let selecionados = [];
$('btArquivo').onclick = () => $('fileIn').click();
$('fileIn').onchange = (e) => { selecionar(e.target.files); e.target.value = ''; };
$('btTexto').onclick = enviar;
$('inTexto').addEventListener('keydown', (e) => { if (e.key === 'Enter') enviar(); });

function selecionar(files) {
  if (!files || !files.length) return;
  selecionados.push(...files);
  renderSelecao();
  $('inTexto').focus();
}

function renderSelecao() {
  const ul = $('selecao'); ul.innerHTML = '';
  ul.classList.toggle('hidden', !selecionados.length);
  $('inTexto').placeholder = selecionados.length ? 'Descrição (opcional)' : 'Texto ou link';
  $('btTexto').classList.toggle('pri', !!selecionados.length);
  selecionados.forEach((f, idx) => {
    const li = document.createElement('li');
    li.innerHTML = '<span class="ico"></span><span class="nm"></span><span class="tm"></span><button title="Remover" aria-label="Remover">×</button>';
    li.querySelector('.ico').textContent = icone(f.type || '', f.name);
    li.querySelector('.nm').textContent = f.name;
    li.querySelector('.tm').textContent = fmtTam(f.size);
    li.querySelector('button').onclick = () => { selecionados.splice(idx, 1); renderSelecao(); };
    ul.appendChild(li);
  });
}

function enviar() {
  if (!selecionados.length) return enviarTexto();
  if (semConexao()) return;
  const desc = $('inTexto').value.trim();
  selecionados.forEach((f, idx) => enfileirarArquivo(f, idx === 0 ? desc : ''));
  selecionados = []; $('inTexto').value = ''; renderSelecao();
}

function semConexao() { if (!conns.some((c) => c.open)) { alert('Ainda não tem outro aparelho na sala.'); return true; } return false; }

function enviarTexto() {
  const text = $('inTexto').value.trim(); if (!text || semConexao()) return;
  const item = { id: uid(), kind: 'text', text, from: MEU_NOME, time: Date.now() };
  enviarPara({ t: 'text', item }); atividade();
  addItem({ ...item, mine: true, done: true });
  $('inTexto').value = '';
}

function enfileirarArquivo(file, desc) {
  const item = { id: uid(), kind: 'file', name: file.name, size: file.size, mime: file.type, desc: desc || '', from: MEU_NOME, time: Date.now() };
  addItem({ ...item, mine: true, blob: file, progress: 0, done: false, naFila: true });
  filaEnvio = filaEnvio.then(() => enviarArquivo(file, item)).catch((e) => console.error(e));
}

async function enviarArquivo(file, item) {
  const it = itens.find((i) => i.id === item.id); if (it) { it.naFila = false; renderItem(it); }
  const caiu = () => { if (conns.some((c) => c.open)) return false; if (it && !it.erro) { it.erro = 'interrompido, mande de novo'; renderItem(it); } return true; };
  if (caiu()) return;
  enviarPara({ t: 'file-start', item });
  for (let off = 0; off < file.size; off += CHUNK) {
    const data = await file.slice(off, off + CHUNK).arrayBuffer();
    await esperarBuffer();
    if (caiu()) return;
    atividade();
    enviarPara({ t: 'chunk', id: item.id, data });
    if (it) { it.progress = Math.min(1, (off + data.byteLength) / file.size); atualizarProgresso(it); }
  }
  await esperarBuffer();
  enviarPara({ t: 'file-end', id: item.id });
  if (it) { it.done = true; it.progress = 1; renderItem(it); }
}

// arrastar e soltar (no PC) e colar
document.addEventListener('dragover', (e) => { if ($('vSala').classList.contains('hidden')) return; e.preventDefault(); document.documentElement.classList.add('drop'); });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.documentElement.classList.remove('drop'); });
document.addEventListener('drop', (e) => { document.documentElement.classList.remove('drop'); if ($('vSala').classList.contains('hidden')) return; e.preventDefault(); selecionar(e.dataTransfer.files); });
document.addEventListener('paste', (e) => {
  if ($('vSala').classList.contains('hidden') || !e.clipboardData.files.length) return;
  e.preventDefault(); selecionar(e.clipboardData.files);
});

// ---------- renderização ----------
function addItem(it) {
  itens.push(it); $('vazio').classList.add('hidden');
  const li = document.createElement('li'); li.id = 'it-' + it.id;
  $('itens').appendChild(li); renderItem(it, li);
  li.scrollIntoView({ behavior: 'smooth', block: 'end' });
}

function linkify(el, text) {
  const partes = text.split(/(https?:\/\/[^\s]+)/g);
  for (const p of partes) {
    if (/^https?:\/\//.test(p)) { const a = document.createElement('a'); a.href = p; a.textContent = p; a.target = '_blank'; a.rel = 'noopener noreferrer'; el.appendChild(a); }
    else el.appendChild(document.createTextNode(p));
  }
}

function montarItem(it, li, aoVivo) {
  li.className = 'item' + (it.mine ? ' meu' : '');
  li.innerHTML = '';
  const de = document.createElement('div');
  de.className = 'de rotulo'; de.textContent = (it.mine ? 'Você' : it.from) + ' · ' + fmtHora(it.time);
  li.appendChild(de);

  if (it.kind === 'text') {
    const t = document.createElement('div'); t.className = 'txt'; linkify(t, it.text); li.appendChild(t);
    const ac = document.createElement('div'); ac.className = 'acoes';
    const cp = document.createElement('button'); cp.textContent = 'Copiar';
    cp.onclick = async () => { try { await navigator.clipboard.writeText(it.text); cp.textContent = 'Copiado'; } catch { cp.textContent = 'Não deu'; } setTimeout(() => (cp.textContent = 'Copiar'), 1500); };
    ac.appendChild(cp); li.appendChild(ac);
    return;
  }

  if (it.blob && it.done && !it.url) it.url = URL.createObjectURL(it.blob);
  if (it.url && /^image\//.test(it.mime)) { const im = document.createElement('img'); im.onerror = () => im.remove(); im.src = it.url; im.alt = it.name; li.appendChild(im); }
  else if (it.url && /^video\//.test(it.mime)) { const v = document.createElement('video'); v.src = it.url; v.controls = true; v.playsInline = true; v.preload = 'metadata'; li.appendChild(v); }

  const arq = document.createElement('div'); arq.className = 'arq';
  arq.innerHTML = '<span class="ico"></span><div><div class="nm"></div><div class="tm"></div></div>';
  arq.querySelector('.ico').textContent = icone(it.mime || '', it.name);
  arq.querySelector('.nm').textContent = it.name;
  let estado = fmtTam(it.size);
  if (aoVivo) {
    if (it.erro) estado += ' · ' + it.erro;
    else if (it.mine) estado += it.entregue ? ' · entregue' : it.naFila ? ' · na fila' : it.done ? ' · finalizando…' : ' · enviando ' + Math.round((it.progress || 0) * 100) + '%';
    else if (!it.done) estado += ' · recebendo ' + Math.round((it.progress || 0) * 100) + '%';
  }
  arq.querySelector('.tm').textContent = estado;
  li.appendChild(arq);
  if (it.desc) { const d = document.createElement('div'); d.className = 'txt desc'; linkify(d, it.desc); li.appendChild(d); }

  if (aoVivo && !it.erro && !(it.mine ? it.entregue : it.done)) {
    const bar = document.createElement('div'); bar.className = 'bar'; bar.innerHTML = '<i></i>';
    bar.firstChild.style.width = Math.round((it.progress || 0) * 100) + '%'; li.appendChild(bar);
  }
  if (it.url) {
    const ac = document.createElement('div'); ac.className = 'acoes';
    const a = document.createElement('a'); a.href = it.url; a.download = it.name; a.textContent = 'Baixar';
    ac.appendChild(a); li.appendChild(ac);
  }
}

function renderItem(it, li) { li = li || $('it-' + it.id); if (li) montarItem(it, li, true); }
let rafPend = new Set();
function atualizarProgresso(it) {
  if (rafPend.has(it.id)) return; rafPend.add(it.id);
  requestAnimationFrame(() => { rafPend.delete(it.id); renderItem(it); });
}

// ---------- fechar sala ----------

window.addEventListener('beforeunload', (e) => { if (naSala && itens.length) { e.preventDefault(); e.returnValue = ''; } });


// Sair: deixar a sala aberta (volta pelo botão no início) ou fechar e apagar tudo
$('btFechar').onclick = (e) => { e.stopPropagation(); $('popSair').classList.toggle('hidden'); };
$('popSair').onclick = (e) => e.stopPropagation();
document.addEventListener('click', () => $('popSair').classList.add('hidden'));
$('btDeixarAberta').onclick = () => { $('popSair').classList.add('hidden'); mostrar('vInicio'); };
$('btFecharSala').onclick = () => { $('popSair').classList.add('hidden'); fecharSala(''); };

// O app foi fechado (ou o celular matou ele) com a sala aberta: ao abrir de novo, volta pra mesma sala
// (também quando abre pelo "Compartilhar": o que veio compartilhado vai pra sala que estava aberta)
const voltouPraSala = (async () => {
  let s = null;
  try { s = JSON.parse(localStorage.getItem('ponte-sala') || 'null'); } catch {}
  if (!s || !s.codigo || Date.now() - s.ultima > INATIVIDADE) { localStorage.removeItem('ponte-sala'); return false; }
  if (navigator.locks && (await navigator.locks.query()).held.some((l) => l.name === 'ponte-sala')) return false; // já aberta em outra aba
  if (salaAtiva || naSala) return false;
  souHost = !!s.souHost; codigo = s.codigo; chaveSala = s.chave; meuId = s.id || meuId; ultimaAtividade = s.ultima;
  pinSala = s.pin || (souHost ? gerarPin() : ''); fichaSala = s.ficha || uid() + uid(); errosPin = 0;
  entrarNaTelaDaSala();
  ativarSala();
  ultimaAtividade = s.ultima; // ativarSala marcou atividade agora; mantém a contagem dos 20 min de antes
  if (souHost) { $('txtCodigo').textContent = codigoVisivel(); setStatus('Reabrindo a sala…'); peerFalhou = false; conectarAnfitriao(0); }
  else { $('caixaEspera').classList.add('hidden'); setStatus('Reconectando…', 'off'); desdeQueda = Date.now(); conectarConvidado(codigo); }
  return true;
})();
// Compartilhado pelo menu "Compartilhar" do celular (app instalado): fotos, vídeos, arquivos, links.
// Se havia sala aberta, volta pra ela; senão cria uma. Quando o outro aparelho conectar, envia sozinho.
(async () => {
  const q = new URLSearchParams(location.search);
  let txt = [q.get('title'), q.get('text'), q.get('url')].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join('\n').trim();
  const files = [];
  if (q.has('compartilhado') && 'caches' in window) {
    try {
      const base = new URL('./', location.href).href;
      const cache = await caches.open('ponte-compartilhado');
      const meta = await cache.match(base + 'compartilhado/meta');
      if (meta) {
        const m = await meta.json();
        txt = m.texto || txt;
        for (let i = 0; i < m.arquivos.length; i++) {
          const r = await cache.match(base + 'compartilhado/' + i);
          if (r) files.push(new File([await r.blob()], m.arquivos[i].nome, { type: m.arquivos[i].tipo }));
        }
      }
    } catch (e) { console.warn(e); }
    caches.delete('ponte-compartilhado');
  }
  if (!txt && !files.length) return;
  history.replaceState(null, '', location.pathname);
  if (!(await voltouPraSala)) criarSala();
  autoEnviar = true;
  $('inTexto').value = txt;
  if (files.length) selecionar(files);
  if (conns.some((c) => c.open)) { autoEnviar = false; enviar(); } // a sala já reconectou antes: envia agora
})();

// Logo redonda: só aparece no navegador (some quando já está instalado como app)
(() => {
  const instalado = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (instalado) return;
  let pedido = null; // evento do Chrome/Edge que abre a janela "Instalar app"
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); pedido = e; });
  window.addEventListener('appinstalled', () => $('instalar').classList.add('hidden'));
  $('instalar').classList.remove('hidden');

  const pop = $('pop');
  $('btLogo').onclick = (e) => { e.stopPropagation(); pop.classList.toggle('hidden'); $('dica').classList.add('hidden'); };
  pop.onclick = (e) => e.stopPropagation();
  document.addEventListener('click', () => pop.classList.add('hidden'));

  $('btInstalar').onclick = async () => {
    if (pedido) {
      pedido.prompt();
      const { outcome } = await pedido.userChoice; pedido = null;
      if (outcome === 'accepted') $('instalar').classList.add('hidden');
      pop.classList.add('hidden');
      return;
    }
    // Navegador sem botão automático: explica o caminho manual
    const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    $('dica').innerHTML = ios
      ? 'Toque em <b>Compartilhar</b> e depois em <b>Adicionar à Tela de Início</b>.'
      : ehCelular
        ? 'Toque nos <b>⋮</b> do navegador e depois em <b>Instalar app</b>.'
        : 'Clique no ícone de <b>instalar</b> na barra de endereço, ou em <b>⋮</b> → <b>Instalar Ponte</b>.';
    $('dica').classList.remove('hidden');
  };
})();

// Atualizar (só no app instalado; no navegador é só recarregar a página):
// apaga a cópia guardada do app e recarrega já com a versão mais nova publicada
if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) $('btAtualizar').classList.remove('hidden');
$('btAtualizar').onclick = async () => {
  $('btAtualizar').textContent = 'Atualizando…';
  try {
    const r = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (r) await r.update().catch(() => {});
    if ('caches' in window) for (const k of await caches.keys()) if (k.startsWith('ponte-v')) await caches.delete(k);
  } catch {}
  location.reload();
};

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const jaTinha = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then((r) => r.update()).catch(() => {});
  // Versão nova publicada: recarrega sozinho, mas só se não estiver no meio de uma sala
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (jaTinha && !naSala) location.reload();
  });
}
