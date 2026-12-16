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
      return new Response(String(e && e.message), { status: 502, headers: CABECALHOS });
    }
  });
}

// ---------- janela ----------
function ajustar() {
  const [w, h] = janela.getContentSize();
  vApp.setBounds({ x: 0, y: 0, width: w, height: h });
  vIg.setBounds({ x: 0, y: 0, width: w, height: h });
}
function mostrarIg(sim) {
  igVisivel = !!sim;
  vApp.setVisible(!sim);
  if (sim) { janela.contentView.removeChildView(vIg); janela.contentView.addChildView(vIg); vIg.webContents.focus(); }
  else { janela.contentView.removeChildView(vIg); janela.contentView.addChildView(vIg, 0); vApp.webContents.focus(); jsApp(`window.aoEntrar && window.aoEntrar(${logadoCache})`); }
  vIg.webContents.setAudioMuted(!sim);
  menu();
  janela.setTitle(sim ? 'Instagram · aperte Esc para voltar ao Transcritor' : 'Transcritor');
}
function menu() {
  const itens = igVisivel
    ? [{ label: '← Voltar ao Transcritor (Esc)', click: () => mostrarIg(false) }]
    : [{ label: 'Transcritor', submenu: [{ label: 'Abrir pasta Downloads › Transcritor', click: () => shell.openPath(pastaSaida()) }, { role: 'toggleDevTools', label: 'Ferramentas' }, { type: 'separator' }, { role: 'quit', label: 'Sair' }] }];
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

function criar() {
  igSessao = session.fromPartition('persist:instagram');
  igSessao.setUserAgent(UA);
  igSessao.cookies.on('changed', () => conferirLogin());
  janela = new BaseWindow({ width: 480, height: 920, minWidth: 380, minHeight: 600, title: 'Transcritor', backgroundColor: '#0E0E12' });
  vIg = new WebContentsView({ webPreferences: { session: igSessao, preload: path.join(__dirname, 'preload-ig.js'), contextIsolation: false, sandbox: false, backgroundThrottling: false } });
  vApp = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'preload-app.js'), contextIsolation: true, sandbox: false, backgroundThrottling: false } });
  janela.contentView.addChildView(vIg);
  janela.contentView.addChildView(vApp);
  ajustar();
  janela.on('resize', ajustar);
  janela.on('closed', () => app.quit());
  vIg.webContents.setAudioMuted(true);
  vIg.webContents.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && i.key === 'Escape' && igVisivel) { e.preventDefault(); mostrarIg(false); } });
  vIg.webContents.on('did-finish-load', () => jsIg(gancho + ';window.__tcVarre&&__tcVarre();window.__tcEstado&&__tcEstado();'));
  vIg.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  vApp.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  vApp.webContents.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && i.key === 'Escape') jsApp('window.voltar && window.voltar()'); });
  vIg.webContents.loadURL(IG + '/');
  vApp.webContents.loadURL(ORIGEM + '/index.html');
  menu();
  conferirLogin();
}

// ---------- ponte da página do Instagram ----------
ipcMain.on('ig', (e, tipo, a, b, c) => {
  if (tipo === 'dados') jsApp(`window.igDados && window.igDados(${q(a)})`);
  else if (tipo === 'estado') jsApp(`window.igEstadoPagina && window.igEstadoPagina(${q(a)})`);
  else if (tipo === 'resposta') jsApp(`window.igResposta && window.igResposta(${+a},${+b},${q(c)})`);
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
  logado: () => logadoCache,
  colar: () => clipboard.readText() || '',
  versao: () => 'PC ' + app.getVersion(),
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
  aviso: (t) => { try { new Notification({ title: 'Transcritor', body: String(t) }).show(); } catch (e) {} },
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
    if (tipo === 'fim') { try { new Notification({ title: titulo, body: texto }).show(); } catch (e) {} janela.flashFrame && janela.flashFrame(true); }
  },
  groq: async (id, wav64, chave, idioma) => {
    const fd = new FormData();
    fd.append('model', 'whisper-large-v3-turbo');
    fd.append('response_format', 'verbose_json');
    fd.append('temperature', '0');
    if (idioma && idioma !== 'auto') fd.append('language', idioma);
    fd.append('file', new Blob([Buffer.from(wav64, 'base64')], { type: 'audio/wav' }), 'audio.wav');
    const r = await groqHttp('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: 'Bearer ' + chave }, body: fd });
    jsApp(`window.groqResposta && window.groqResposta(${+id},${r.status},${q(r.corpo)})`);
  },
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
  ocr: async (id, b64) => {
    let texto = '';
    try { const w = await leitor(); const r = await w.recognize(Buffer.from(b64, 'base64')); texto = (r && r.data && r.data.text) || ''; } catch (e) {}
    jsApp(`window.aoOcr && window.aoOcr(${+id},${q(texto.trim())})`);
  },
};
ipcMain.on('assinc', (e, nome, args) => { try { assinc[nome] && Promise.resolve(assinc[nome](...(args || []))).catch(() => {}); } catch (err) {} });

app.whenReady().then(() => { servidor(); criar(); });
app.on('window-all-closed', () => app.quit());
process.on('uncaughtException', (e) => { try { dialog.showErrorBox('Transcritor', String(e && e.stack || e)); } catch (x) {} });
