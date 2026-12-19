'use strict';
// ============================================================
// Nuvem: Google Drive
// Tudo o que é baixado em qualquer aparelho sobe para a pasta "Transcritor" do Drive:
//   Transcritor/indice.json            → lista leve de todos os posts (de todos os perfis)
//   Transcritor/Transcritor — Baixados → planilha preenchida pelo app
//   Transcritor/@perfil/dados.json     → textos completos (transcrição com tempos, capa, legenda, métricas)
//   Transcritor/@perfil/brutos.md      → o mesmo, para ler
//   Transcritor/@perfil/imagens/       → capas, prints e páginas (só no Wi-Fi, por padrão)
// Antes de baixar um perfil, o app puxa o que já está no Drive e só processa o que falta.
// O app só enxerga os arquivos que ele mesmo criou (permissão drive.file).
// ============================================================
const NV = {
  estado: { configurado: false, conectado: false, pc: false },
  dados: Object.assign({ perfis: {}, imgs: {} }, ler('nuvem', {})),
  ocupado: null, sujos: new Set(), timer: null, msg: '', erro: '',
};
const nvGravar = () => gravar('nuvem', NV.dados);
const nvTem = () => !!(A.gapi && NV.estado.conectado);
function nvLerEstado() {
  try { NV.estado = Object.assign({ configurado: false, conectado: false }, JSON.parse((A.googleEstado && A.googleEstado()) || '{}')); } catch (e) {}
  return NV.estado;
}
const nvWifi = () => { try { return A.wifi ? !!A.wifi() : true; } catch (e) { return false; } };
const nvImgsLiberadas = () => (pref.nuvemImgs || 'wifi') === 'sempre' || ((pref.nuvemImgs || 'wifi') === 'wifi' && nvWifi());

// ---------- ponte ----------
let gSeq = 0;
const gPend = new Map();
window.gapiResposta = (id, status, b64) => { const p = gPend.get(id); if (p) { gPend.delete(id); p({ status, b64 }); } };
const gLogin = new Map();
window.googleResposta = (id, ok, msg) => { const p = gLogin.get(id); if (p) { gLogin.delete(id); p({ ok, msg }); } };
const enc = new TextEncoder(), dec = new TextDecoder();
function b64DeBytes(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
function bytesDeB64(b) { const s = atob(b || ''); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
class ErroNuvem extends Error { constructor(m, status) { super(m); this.status = status; } }
function gReq(metodo, url, opc) {
  const o = opc || {};
  let corpo = '';
  if (o.corpo != null) corpo = b64DeBytes(typeof o.corpo === 'string' ? enc.encode(o.corpo) : o.corpo);
  return new Promise((ok) => {
    const id = ++gSeq;
    const t = setTimeout(() => { if (gPend.has(id)) { gPend.delete(id); ok({ status: 0, b64: '' }); } }, 240000);
    gPend.set(id, (r) => { clearTimeout(t); ok(r); });
    A.gapi(id, metodo, url, JSON.stringify(o.cab || {}), corpo);
  }).then((r) => {
    const bytes = bytesDeB64(r.b64);
    const texto = () => dec.decode(bytes);
    if (r.status === 401) { NV.estado.conectado = false; throw new ErroNuvem('O Google pediu para entrar de novo (Ajustes › Google Drive)', 401); }
    if (!r.status || r.status >= 400) {
      let m = texto(); try { const j = JSON.parse(m); m = (j.error && (j.error.message || j.error)) || m; } catch (e) {}
      throw new ErroNuvem(`Drive ${r.status || 'sem resposta'}: ${String(m).slice(0, 160)}`, r.status);
    }
    return { status: r.status, bytes, texto, json: () => JSON.parse(texto() || 'null') };
  });
}
const DRV = 'https://www.googleapis.com/drive/v3/files';
const UPL = 'https://www.googleapis.com/upload/drive/v3/files';
const PASTA = 'application/vnd.google-apps.folder';
const aspas = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
async function dListar(q) {
  const saida = [];
  let pag = '';
  do {
    const u = `${DRV}?q=${encodeURIComponent(q)}&fields=${encodeURIComponent('nextPageToken,files(id,name,mimeType,modifiedTime,size)')}&pageSize=1000&spaces=drive${pag ? '&pageToken=' + encodeURIComponent(pag) : ''}`;
    const j = (await gReq('GET', u)).json();
    saida.push(...(j.files || []));
    pag = j.nextPageToken || '';
  } while (pag);
  return saida;
}
async function dAchar(nome, pai, mime) {
  const l = await dListar(`name='${aspas(nome)}' and trashed=false and '${pai}' in parents${mime ? ` and mimeType='${mime}'` : ''}`);
  return l.sort((a, b) => String(a.modifiedTime).localeCompare(String(b.modifiedTime)))[0] || null;
}
async function dPasta(nome, pai) {
  const f = await dAchar(nome, pai, PASTA);
  if (f) return f.id;
  return (await gReq('POST', `${DRV}?fields=id`, { cab: { 'Content-Type': 'application/json' }, corpo: JSON.stringify({ name: nome, mimeType: PASTA, parents: [pai] }) })).json().id;
}
// cria ou substitui um arquivo (id conhecido = atualiza o mesmo arquivo, o link não muda)
async function dSubir(nome, pai, mime, conteudo, id) {
  const bytes = typeof conteudo === 'string' ? enc.encode(conteudo) : conteudo;
  if (id) {
    try { return (await gReq('PATCH', `${UPL}/${id}?uploadType=media&fields=id,modifiedTime`, { cab: { 'Content-Type': mime }, corpo: bytes })).json(); }
    catch (e) { if (e.status !== 404) throw e; }
  }
  const lim = 'tc' + Math.random().toString(36).slice(2);
  const cab = enc.encode(`--${lim}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: nome, parents: [pai] })}\r\n--${lim}\r\nContent-Type: ${mime}\r\n\r\n`);
  const fim = enc.encode(`\r\n--${lim}--`);
  const corpo = new Uint8Array(cab.length + bytes.length + fim.length);
  corpo.set(cab, 0); corpo.set(bytes, cab.length); corpo.set(fim, cab.length + bytes.length);
  return (await gReq('POST', `${UPL}?uploadType=multipart&fields=id,modifiedTime`, { cab: { 'Content-Type': `multipart/related; boundary=${lim}` }, corpo })).json();
}
const dBaixar = async (id) => (await gReq('GET', `${DRV}/${id}?alt=media`)).bytes;
const dInfo = async (id) => { try { return (await gReq('GET', `${DRV}/${id}?fields=id,modifiedTime,trashed`)).json(); } catch (e) { if (e.status === 404) return null; throw e; } };

// ---------- pastas ----------
async function nvRaiz() {
  const d = NV.dados;
  if (d.raiz) { const i = await dInfo(d.raiz); if (i && !i.trashed) return d.raiz; d.raiz = null; d.perfis = {}; d.imgs = {}; d.indice = null; d.planilha = null; }
  d.raiz = await dPasta('Transcritor', 'root');
  nvGravar();
  return d.raiz;
}
async function nvPastaPerfil(nome) {
  const d = NV.dados, k = String(nome).toLowerCase();
  const p = d.perfis[k] || (d.perfis[k] = {});
  if (!p.pasta) { p.pasta = await dPasta('@' + k, await nvRaiz()); nvGravar(); }
  return p;
}

// ---------- juntar o que veio do Drive com o que está no aparelho ----------
const vazio = (x) => x == null || x === '' || (Array.isArray(x) && !x.length);
const tamFala = (m) => (m && m.transcricao ? m.transcricao.length : 0);
function juntarPost(loc, rem) {
  const SO_NUVEM = ['imgs', 'trechos', 'imgsDrive'];
  if (!loc) { const c = { ...rem }; SO_NUVEM.forEach((k) => delete c[k]); return c; }
  const r = { ...loc };
  for (const [k, v] of Object.entries(rem)) if (!SO_NUVEM.includes(k) && vazio(r[k]) && !vazio(v)) r[k] = v;
  if (tamFala(rem) > tamFala(loc)) { r.transcricao = rem.transcricao; r.falaInicio = rem.falaInicio || r.falaInicio; }
  if (r.transcricao) delete r.pulouFala;
  if (rem.paginas && r.paginas) r.paginas = r.paginas.map((p, i) => (p.texto ? p : { ...p, texto: (rem.paginas[i] || {}).texto || '' }));
  ['views', 'curtidas', 'comentarios', 'compartilhamentos'].forEach((k) => { if (rem[k] != null && (r[k] == null || rem[k] > r[k])) r[k] = rem[k]; });
  r.em = Math.max(loc.em || 0, rem.em || 0);
  return r;
}
const semImgs = (m) => { const c = { ...m }; delete c.imgs; return c; };

// puxa dados.json do perfil e soma na memória do aparelho. Devolve quantos posts chegaram ou melhoraram.
async function nvPuxarPerfil(nome) {
  const p = await nvPastaPerfil(nome);
  if (!p.dados) { const f = await dAchar('dados.json', p.pasta); if (f) p.dados = f.id; }
  if (!p.dados) return { novos: 0, remoto: {} };
  const info = await dInfo(p.dados);
  if (!info || info.trashed) { p.dados = null; nvGravar(); return { novos: 0, remoto: {} }; }
  let j;
  try { j = JSON.parse(dec.decode(await dBaixar(p.dados))); } catch (e) { return { novos: 0, remoto: {} }; }
  const posts = (j && j.posts) || {};
  let novos = 0;
  for (const [c, rem] of Object.entries(posts)) {
    const loc = memoria[c];
    const antes = loc ? JSON.stringify(semImgs(loc)) : '';
    const junto = juntarPost(loc, rem);
    if (!loc) novos++;
    if (JSON.stringify(semImgs(junto)) !== antes) memoria[c] = junto;
    if (rem.imgsDrive && rem.imgsDrive.length) NV.dados.imgs[c] = [...new Set([...(NV.dados.imgs[c] || []), ...rem.imgsDrive])];
    if (rem.trechos && rem.trechos.length) {
      const r = await IDB.pegar(c).catch(() => null);
      if (!r || !r.trechos || !r.trechos.length) await juntarMidia(c, [], rem.trechos);
    }
  }
  p.remMod = info.modifiedTime;
  nvGravar(); salvarMemoria();
  return { novos, remoto: posts };
}

// sobe os textos completos do perfil (dados.json + brutos.md)
async function nvSubirPerfil(nome) {
  const k = String(nome).toLowerCase();
  const p = await nvPastaPerfil(k);
  const its = Object.values(memoria).filter((m) => String(m.perfil || '').toLowerCase() === k);
  if (!its.length) return 0;
  const posts = {};
  for (const m of its) {
    const r = await IDB.pegar(m.codigo).catch(() => null);
    posts[m.codigo] = { ...semImgs(m), ap: m.ap || (EH_PC ? 'PC' : 'celular'), trechos: (r && r.trechos) || undefined, imgsDrive: (NV.dados.imgs[m.codigo] || []).length ? NV.dados.imgs[m.codigo] : undefined };
  }
  const j = { transcritor: 1, perfil: k, em: Date.now(), de: EH_PC ? 'PC' : 'celular', posts };
  const r1 = await dSubir('dados.json', p.pasta, 'application/json', JSON.stringify(j), p.dados);
  p.dados = r1.id; p.remMod = r1.modifiedTime;
  const ord = its.slice().sort((a, b) => (b.data || 0) - (a.data || 0));
  for (const v of ord) { const r = await IDB.pegar(v.codigo).catch(() => null); if (r && r.trechos) v.trechos = r.trechos; }
  const md = AN.mdBrutos({ perfil: { nome: k }, itens: ord.map((v, i) => ({ ...v, num: i + 1 })), opcoes: { headline: true, legenda: true, transcricao: true, metricas: true }, geradoEm: Date.now() });
  const r2 = await dSubir('brutos.md', p.pasta, 'text/markdown', md, p.brutos);
  p.brutos = r2.id;
  p.locEm = Math.max(...its.map((m) => m.em || 0));
  nvGravar();
  return its.length;
}

// ---------- imagens ----------
async function nvPastaImgs(nome) {
  const p = await nvPastaPerfil(nome);
  if (!p.imgs) { p.imgs = await dPasta('imagens', p.pasta); nvGravar(); }
  return p.imgs;
}
async function nvSubirImagens(nome, limite) {
  const k = String(nome).toLowerCase();
  const pasta = await nvPastaImgs(k);
  let n = 0;
  for (const m of Object.values(memoria)) {
    if (String(m.perfil || '').toLowerCase() !== k || !(m.imgs || []).length) continue;
    const ja = new Set(NV.dados.imgs[m.codigo] || []);
    if (m.imgs.every((x) => ja.has(x))) continue;
    const r = await IDB.pegar(m.codigo).catch(() => null);
    for (const a of (r && r.arquivos) || []) {
      if (ja.has(a.nome) || !a.blob) continue;
      if (n >= limite || !nvImgsLiberadas()) return n;
      await dSubir(`${m.codigo}__${a.nome}`, pasta, a.blob.type || 'image/jpeg', new Uint8Array(await a.blob.arrayBuffer()));
      ja.add(a.nome); n++;
      NV.dados.imgs[m.codigo] = [...ja];
      if (n % 10 === 0) { nvGravar(); nvStatus(`Subindo imagens de @${k}… ${n}`); }
    }
    NV.dados.imgs[m.codigo] = [...ja];
  }
  nvGravar();
  return n;
}
// traz do Drive as imagens que faltam neste aparelho (só dos posts pedidos)
async function nvBaixarImagens(nome, codigos) {
  const quer = new Set(codigos);
  const pasta = await nvPastaImgs(nome);
  const lista = await dListar(`'${pasta}' in parents and trashed=false`);
  const porPost = new Map();
  for (const f of lista) { const [c, ...resto] = f.name.split('__'); if (!quer.has(c)) continue; if (!porPost.has(c)) porPost.set(c, []); porPost.get(c).push({ id: f.id, nome: resto.join('__') }); }
  let n = 0;
  for (const [c, fs] of porPost) {
    const m = memoria[c];
    const tem = new Set((m && m.imgs) || []);
    const novos = [];
    for (const f of fs) {
      if (tem.has(f.nome)) continue;
      const b = await dBaixar(f.id);
      novos.push({ nome: f.nome, blob: new Blob([b], { type: /\.png$/.test(f.nome) ? 'image/png' : 'image/jpeg' }) });
    }
    if (!novos.length) continue;
    const nomes = await juntarMidia(c, novos, null);
    if (m) m.imgs = nomes;
    NV.dados.imgs[c] = [...new Set([...(NV.dados.imgs[c] || []), ...fs.map((f) => f.nome)])];
    n += novos.length;
  }
  if (n) { nvGravar(); salvarMemoria(); }
  return n;
}

// ---------- índice geral + planilha ----------
const nvLink = (c, tipo) => `https://www.instagram.com/${tipo === 'carrossel' ? 'p' : 'reel'}/${c}/`;
function linhaIndice(m) {
  const carr = m.tipo === 'carrossel';
  const imgs = new Set([...(m.imgs || []), ...(NV.dados.imgs[m.codigo] || [])]);
  return {
    p: String(m.perfil || '').toLowerCase(), t: m.tipo || 'video', d: m.data || null, h: (typeof hlDe === 'function' ? hlDe(m) : m.headline) || '',
    v: m.views ?? null, c: m.curtidas ?? null, x: m.desemp ? m.desemp.x : null,
    f: carr ? 'n/a' : m.transcricao ? 'sim' : m.pulouFala ? 'não pedida' : 'sem fala',
    cp: [...imgs].some((n) => /^(capa|pag-)/.test(n)) || m.capaTexto ? 'sim' : 'não',
    pr: carr ? 'n/a' : [...imgs].some((n) => /^print-/.test(n)) ? 'sim' : 'não',
    em: m.em || null, ap: m.ap || (EH_PC ? 'PC' : 'celular'),
  };
}
async function nvIndice() {
  const d = NV.dados;
  const raiz = await nvRaiz();
  let rem = { posts: {}, registro: null };
  if (!d.indice) { const f = await dAchar('indice.json', raiz); if (f) d.indice = f.id; }
  if (d.indice) { try { rem = JSON.parse(dec.decode(await dBaixar(d.indice))) || rem; } catch (e) { if (e.status === 404) d.indice = null; } }
  const posts = { ...(rem.posts || {}) };
  for (const m of Object.values(memoria)) { if (!m.perfil) continue; const l = linhaIndice(m); const r = posts[m.codigo]; posts[m.codigo] = r && (r.em || 0) > (l.em || 0) ? { ...l, ...r, f: l.f === 'sim' ? 'sim' : r.f, cp: l.cp === 'sim' ? 'sim' : r.cp, pr: l.pr === 'sim' ? 'sim' : r.pr } : { ...r, ...l }; }
  if (rem.registro) somarRegistro(rem.registro, 'drive');
  const j = { transcritor: 1, em: Date.now(), posts, registro };
  const r = await dSubir('indice.json', raiz, 'application/json', JSON.stringify(j), d.indice);
  d.indice = r.id; d.nPosts = Object.keys(posts).length;
  NV.indice = posts;
  try { await IDB.guardar({ codigo: '__nuvemIdx', em: Date.now(), dados: posts }); } catch (e) {}
  nvGravar();
  await nvPlanilha(posts);
  return posts;
}
const nvData = (s) => (s ? new Date(s * 1000).toISOString().slice(0, 10) : '');
const nvQuando = (ms) => (ms ? new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
async function nvPlanilha(posts) {
  const d = NV.dados;
  const raiz = await nvRaiz();
  if (d.planilha) { const i = await dInfo(d.planilha); if (!i || i.trashed) d.planilha = null; }
  if (!d.planilha) {
    const f = await dAchar('Transcritor — Baixados', raiz, 'application/vnd.google-apps.spreadsheet');
    d.planilha = f ? f.id : (await gReq('POST', `${DRV}?fields=id`, { cab: { 'Content-Type': 'application/json' }, corpo: JSON.stringify({ name: 'Transcritor — Baixados', mimeType: 'application/vnd.google-apps.spreadsheet', parents: [raiz] }) })).json().id;
    nvGravar();
    try {
      await gReq('POST', `https://sheets.googleapis.com/v4/spreadsheets/${d.planilha}:batchUpdate`, { cab: { 'Content-Type': 'application/json' }, corpo: JSON.stringify({ requests: [
        { updateSheetProperties: { properties: { sheetId: 0, title: 'Baixados', gridProperties: { frozenRowCount: 1 } }, fields: 'title,gridProperties.frozenRowCount' } },
        { repeatCell: { range: { sheetId: 0, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: 'userEnteredFormat.textFormat.bold' } },
      ] }) });
    } catch (e) {}
  }
  const cab = ['Perfil', 'Headline', 'Tipo', 'Data do post', 'Views', 'Curtidas', 'Desempenho (x)', 'Transcrição', 'Capa', 'Prints', 'Baixado em', 'Aparelho', 'Link', 'Código'];
  const linhas = Object.entries(posts).sort((a, b) => (a[1].p || '').localeCompare(b[1].p || '') || (b[1].d || 0) - (a[1].d || 0))
    .map(([c, l]) => ['@' + (l.p || ''), l.h || '', l.t === 'carrossel' ? 'Carrossel' : 'Vídeo', nvData(l.d), l.v ?? '', l.c ?? '', l.x ?? '', l.f, l.cp, l.pr, nvQuando(l.em), l.ap || '', nvLink(c, l.t), c]);
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${d.planilha}/values`;
  await gReq('POST', `${base}/${encodeURIComponent('A2:N')}:clear`, { cab: { 'Content-Type': 'application/json' }, corpo: '{}' });
  await gReq('PUT', `${base}/${encodeURIComponent('A1')}?valueInputOption=RAW`, { cab: { 'Content-Type': 'application/json' }, corpo: JSON.stringify({ values: [cab, ...linhas] }) });
}

// ---------- registro (histórico de downloads) somado entre aparelhos ----------
function somarRegistro(reg, de) {
  for (const [k, v] of Object.entries(reg.posts || {})) if (!registro.posts[k] || (v.em || 0) > (registro.posts[k].em || 0)) registro.posts[k] = v;
  for (const [k, p] of Object.entries(reg.perfis || {})) {
    const r = regPerfil(k);
    r.titulo = r.titulo || p.titulo; r.nLidos = Math.max(r.nLidos || 0, p.nLidos || 0); r.lidoEm = Math.max(r.lidoEm || 0, p.lidoEm || 0) || undefined;
    const ids = new Set(r.downloads.map((x) => x.id));
    (p.downloads || []).forEach((x) => { if (!ids.has(x.id)) r.downloads.push({ ...x, outroAparelho: x.outroAparelho || de }); });
    r.downloads.sort((a, b) => b.em - a.em);
  }
  salvarRegistro();
}

// ---------- sincronizar ----------
function nvStatus(t, erro) {
  NV.msg = t || ''; if (erro !== undefined) NV.erro = erro || '';
  try { pintarNuvem(); } catch (e) {}
}
const perfisLocais = () => [...new Set(Object.values(memoria).map((m) => String(m.perfil || '').toLowerCase()).filter(Boolean))];
function nvExclusivo(fn) {
  const antes = NV.ocupado || Promise.resolve();
  const agora = antes.catch(() => {}).then(fn);
  NV.ocupado = agora.finally(() => { if (NV.ocupado === agora) NV.ocupado = null; });
  return agora;
}
// sincronia completa: puxa e sobe todos os perfis (os que mudaram), depois o índice e a planilha
function nvSincTudo(manual) {
  if (!nvTem()) return Promise.resolve();
  return nvExclusivo(async () => {
    try {
      nvStatus('Conferindo o Drive…', '');
      const raiz = await nvRaiz();
      const pastas = (await dListar(`'${raiz}' in parents and mimeType='${PASTA}' and trashed=false`)).filter((f) => f.name.startsWith('@'));
      const nomes = new Set([...perfisLocais(), ...pastas.map((f) => f.name.slice(1).toLowerCase())]);
      pastas.forEach((f) => { const p = NV.dados.perfis[f.name.slice(1).toLowerCase()] || (NV.dados.perfis[f.name.slice(1).toLowerCase()] = {}); p.pasta = p.pasta || f.id; });
      let chegaram = 0, subiram = 0, imgs = 0, i = 0;
      for (const nome of nomes) {
        i++;
        nvStatus(`Sincronizando @${nome} (${i}/${nomes.size})…`);
        const p = NV.dados.perfis[nome] || {};
        const locEm = Math.max(0, ...Object.values(memoria).filter((m) => String(m.perfil || '').toLowerCase() === nome).map((m) => m.em || 0));
        let remMod = null;
        if (p.dados) { const inf = await dInfo(p.dados); remMod = inf && !inf.trashed ? inf.modifiedTime : null; if (!remMod) p.dados = null; }
        if (manual || !p.dados || remMod !== p.remMod) chegaram += (await nvPuxarPerfil(nome)).novos;
        if (manual || locEm > (p.locEm || 0) || !p.dados) subiram += await nvSubirPerfil(nome);
        if (nvImgsLiberadas()) imgs += await nvSubirImagens(nome, 400);
      }
      nvStatus('Atualizando a planilha…');
      await nvIndice();
      NV.dados.ultima = Date.now(); nvGravar();
      nvStatus('', '');
      if (chegaram) { aviso(`☁ Chegaram ${chegaram} posts do Drive`); try { pintarPerfisInicio(); } catch (e) {} }
      else if (manual) aviso(`☁ Drive em dia · ${NV.dados.nPosts || 0} posts${imgs ? ` · ${imgs} imagens enviadas` : ''}`);
    } catch (e) { nvStatus('', (e && e.message) || 'erro'); if (manual) aviso('Drive: ' + ((e && e.message) || 'erro')); }
  });
}
// depois de baixar algo: sobe só o perfil que mudou (agrupado, para não subir a cada post)
function nvMarcar(perfil) {
  if (!nvTem() || !perfil) return;
  NV.sujos.add(String(perfil).toLowerCase());
  clearTimeout(NV.timer);
  NV.timer = setTimeout(() => nvExclusivo(async () => {
    const lista = [...NV.sujos]; NV.sujos.clear();
    try {
      for (const nome of lista) {
        nvStatus(`Enviando @${nome} ao Drive…`, '');
        await nvSubirPerfil(nome);
        if (nvImgsLiberadas()) await nvSubirImagens(nome, 400);
      }
      await nvIndice();
      NV.dados.ultima = Date.now(); nvGravar();
      nvStatus('', '');
    } catch (e) { lista.forEach((n) => NV.sujos.add(n)); nvStatus('', (e && e.message) || 'erro'); }
  }), 20000);
}
// antes de processar uma seleção: traz do Drive o que outro aparelho já fez
async function nvAntesDeBaixar(s) {
  if (!nvTem() || !s || !s.perfil || s.perfil.arquivo) return;
  const cods = s.itens.map((v) => v.codigo);
  const antes = cods.filter((c) => memoria[c] && memoria[c].em).length;
  try {
    await Promise.race([
      nvExclusivo(async () => {
        nvStatus(`Procurando @${s.perfil.nome} no Drive…`, '');
        await nvPuxarPerfil(s.perfil.nome);
        if (nvImgsLiberadas()) await nvBaixarImagens(s.perfil.nome, cods.filter((c) => memoria[c]));
        nvStatus('');
      }),
      dormir(45000),
    ]);
  } catch (e) { nvStatus('', (e && e.message) || 'erro'); return; }
  const depois = cods.filter((c) => memoria[c] && memoria[c].em).length;
  if (depois > antes) aviso(`☁ ${depois - antes} de ${cods.length} já estavam no Drive: resgatados, sem baixar de novo`);
}
// quantos posts deste perfil já estão no Drive (pelo índice)
function nvContaPerfil(nome) {
  const k = String(nome || '').toLowerCase();
  return NV.indice ? Object.values(NV.indice).filter((l) => l.p === k).length : 0;
}

// ---------- login ----------
async function nvEntrar() {
  if (!A.googleEntrar) { aviso('Atualize o app para usar o Drive'); return; }
  if (NV.estado.pc) {
    const id = ($('#in-g-id').value || '').trim(), seg = ($('#in-g-seg').value || '').trim();
    if (id || seg) { A.googleConfig(id, seg); $('#in-g-id').value = ''; $('#in-g-seg').value = ''; }
    nvLerEstado();
    if (!NV.estado.configurado) { aviso('Cole o ID e a chave secreta do cliente primeiro'); return; }
  }
  nvStatus(NV.estado.pc ? 'Abri o navegador: entre com a sua conta Google e volte aqui.' : 'Entrando…', '');
  const id = ++gSeq;
  const r = await new Promise((ok) => { gLogin.set(id, ok); A.googleEntrar(id); });
  nvLerEstado();
  if (!r.ok) { nvStatus('', 'Não entrou: ' + r.msg); return; }
  NV.estado.conectado = true;
  nvStatus('Conectado. Enviando o que já está neste aparelho…', '');
  nvSincTudo(true);
}
function nvSair() {
  if (A.googleSair) A.googleSair();
  nvLerEstado(); NV.estado.conectado = false;
  nvStatus('', '');
}

// ---------- tela (Ajustes › Google Drive) ----------
function pintarNuvem() {
  const el = $('#nv-status');
  if (!el) return;
  const e = NV.estado;
  const sup = !!A.gapi;
  $('#nv-pc').classList.toggle('oculto', !(sup && e.pc && !e.conectado));
  $('#btn-nv-entrar').classList.toggle('oculto', !sup || e.conectado);
  $('#btn-nv-sinc').classList.toggle('oculto', !e.conectado);
  $('#btn-nv-sair').classList.toggle('oculto', !e.conectado);
  $('#btn-nv-planilha').classList.toggle('oculto', !(e.conectado && NV.dados.planilha));
  const partes = [];
  if (!sup) partes.push('Esta versão não tem a ponte do Drive.');
  else if (!e.conectado) partes.push('Desconectado. Tudo continua salvo só neste aparelho.');
  else {
    partes.push(`<b>Conectado</b>${NV.dados.nPosts ? ` · ${NV.dados.nPosts} posts no Drive` : ''}`);
    if (NV.dados.ultima) partes.push(`Última sincronização: ${nvQuando(NV.dados.ultima)}`);
  }
  if (NV.msg) partes.push(`<span class="nv-msg">${esc(NV.msg)}</span>`);
  if (NV.erro) partes.push(`<span class="nv-erro">${esc(NV.erro)}</span>`);
  el.innerHTML = partes.join('<br>');
  $$('[data-grupo="nuvemImgs"] button').forEach((b) => b.classList.toggle('sel', b.dataset.v === (pref.nuvemImgs || 'wifi')));
  const chip = $('#bx-nuvem');
  if (chip) {
    chip.classList.toggle('oculto', !e.conectado);
    chip.textContent = NV.msg ? '☁ sincronizando…' : NV.erro ? '☁ erro no Drive' : `☁ Drive${NV.dados.ultima ? ' · ' + new Date(NV.dados.ultima).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''}`;
  }
}
$('#btn-nv-entrar').addEventListener('click', () => { A.toque(); nvEntrar(); });
$('#btn-nv-sinc').addEventListener('click', () => { A.toque(); nvSincTudo(true); });
$('#btn-nv-sair').addEventListener('click', () => { A.toque(); nvSair(); });
$('#btn-nv-planilha').addEventListener('click', () => { A.toque(); if (NV.dados.planilha) A.abrirLink(`https://docs.google.com/spreadsheets/d/${NV.dados.planilha}`); });
$('#btn-nv-guia').addEventListener('click', () => { A.toque(); abrirFolha('f-nuvem-guia'); });
const chipNv = $('#bx-nuvem');
if (chipNv) chipNv.addEventListener('click', () => { A.toque(); abrirFolha('f-ajustes'); });

// ---------- início ----------
nvLerEstado();
(async () => { try { const r = await IDB.pegar('__nuvemIdx'); if (r && r.dados) NV.indice = r.dados; } catch (e) {} })();
pintarNuvem();
setTimeout(() => { if (nvTem()) nvSincTudo(false); }, 6000);
setInterval(() => { if (nvTem() && !NV.ocupado) nvSincTudo(false); }, 15 * 60 * 1000);
