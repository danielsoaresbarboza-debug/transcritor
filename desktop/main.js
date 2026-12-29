'use strict';
// Transcritor para PC: a mesma interface do app Android, com uma "ponte" que faz o papel do Java.
const { app, BaseWindow, WebContentsView, protocol, net, session, ipcMain, clipboard, shell, Notification, powerSaveBlocker, Menu, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

const WEB = path.join(__dirname, 'web');
const ORIGEM = 'app://local';
const IG = 'https://www.instagram.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + process.versions.chrome + ' Safari/537.36';

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } },
]);

let janela, vApp, vIg, igSessao, igVisivel = false, logadoCache = false, bloqueioTela = null;
const gancho = fs.readFileSync(path.join(WEB, 'ig-hook.js'), 'utf8');

// ---------- utilidades ----------
const pastaSaida = (sub) => {
  const p = path.join(app.getPath('downloads'), 'Transcritor', ...(sub ? String(sub).split('/').filter((x) => x && x !== '..') : []));
  fs.mkdirSync(p, { recursive: true });
  return p;
};
const limparNome = (n) => String(n || 'arquivo').replace(/[\\/:*?"<>|]/g, '_');
function jsApp(codigo) { try { vApp && vApp.webContents.executeJavaScript(codigo, true).catch(() => {}); } catch (e) {} }
function jsIg(codigo) { try { vIg && vIg.webContents.executeJavaScript(codigo, true).catch(() => {}); } catch (e) {} }
const q = (x) => JSON.stringify(x == null ? '' : String(x));
// registro para diagnóstico: Downloads/Transcritor/diagnostico.txt
let logArq = null;
function log(...a) {
  try {
    if (!logArq) { logArq = path.join(pastaSaida(), 'diagnostico.txt'); fs.writeFileSync(logArq, `Transcritor PC ${app.getVersion()} · Electron ${process.versions.electron} · ${new Date().toISOString()}\n`); }
    fs.appendFileSync(logArq, new Date().toISOString().slice(11, 19) + ' ' + a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ').slice(0, 600) + '\n');
  } catch (e) {}
}

const CABECALHOS = {
  'Access-Control-Allow-Origin': '*',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Cache-Control': 'no-cache',
};
const MIMES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.wasm': 'application/wasm', '.woff2': 'font/woff2' };

async function proxy(alvo, comSessao, req) {
  const h = { 'User-Agent': UA, Referer: IG + '/' };
  const r = await (comSessao ? igSessao.fetch(alvo, { headers: h, credentials: 'include' }) : net.fetch(alvo, { headers: h }));
  const cab = new Headers(CABECALHOS);
  const tipo = r.headers.get('content-type'); if (tipo) cab.set('Content-Type', tipo);
  return new Response(r.body, { status: r.status, headers: cab });
}

function servidor() {
  protocol.handle('app', async (req) => {
    const u = new URL(req.url);
    const p = decodeURIComponent(u.pathname);
    try {
      if (p.startsWith('/ig/')) return await proxy(IG + '/' + p.slice(4) + u.search, true, req);
      if (p === '/cdn') {
        const alvo = u.searchParams.get('u') || '';
        const host = (() => { try { return new URL(alvo).hostname; } catch (e) { return ''; } })();
        if (!(host.endsWith('cdninstagram.com') || host.endsWith('fbcdn.net'))) return new Response('host bloqueado', { status: 403 });
        return await proxy(alvo, false, req);
      }
      const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
      const arq = path.normalize(path.join(WEB, rel));
      if (!arq.startsWith(WEB)) return new Response('proibido', { status: 403 });
      const dados = await fs.promises.readFile(arq);
      return new Response(dados, { status: 200, headers: { ...CABECALHOS, 'Content-Type': MIMES[path.extname(arq)] || 'application/octet-stream' } });
    } catch (e) {
      // arquivo que não existe responde 404 (o modelo "precisa" cai para o download da internet)
      return new Response(String(e && e.message), { status: e && e.code === 'ENOENT' ? 404 : 502, headers: CABECALHOS });
    }
  });
}

// ---------- janela ----------
function ajustar() {
  const [w, h] = janela.getContentSize();
  vApp.setBounds(igVisivel ? { x: 0, y: 0, width: 0, height: 0 } : { x: 0, y: 0, width: w, height: h });
  vIg.setBounds({ x: 0, y: 0, width: w, height: h });
}
function mostrarIg(sim) {
  igVisivel = !!sim;
  log('mostrarIg', igVisivel);
  try {
    const [w, h] = janela.getContentSize();
    if (sim) { vApp.setBounds({ x: 0, y: 0, width: 0, height: 0 }); vIg.setBounds({ x: 0, y: 0, width: w, height: h }); vIg.webContents.focus(); }
    else { vApp.setBounds({ x: 0, y: 0, width: w, height: h }); vApp.webContents.focus(); jsApp(`window.aoEntrar && window.aoEntrar(${logadoCache})`); }
  } catch (e) { log('erro mostrarIg', String(e && e.stack)); }
  vIg.webContents.setAudioMuted(!sim);
  try { vIg.webContents.executeJavaScript(`window.__tcBarra&&__tcBarra(${!!sim})`).catch(() => {}); } catch (e) {}
  menu();
  janela.setTitle(sim ? 'Instagram · aperte Esc para voltar ao Transcriptex' : 'Transcriptex');
}
function menu() {
  const itens = igVisivel
    ? [{ label: '← Voltar ao Transcriptex (Esc)', click: () => mostrarIg(false) }]
    : [{ label: 'Transcriptex', submenu: [
      { label: 'Abrir pasta Downloads › Transcritor', click: () => shell.openPath(pastaSaida()) },
      { label: 'Mostrar a página do Instagram', click: () => mostrarIg(true) },
      { label: 'Gravar diagnóstico do Instagram', click: () => diagnostico() },
      { label: 'Ferramentas do app', click: () => vApp.webContents.openDevTools({ mode: 'detach' }) },
      { label: 'Ferramentas do Instagram', click: () => vIg.webContents.openDevTools({ mode: 'detach' }) },
      { type: 'separator' }, { role: 'quit', label: 'Sair' }] }];
  // no Mac, sem o menu Editar, Cmd+C / Cmd+V / Cmd+A não funcionam nos campos
  if (process.platform === 'darwin') itens.splice(1, 0, { label: 'Editar', submenu: [{ role: 'undo', label: 'Desfazer' }, { role: 'redo', label: 'Refazer' }, { type: 'separator' }, { role: 'cut', label: 'Recortar' }, { role: 'copy', label: 'Copiar' }, { role: 'paste', label: 'Colar' }, { role: 'selectAll', label: 'Selecionar tudo' }] }, { label: 'Janela', submenu: [{ role: 'minimize', label: 'Minimizar' }, { role: 'zoom', label: 'Zoom' }, { role: 'togglefullscreen', label: 'Tela cheia' }] });
  Menu.setApplicationMenu(Menu.buildFromTemplate(itens));
}
async function conferirLogin() {
  try {
    const c = await igSessao.cookies.get({ url: IG, name: 'sessionid' });
    const antes = logadoCache;
    logadoCache = c.length > 0 && !!c[0].value;
    if (logadoCache && !antes && igVisivel && aguardandoLogin) { aguardandoLogin = false; mostrarIg(false); vIg.webContents.loadURL(IG + '/'); }
  } catch (e) {}
}
let aguardandoLogin = false;
async function diagnostico() {
  try {
    const r = await vIg.webContents.executeJavaScript(`JSON.stringify({url: location.href, vis: document.visibilityState, hook: !!window.__tc, scripts: document.querySelectorAll('script[type="application/json"]').length, linksPosts: document.querySelectorAll('a[href*="/p/"],a[href*="/reel/"]').length, w: innerWidth, h: innerHeight, texto: (document.body && document.body.innerText || '').slice(0, 300)})`, true);
    log('diagnostico', r);
    assinc.aviso('Diagnóstico gravado em Downloads › Transcritor › diagnostico.txt');
  } catch (e) { log('erro diagnostico', String(e)); }
}

function criar() {
  igSessao = session.fromPartition('persist:instagram');
  igSessao.setUserAgent(UA);
  igSessao.cookies.on('changed', () => conferirLogin());
  // tamanho da janela: lembra o último; na primeira vez, um tamanho confortável para PC
  const arqJanela = path.join(app.getPath('userData'), 'janela.json');
  // primeira vez: 90% da área útil do monitor (Full HD → ~1730×930), centralizada
  const { screen } = require('electron');
  const area = screen.getPrimaryDisplay().workAreaSize;
  let tam = { width: Math.max(900, Math.round(area.width * 0.9)), height: Math.max(640, Math.round(area.height * 0.9)) };
  try { tam = { ...tam, ...JSON.parse(fs.readFileSync(arqJanela, 'utf8')) }; } catch (e) {}
  janela = new BaseWindow({ ...tam, minWidth: 380, minHeight: 560, title: 'Transcriptex', backgroundColor: '#070C14' });
  if (tam.maximizada) janela.maximize();
  const guardarJanela = () => { try { const b = janela.getNormalBounds ? janela.getNormalBounds() : janela.getBounds(); fs.writeFileSync(arqJanela, JSON.stringify({ x: b.x, y: b.y, width: b.width, height: b.height, maximizada: janela.isMaximized() })); } catch (e) {} };
  janela.on('close', guardarJanela);
  vIg = new WebContentsView({ webPreferences: { session: igSessao, preload: path.join(__dirname, 'preload-ig.js'), contextIsolation: false, sandbox: false, backgroundThrottling: false } });
  vApp = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'preload-app.js'), contextIsolation: true, sandbox: false, backgroundThrottling: false } });
  janela.contentView.addChildView(vIg);
  janela.contentView.addChildView(vApp);
  ajustar();
  janela.on('resize', ajustar);
  janela.on('closed', () => app.quit());
  vIg.webContents.setAudioMuted(true);
  vIg.webContents.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && i.key === 'Escape' && igVisivel) { e.preventDefault(); mostrarIg(false); } });
  vIg.webContents.on('did-finish-load', () => { log('ig carregou', vIg.webContents.getURL()); jsIg(gancho + ';window.__tcVarre&&__tcVarre();window.__tcEstado&&__tcEstado();'); });
  vIg.webContents.on('did-fail-load', (e, cod, desc, url) => log('ig falhou', cod, desc, url));
  vIg.webContents.on('console-message', (e) => { try { const lv = e.level || ''; if (/error|warn/.test(String(lv)) || /tc|IGPonte/.test(String(e.message))) log('ig console', String(lv), String(e.message).slice(0, 300)); } catch (x) {} });
  vIg.webContents.on('render-process-gone', (e, d) => log('ig caiu', d));
  vIg.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  vApp.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  vApp.webContents.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    if (i.key === 'Escape') jsApp('window.voltar && window.voltar()');
    if (i.control && ['=', '+', '-', '0'].includes(i.key)) {
      e.preventDefault();
      const z = vApp.webContents.getZoomFactor();
      vApp.webContents.setZoomFactor(i.key === '0' ? 1 : Math.min(2, Math.max(0.6, z + (i.key === '-' ? -0.1 : 0.1))));
    }
  });
  vIg.webContents.loadURL(IG + '/');
  vApp.webContents.loadURL(ORIGEM + '/index.html');
  menu();
  conferirLogin();
}

// ---------- ponte da página do Instagram ----------
const contagem = { dados: 0, m: 0, u: 0 };
ipcMain.on('ig', (e, tipo, a, b, c) => {
  if (tipo === 'dados') { contagem.dados++; try { const d = JSON.parse(a); contagem.m += (d.m || []).length; contagem.u += (d.u || []).length; if (contagem.dados <= 30 || contagem.dados % 20 === 0) log('dados', { n: contagem.dados, m: (d.m || []).length, u: (d.u || []).length, dom: (d.m || []).some((x) => x.dom) }); } catch (err) {} }
  if (tipo === 'dados') jsApp(`window.igDados && window.igDados(${q(a)})`);
  else if (tipo === 'estado') jsApp(`window.igEstadoPagina && window.igEstadoPagina(${q(a)})`);
  else if (tipo === 'resposta') jsApp(`window.igResposta && window.igResposta(${+a},${+b},${q(c)})`);
  else if (tipo === 'acao') {
    if (a === 'voltar') mostrarIg(false);
    else if (String(a).startsWith('coletar:')) { const n = String(a).slice(8).replace(/[^a-z0-9._]/g, ''); mostrarIg(false); jsApp(`window.coletarDoIg && window.coletarDoIg(${q(n)})`); }
  }
});

const IG_JS = (id, caminho) => `(function(){var h={'X-Requested-With':'XMLHttpRequest','X-ASBD-ID':'129477'};
var a=null;try{var m1=document.documentElement.innerHTML.match(/appId\\W+(\\d{6,})/);if(m1)a=m1[1];}catch(e){}
if(!a)a='936619743392459';h['X-IG-App-ID']=a;
var m=document.cookie.match(/csrftoken=([^;]+)/);if(m)h['X-CSRFToken']=m[1];
try{var w=sessionStorage.getItem('www-claim-v2');if(w)h['X-IG-WWW-Claim']=w;}catch(e){}
var t=setTimeout(function(){IGPonte.resposta(${id},0,'tempo esgotado')},30000);
fetch(${JSON.stringify('/' + caminho)},{headers:h,credentials:'include'}).then(function(r){return r.text().then(function(x){clearTimeout(t);IGPonte.resposta(${id},r.status,x)})})
.catch(function(e){clearTimeout(t);IGPonte.resposta(${id},0,String(e))})})()`;

// ---------- ponte do app (o que no Android é a classe Ponte) ----------
const sinc = {
  sistema: () => JSON.stringify({ os: process.platform, arch: process.arch }),
  googleEstado: () => { const c = gLer(); return JSON.stringify({ configurado: !!c.id, conectado: !!c.refresh, pc: true }); },
  googleConfig: (id, segredo) => { const c = gLer(); gGravar({ ...c, id: String(id || '').trim(), segredo: String(segredo || '').trim(), refresh: c.id === String(id || '').trim() ? c.refresh : undefined }); return true; },
  wifi: () => true,
  logado: () => logadoCache,
  colar: () => clipboard.readText() || '',
  versao: () => app.getVersion(),
  plataforma: () => 'pc',
  salvar: (nome, conteudo) => { try { const f = path.join(pastaSaida(), limparNome(nome)); fs.writeFileSync(f, String(conteudo)); return f; } catch (e) { return ''; } },
  salvarEm: (sub, nome, mime, b64) => { try { fs.writeFileSync(path.join(pastaSaida(sub), limparNome(nome)), Buffer.from(b64, 'base64')); return true; } catch (e) { return false; } },
  salvarBinario: (nome, mime, b64) => { try { fs.writeFileSync(path.join(pastaSaida(), limparNome(nome)), Buffer.from(b64, 'base64')); return true; } catch (e) { return false; } },
  binInicio: (nome) => { bin.fim(); bin.nome = limparNome(nome); bin.partes = []; return true; },
  binParte: (b64) => { bin.partes.push(Buffer.from(b64, 'base64')); return true; },
  binFim: (mime, compartilhar) => {
    try {
      const f = path.join(pastaSaida(), bin.nome);
      fs.writeFileSync(f, Buffer.concat(bin.partes)); bin.partes = [];
      if (compartilhar) shell.showItemInFolder(f);
      return true;
    } catch (e) { return false; }
  },
};
const bin = { nome: '', partes: [], fim() { this.partes = []; } };
ipcMain.on('sinc', (e, nome, args) => { try { e.returnValue = sinc[nome] ? sinc[nome](...(args || [])) : null; } catch (err) { e.returnValue = null; } });

let leitorTexto = null;
async function leitor() {
  if (!leitorTexto) {
    const { createWorker } = require('tesseract.js');
    const cache = path.join(app.getPath('userData'), 'tesseract');
    fs.mkdirSync(cache, { recursive: true });
    leitorTexto = await createWorker(['por', 'eng'], 1, { cachePath: cache });
  }
  return leitorTexto;
}

async function groqHttp(url, init) {
  try { const r = await net.fetch(url, init); return { status: r.status, corpo: await r.text() }; }
  catch (e) { return { status: 0, corpo: String(e && e.message) }; }
}


// ---------- Google Drive (login no navegador, só a permissão drive.file) ----------
// O ID e a chave do cliente vêm do próprio Daniel (Ajustes) e ficam guardados criptografados neste PC.
const G_ARQ = () => path.join(app.getPath('userData'), 'google.bin');
const G_ESCOPO = 'https://www.googleapis.com/auth/drive.file';
let gCache = null, gAcesso = null, gExpira = 0;
function gLer() {
  if (gCache) return gCache;
  try {
    const { safeStorage } = require('electron');
    const b = fs.readFileSync(G_ARQ());
    gCache = JSON.parse(safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(b) : b.toString('utf8'));
  } catch (e) { gCache = {}; }
  return gCache;
}
function gGravar(o) {
  gCache = o;
  try {
    const { safeStorage } = require('electron');
    const t = JSON.stringify(o);
    fs.writeFileSync(G_ARQ(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(t) : Buffer.from(t, 'utf8'));
  } catch (e) { log('erro', 'google gravar', String(e)); }
}
async function gToken(forcar) {
  const c = gLer();
  if (!c.refresh || !c.id) return null;
  if (!forcar && gAcesso && Date.now() < gExpira - 60000) return gAcesso;
  const r = await net.fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: c.id, client_secret: c.segredo || '', refresh_token: c.refresh, grant_type: 'refresh_token' }).toString() });
  const j = await r.json().catch(() => ({}));
  if (!j.access_token) { if (j.error === 'invalid_grant') gGravar({ id: c.id, segredo: c.segredo }); return null; }
  gAcesso = j.access_token; gExpira = Date.now() + (j.expires_in || 3600) * 1000;
  return gAcesso;
}
function gEntrar(id) {
  const c = gLer();
  const responder = (ok, msg) => jsApp(`window.googleResposta && window.googleResposta(${+id},${ok ? 'true' : 'false'},${q(msg || '')})`);
  if (!c.id) { responder(false, 'Preencha o ID e a chave do cliente primeiro'); return; }
  const crypto = require('crypto');
  const verificador = crypto.randomBytes(48).toString('base64url');
  const desafio = crypto.createHash('sha256').update(verificador).digest('base64url');
  const estado = crypto.randomBytes(12).toString('hex');
  const http = require('http');
  let terminou = false;
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname !== '/') { res.writeHead(404); res.end(); return; }
    const codigo = u.searchParams.get('code');
    const ok = codigo && u.searchParams.get('state') === estado;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<html><body style="font-family:sans-serif;padding:40px;background:#111;color:#eee"><h2>${ok ? 'Pronto! Pode voltar ao Transcriptex.' : 'Não deu certo. Volte ao Transcritor e tente de novo.'}</h2></body></html>`);
    terminou = true; srv.close();
    if (!ok) { responder(false, u.searchParams.get('error') || 'login cancelado'); return; }
    try {
      const porta = srv.__porta;
      const r = await net.fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code: codigo, client_id: c.id, client_secret: c.segredo || '', redirect_uri: `http://127.0.0.1:${porta}`, grant_type: 'authorization_code', code_verifier: verificador }).toString() });
      const j = await r.json().catch(() => ({}));
      if (!j.refresh_token) { responder(false, j.error_description || j.error || 'o Google não devolveu a autorização'); return; }
      gAcesso = j.access_token; gExpira = Date.now() + (j.expires_in || 3600) * 1000;
      gGravar({ ...c, refresh: j.refresh_token });
      responder(true, '');
      try { janela.show(); janela.focus(); } catch (e) {}
    } catch (e) { responder(false, String(e && e.message)); }
  });
  srv.listen(0, '127.0.0.1', () => {
    srv.__porta = srv.address().port;
    const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    Object.entries({ client_id: c.id, redirect_uri: `http://127.0.0.1:${srv.__porta}`, response_type: 'code', scope: G_ESCOPO, access_type: 'offline', prompt: 'consent', code_challenge: desafio, code_challenge_method: 'S256', state: estado })
      .forEach(([k, v]) => u.searchParams.set(k, v));
    shell.openExternal(u.toString());
  });
  setTimeout(() => { if (!terminou) { try { srv.close(); } catch (e) {} responder(false, 'tempo esgotado (5 min)'); } }, 300000);
}
const G_HOSTS = /^https:\/\/(www\.googleapis\.com|sheets\.googleapis\.com)\//;
async function gPedido(id, metodo, url, cab, corpoB64) {
  let status = 0, saida = Buffer.from('');
  try {
    if (!G_HOSTS.test(url)) throw new Error('endereço não permitido');
    let h = {}; try { h = JSON.parse(cab || '{}'); } catch (e) {}
    for (let tent = 0; tent < 2; tent++) {
      const tk = await gToken(tent > 0);
      if (!tk) { status = 401; saida = Buffer.from('{"error":"precisa entrar"}'); break; }
      const init = { method: metodo || 'GET', headers: { ...h, Authorization: 'Bearer ' + tk } };
      if (corpoB64 && !/^(GET|DELETE)$/.test(init.method)) init.body = Buffer.from(corpoB64, 'base64');
      const r = await net.fetch(url, init);
      status = r.status; saida = Buffer.from(await r.arrayBuffer());
      if (status !== 401) break;
    }
  } catch (e) { saida = Buffer.from(String(e && e.message)); }
  jsApp(`window.gapiResposta && window.gapiResposta(${+id},${status},${q(saida.toString('base64'))})`);
}

const assinc = {
  entrar: () => { aguardandoLogin = true; vIg.webContents.loadURL(IG + '/accounts/login/'); mostrarIg(true); },
  sair: async () => { await igSessao.clearStorageData(); logadoCache = false; vIg.webContents.loadURL(IG + '/'); },
  copiar: (t) => clipboard.writeText(String(t || '')),
  igAbrir: (url) => { if (String(url).startsWith(IG + '/')) vIg.webContents.loadURL(url); },
  igMostrar: (sim) => mostrarIg(sim),
  igRolar: () => jsIg('window.scrollBy(0,Math.max(1500,document.body.scrollHeight));window.__tcVarre&&__tcVarre();'),
  igRolarVolta: () => jsIg('window.scrollBy(0,-2500);setTimeout(function(){window.scrollTo(0,document.body.scrollHeight);window.__tcVarre&&__tcVarre();},700);'),
  igPedirEstado: () => jsIg('window.__tcVarre&&__tcVarre();window.__tcEstado&&__tcEstado();'),
  igFetch: (id, caminho) => jsIg(IG_JS(id, caminho)),
  aviso: (t) => { try { new Notification({ title: 'Transcriptex', body: String(t) }).show(); } catch (e) {} },
  toque: () => {},
  manterTelaLigada: (sim) => {
    if (sim && bloqueioTela == null) bloqueioTela = powerSaveBlocker.start('prevent-app-suspension');
    if (!sim && bloqueioTela != null) { powerSaveBlocker.stop(bloqueioTela); bloqueioTela = null; }
  },
  abrirLink: (u) => { if (/^https?:\/\//.test(u)) shell.openExternal(u); },
  compartilhar: (nome, conteudo) => { const f = sinc.salvar(nome, conteudo); if (f) shell.showItemInFolder(f); },
  compartilharTexto: (t) => { clipboard.writeText(String(t || '')); assinc.aviso('Texto copiado. Cole onde quiser.'); },
  notificar: (tipo, titulo, texto, atual, total) => {
    if (!janela) return;
    if (tipo === 'inicio' || tipo === 'progresso') janela.setProgressBar(total ? Math.max(0.02, atual / total) : 2);
    else janela.setProgressBar(-1);
    if (tipo === 'fim' || String(tipo).startsWith('pronto:')) {
      try {
        const n = new Notification({ title: titulo, body: texto });
        const alvo = String(tipo).startsWith('pronto:') ? String(tipo).slice(7) : '';
        n.on('click', () => { try { janela.show(); janela.focus(); if (alvo) jsApp(`window.abrirDoAviso && abrirDoAviso(${JSON.stringify(alvo)})`); } catch (e) {} });
        n.show();
      } catch (e) {}
      janela.flashFrame && janela.flashFrame(true);
    }
  },
  groq: async (id, wav64, chave, idioma) => {
    const fd = new FormData();
    const [lingua, modelo] = String(idioma || '').split('|');
    fd.append('model', modelo || 'whisper-large-v3-turbo');
    fd.append('response_format', 'verbose_json');
    fd.append('temperature', '0');
    if (lingua && lingua !== 'auto') fd.append('language', lingua);
    fd.append('file', new Blob([Buffer.from(wav64, 'base64')], { type: 'audio/wav' }), 'audio.wav');
    const r = await groqHttp('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: 'Bearer ' + chave }, body: fd });
    jsApp(`window.groqResposta && window.groqResposta(${+id},${r.status},${q(r.corpo)})`);
  },
  // Entrega ao Vertex (mesmo PC): anota em entregas.jsonl e avisa a Central em 127.0.0.1:42736.
  // Se o Vertex estiver fechado, nada se perde: ele lê a pasta quando abrir.
  avisarVertex: async (sub, json) => {
    let ok = false, texto = '';
    try {
      const m = JSON.parse(String(json || '{}'));
      const pasta = pastaSaida(sub);
      m.caminho = pasta;
      fs.appendFileSync(path.join(pastaSaida(), 'entregas.jsonl'), JSON.stringify(m) + '\n');
      const r = await net.fetch('http://127.0.0.1:42736/transcriptex', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Transcriptex': '1' }, body: JSON.stringify(m), signal: AbortSignal.timeout(4000) });
      ok = r.ok; texto = r.ok ? ((await r.json().catch(() => ({}))).texto || '') : (r.status === 404 ? 'sem-rota' : 'erro ' + r.status);
    } catch (e) { texto = 'fechado'; }
    jsApp(`window.aoVertex && window.aoVertex(${ok ? 'true' : 'false'},${q(texto)})`);
  },
  googleEntrar: (id) => gEntrar(id),
  googleSair: () => { const c = gLer(); gAcesso = null; gGravar({ id: c.id, segredo: c.segredo }); },
  gapi: (id, metodo, url, cab, corpoB64) => gPedido(id, metodo, url, cab, corpoB64),
  groqChat: async (id, corpo, chave) => {
    const r = await groqHttp('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: { Authorization: 'Bearer ' + chave, 'Content-Type': 'application/json' }, body: corpo });
    jsApp(`window.groqResposta && window.groqResposta(${+id},${r.status},${q(r.corpo)})`);
  },
  http: async (id, metodo, url, cab, corpo) => {
    let r = { status: 0, corpo: 'endereço não permitido' };
    if (/^https:\/\/(generativelanguage\.googleapis\.com|api\.groq\.com)\//.test(url)) {
      let h = {}; try { h = JSON.parse(cab || '{}'); } catch (e) {}
      r = await groqHttp(url, metodo === 'POST' ? { method: 'POST', headers: h, body: corpo } : { headers: h });
    }
    jsApp(`window.httpResposta && window.httpResposta(${+id},${r.status},${q(r.corpo)})`);
  },
  groqModelos: async (id, chave) => {
    const r = await groqHttp('https://api.groq.com/openai/v1/models', { headers: { Authorization: 'Bearer ' + chave } });
    jsApp(`window.groqResposta && window.groqResposta(${+id},${r.status},${q(r.corpo)})`);
  },
  ocrBlocos: async (id, b64) => {
    let saida = {};
    try {
      const w = await leitor();
      const r = await w.recognize(Buffer.from(b64, 'base64'), {}, { text: true, blocks: true });
      const d = (r && r.data) || {};
      const linhas = [];
      (d.blocks || []).forEach((b, bi) => (b.paragraphs || []).forEach((p) => (p.lines || []).forEach((l) => {
        const bb = l.bbox || {};
        linhas.push({ texto: String(l.text || '').trim(), bloco: bi, x: bb.x0, y: bb.y0, w: (bb.x1 - bb.x0), h: (bb.y1 - bb.y0), conf: typeof l.confidence === 'number' ? l.confidence / 100 : undefined });
      })));
      let largura = null, altura = null;
      try { const img = require('electron').nativeImage.createFromBuffer(Buffer.from(b64, 'base64')).getSize(); largura = img.width; altura = img.height; } catch (e) {}
      saida = { largura, altura, motor: 'tesseract', linhas: linhas.filter((l) => l.texto) };
    } catch (e) { saida = { erro: String(e && e.message) }; }
    jsApp(`window.aoOcrBlocos && window.aoOcrBlocos(${+id},${q(JSON.stringify(saida))})`);
  },
  // baixa o instalador novo do GitHub, abre e fecha o app para a instalação substituir a versão atual
  // consulta as publicações do GitHub pelo processo principal (não depende da página)
  procurarVersao: async (id) => {
    let st = 0, txt = '';
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
      const r = await net.fetch('https://api.github.com/repos/danielsoaresbarboza-debug/transcritor/releases?per_page=20', { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Transcritor-PC' }, signal: ctl.signal });
      clearTimeout(t); st = r.status; txt = await r.text();
    } catch (e) { txt = String(e && e.message); }
    jsApp(`window.aoProcurarVersao && window.aoProcurarVersao(${+id},${st},${q(txt)})`);
  },
  atualizar: async (url, tag) => {
    const fs = require('fs'), path = require('path');
    const avisa = (estado, pct, msg) => jsApp(`window.aoAtualizacao && window.aoAtualizacao(${q(estado)},${+pct},${q(msg || '')})`);
    try {
      if (!/^https:\/\/github\.com\/danielsoaresbarboza-debug\/transcritor\/releases\/download\//.test(String(url))) throw new Error('link inválido');
      avisa('baixando', 0);
      const r = await net.fetch(url);
      if (!r.ok) throw new Error('GitHub ' + r.status);
      const total = +r.headers.get('content-length') || 0;
      const mac = process.platform === 'darwin';
      const destino = path.join(app.getPath('downloads'), `Transcritor-${mac ? 'Mac' : 'PC'}-${String(tag).replace(/[^0-9.]/g, '')}.${mac ? 'dmg' : 'exe'}`);
      const out = fs.createWriteStream(destino);
      const leitor = r.body.getReader();
      let feito = 0, ultimo = -1;
      for (;;) {
        const { done, value } = await leitor.read();
        if (done) break;
        out.write(Buffer.from(value)); feito += value.length;
        const pct = total ? Math.floor(feito * 100 / total) : -1;
        if (pct !== ultimo) { ultimo = pct; avisa('baixando', pct); }
      }
      await new Promise((ok) => out.end(ok));
      avisa('instalando', 100, process.platform === 'darwin' ? 'Abrindo: arraste o Transcritor para Aplicativos e substitua' : 'Abrindo o instalador…');
      const erro = await shell.openPath(destino);
      if (erro) throw new Error(erro);
      setTimeout(() => app.quit(), 1500);
    } catch (e) { avisa('erro', -1, String(e && e.message)); }
  },
  ocr: async (id, b64) => {
    let texto = '';
    // no Tesseract, palavras com pouca confiança costumam ser ruído do fundo do vídeo: ficam de fora
    try {
      const w = await leitor();
      const r = await w.recognize(Buffer.from(b64, 'base64'), {}, { text: true, blocks: true });
      const linhas = [];
      for (const b of (r && r.data && r.data.blocks) || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
        const pal = (l.words || []).filter((x) => (x.confidence ?? 100) >= 55 && String(x.text || '').trim());
        const t = pal.map((x) => x.text).join(' ').trim();
        if (t && pal.length && (pal.reduce((a, x) => a + (x.confidence || 0), 0) / pal.length) >= 60) linhas.push(t);
      }
      texto = linhas.length ? linhas.join('\n') : ((r && r.data && r.data.text) || '');
    } catch (e) {}
    jsApp(`window.aoOcr && window.aoOcr(${+id},${q(texto.trim())})`);
  },
};
ipcMain.on('assinc', (e, nome, args) => {
  if (/^ig|entrar|sair/.test(nome)) log('chamada', nome, nome === 'igFetch' ? '' : (args || []).map(String).join(' ').slice(0, 120));
  try { assinc[nome] && Promise.resolve(assinc[nome](...(args || []))).catch((err) => log('erro', nome, String(err && err.stack))); } catch (err) { log('erro', nome, String(err && err.stack)); }
});

// a página escondida do Instagram fica atrás do app: sem isto o Windows a trata como "invisível" e ela para de rolar
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.whenReady().then(() => { servidor(); criar(); });
app.on('window-all-closed', () => app.quit());
process.on('uncaughtException', (e) => { log('exceção', String(e && e.stack || e)); try { dialog.showErrorBox('Transcriptex', String(e && e.stack || e)); } catch (x) {} });
