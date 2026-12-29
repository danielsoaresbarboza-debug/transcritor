'use strict';
// ============================================================
// Transcritor · lógica do app
// ============================================================
const A = window.Android || {
  logado: () => false, entrar() {}, sair() {}, copiar: (t) => navigator.clipboard && navigator.clipboard.writeText(t),
  aviso: (t) => console.log(t), toque() {}, manterTelaLigada() {}, abrirLink: (u) => window.open(u),
  salvar: () => '', compartilhar() {}, compartilharTexto() {}, colar: () => '', versao: () => 'web',
};
const EH_PC = !!(A.plataforma && A.plataforma() === 'pc');
const SIS = (() => { try { return JSON.parse((A.sistema && A.sistema()) || '{}'); } catch (e) { return {}; } })();
const EH_MAC = EH_PC && SIS.os === 'darwin';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cdn = (u) => (u ? '/cdn?u=' + encodeURIComponent(u) : '');

// ---------- preferências ----------
function ler(k, padrao) { try { const v = localStorage.getItem(k); return v == null ? padrao : JSON.parse(v); } catch (e) { return padrao; } }
function gravar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
const pref = Object.assign({ printsModo: 'rapido', gemTransc: true, texto: 'n', largura: 'a', enxuto: 'n', aoTerminar: 'ler', mini: 'm', fichaAberta: false, visao: 'ranking', tecAberto: false, gemini: '', qtd: 200, qualidade: 'rapida', idioma: 'pt', gpu: false, limite: 30, turbo: false, chave: '', prints: 3, lerTexto: true }, ler('pref', {}));
if (!pref.qtd || pref.qtd < 50) pref.qtd = 200;
pref.saida = Object.assign({ headline: true, legenda: true, transcricao: true, prints: false, insights: false, metricas: true }, pref.saida || {});
if ((pref.migModelo || 0) < 2) { pref.migModelo = 2; pref.qualidade = 'rapida'; pref.gpu = false; try { localStorage.setItem('pref', JSON.stringify(pref)); } catch (e) {} }
const turboLigado = () => !!(pref.turbo && pref.chave && A.groq);

const nomeArq = (v) => (v && v.arquivo ? (typeof v.arquivo === 'string' ? v.arquivo : v.arquivo.nome) : '');
// ---------- memória: vídeos já transcritos (nunca transcreve de novo) ----------
let memoria = ler('memoria', {});
// ---------- registro: o que já foi lido e baixado de cada perfil ----------
// perfis[nome] = { nome, titulo, primeiraVez, lidoEm, nLidos, leituras, downloads:[{id, em, n, codigos, ops, lote, pasta, arquivos, modo, sessao}] }
// posts[codigo] = { p: perfil, em, ops, vezes }
const registro = Object.assign({ perfis: {}, posts: {}, v: 1 }, ler('registro', {}));
const OPS_CURTAS = { headline: 'Headline', legenda: 'Legenda', transcricao: 'Transcrição', prints: 'Prints', insights: 'Relatório IA', metricas: 'Métricas' };
function salvarRegistro() {
  setTimeout(() => { try { pintarPerfisInicio(); } catch (e) {} }, 0);
  // limita o tamanho: guarda os 60 downloads mais recentes por perfil
  Object.values(registro.perfis).forEach((p) => { if (p.downloads && p.downloads.length > 60) p.downloads = p.downloads.slice(0, 60); });
  gravar('registro', registro);
}
const regPerfil = (nome) => {
  const k = String(nome || '').toLowerCase();
  return registro.perfis[k] || (registro.perfis[k] = { nome: k, primeiraVez: Date.now(), leituras: 0, downloads: [] });
};
function registrarLeitura(perfil, n) {
  if (!perfil || perfil.arquivo) return;
  const r = regPerfil(perfil.nome);
  r.titulo = perfil.titulo || r.titulo; r.lidoEm = Date.now(); r.nLidos = Math.max(r.nLidos || 0, n); r.leituras = (r.leituras || 0) + 1;
  salvarRegistro();
}
function registrarDownload(s, itens, modo, pasta, arquivos) {
  if (!s || !s.perfil || !itens.length) return;
  const r = regPerfil(s.perfil.nome);
  const ops = modo === 'tudo' ? Object.keys(OPS_CURTAS).filter((k) => (s.saida || {})[k]) : { textos: ['legenda', 'transcricao'], brutos: ['headline', 'legenda', 'transcricao'], csv: ['metricas'], capas: ['capas'], relatorio: ['insights'] }[modo] || [];
  const em = Date.now();
  // mesmo download refeito na mesma sessão e modo: atualiza em vez de repetir
  const ant = r.downloads.find((d) => d.sessao === s.id && d.modo === modo);
  const reg = { id: ant ? ant.id : em, em, n: itens.length, codigos: itens.map((v) => v.codigo), ops, lote: s.lote || '', pasta, arquivos, modo, sessao: s.id };
  if (ant) Object.assign(ant, reg); else r.downloads.unshift(reg);
  itens.forEach((v) => {
    const p = registro.posts[v.codigo] || { p: r.nome, vezes: 0, ops: [] };
    p.em = em; p.vezes = (p.vezes || 0) + (ant ? 0 : 1);
    p.ops = [...new Set([...(p.ops || []), ...ops])];
    registro.posts[v.codigo] = p;
  });
  salvarRegistro();
}
const baixado = (codigo) => registro.posts[codigo] || null;
const dataCurta = (ms) => new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
const dataHora = (ms) => new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
// primeira vez nesta versão: monta o registro a partir das sessões já guardadas
if (!registro.migrado) {
  try {
    ler('historico', []).slice().reverse().forEach((x) => {
      if (!x.perfil || x.perfil.arquivo) return;
      const it = (x.itens || []).filter((v) => v.estado === 'pronto');
      if (!it.length) return;
      const r = regPerfil(x.perfil.nome);
      r.titulo = x.perfil.titulo || r.titulo;
      if (!r.downloads.some((d) => d.sessao === x.id)) r.downloads.unshift({ id: x.id, em: x.fim || x.id, n: it.length, codigos: it.map((v) => v.codigo), ops: ['transcricao'], lote: '', pasta: '', arquivos: [], modo: 'antigo', sessao: x.id });
      it.forEach((v) => { if (!registro.posts[v.codigo]) registro.posts[v.codigo] = { p: r.nome, em: x.fim || x.id, vezes: 1, ops: ['transcricao'] }; });
    });
    Object.values(registro.perfis).forEach((p) => p.downloads.sort((a, b) => b.em - a.em));
  } catch (e) {}
  registro.migrado = true;
  salvarRegistro();
}
function lembrar(v, perfil) {
  memoria[v.codigo] = {
    codigo: v.codigo, perfil, descricao: v.descricao || '', transcricao: v.transcricao || '',
    data: v.data || null, duracao: v.duracao || null, views: v.views || null, em: Date.now(),
    arquivo: nomeArq(v) || undefined,
    tipo: v.tipo || undefined, capaTexto: v.capaTexto || undefined, headline: v.headline || (v.tipo === 'carrossel' ? AN.tituloDaPagina((v.paginas || [])[0]) : AN.headlineLimpa(v.capaTexto)) || undefined, nPaginas: v.nPaginas || undefined,
    paginas: v.tipo === 'carrossel' ? (v.paginas || []).map((p) => ({ texto: p.texto || '', estrutura: p.estrutura || undefined, visual: p.visual || undefined })) : undefined, semOcr: v.semOcr || undefined,
    imgs: v.imgs && v.imgs.length ? v.imgs : undefined,
    curtidas: v.curtidas ?? undefined, comentarios: v.comentarios ?? undefined, compartilhamentos: v.compartilhamentos ?? undefined,
    audio: v.audio || undefined, coautores: v.coautores || undefined, desemp: v.desemp || undefined,
    prints: v.prints && v.prints.length ? v.prints : undefined, cortesN: v.cortes ? v.cortes.length : undefined, cortesMin: v.cortesMin ?? undefined,
    falaInicio: falaInicial(v) || undefined, pulouFala: v.pulouFala || undefined,
    ap: (memoria[v.codigo] && memoria[v.codigo].ap) || (EH_PC ? 'PC' : 'celular'),
  };
  if (typeof nvMarcar === 'function') nvMarcar(perfil);
  const chaves = Object.keys(memoria);
  if (chaves.length > 8000) chaves.sort((a, b) => memoria[a].em - memoria[b].em).slice(0, chaves.length - 8000).forEach((k) => delete memoria[k]);
  salvarMemoria();
}
// a memória do que já foi transcrito fica no IndexedDB (o localStorage só aguenta poucos perfis)
let memTimer = null;
function salvarMemoria() {
  clearTimeout(memTimer);
  memTimer = setTimeout(async () => {
    try { await IDB.guardar({ codigo: '__memoria', em: Date.now(), dados: memoria }); try { localStorage.removeItem('memoria'); } catch (e) {} }
    catch (e) { gravar('memoria', memoria); }
  }, 1200);
}
setTimeout(async () => {
  try {
    const r = await IDB.pegar('__memoria');
    if (r && r.dados) for (const [k, v] of Object.entries(r.dados)) if (!memoria[k] || (v.em || 0) > (memoria[k].em || 0)) memoria[k] = v;
    if (ler('memoria', null)) salvarMemoria();
  } catch (e) {}
}, 0);
if (!Object.keys(memoria).length) {
  // primeira vez: aproveita o que já está no histórico
  for (const h of ler('historico', []).slice().reverse()) {
    for (const v of h.itens || []) if (v.estado === 'pronto' && v.codigo && !memoria[v.codigo]) {
      memoria[v.codigo] = { codigo: v.codigo, perfil: (h.perfil && h.perfil.nome) || '', descricao: v.descricao || '', transcricao: v.transcricao || '', data: v.data || null, duracao: v.duracao || null, views: v.views || null, em: h.fim || h.id || Date.now() };
    }
  }
  setTimeout(salvarMemoria, 0);
}
const jaFeito = (codigo) => !!(memoria[codigo] && memoria[codigo].em);
function acumulado() {
  return Object.values(memoria).sort((a, b) => b.em - a.em).slice(0, pref.limite || 30);
}
const salvarPref = () => gravar('pref', pref);

// ---------- estado ----------
const E = { perfil: null, videos: [], sel: new Set(), fila: [], rodando: false, cancelar: false, sessao: null };

// ---------- navegação ----------
let telaAtual = 'inicio';
const ABAS = ['inicio', 'baixados', 'biblioteca', 'headlines', 'descobrir'];
// telas de dentro de cada seção (o menu continua aceso na seção certa)
const SECAO = { videos: 'biblioteca', arquivo: 'biblioteca', resultado: 'biblioteca', busca: 'baixados', extrator: 'inicio' };
const telaLarga = () => innerWidth >= 1100;
function pintarAbas(nome) {
  const nav = $('#abas');
  if (!nav) return;
  // no PC o menu lateral fica em todas as telas; no celular, só nas seções principais
  nav.classList.toggle('oculto', !ABAS.includes(nome) && !telaLarga());
  const sec = ABAS.includes(nome) ? nome : SECAO[nome] || '';
  $$('#abas [data-aba]').forEach((b) => { const on = b.dataset.aba === sec; b.classList.toggle('sel', on); b.setAttribute('aria-current', on ? 'page' : 'false'); });
}
function ir(nome) {
  pintarAbas(nome);
  setTimeout(() => { try { pintarTarefas(true); } catch (e) {} }, 0);
  if (nome === telaAtual) return;
  const de = $('#v-' + telaAtual), para = $('#v-' + nome);
  de.classList.remove('ativa');
  para.classList.add('ativa');
  telaAtual = nome;
  $('.rolagem', para) && ($('.rolagem', para).scrollTop = $('.rolagem', para).scrollTop);
}
window.voltar = () => {
  const aberta = $('.folha.on');
  if (aberta) { fecharFolhas(); return true; }
  if (telaAtual === 'resultado') { if (!E.rodando) esquecerSessao(); ir(E.sessao && E.sessao.doHistorico ? 'inicio' : (E.videos.length ? 'videos' : 'inicio')); return true; }
  if (telaAtual === 'videos' && E.voltarPara === 'descobrir') { E.voltarPara = ''; ir('descobrir'); return true; }
  if (telaAtual === 'arquivo') { ir(E.voltarArquivo || 'biblioteca'); return true; }
  if (telaAtual === 'busca') { ir('baixados'); return true; }
  if (telaAtual === 'baixados') { ir('inicio'); return true; }
  if (telaAtual === 'videos' || telaAtual === 'extrator' || telaAtual === 'descobrir' || telaAtual === 'headlines' || telaAtual === 'biblioteca') { ir('inicio'); return true; }
  return false;
};
$$('[data-voltar]').forEach((b) => b.addEventListener('click', () => window.voltar()));

// ---------- avisos e folhas ----------
let tAviso;
function aviso(msg) {
  const el = $('#aviso'); el.textContent = msg; el.classList.add('on');
  clearTimeout(tAviso); tAviso = setTimeout(() => el.classList.remove('on'), msg.length > 60 ? 5000 : 2400);
}
function abrirFolha(id) { fecharFolhas(); $('#veu').classList.add('on'); $('#' + id).classList.add('on'); }
function fecharFolhas() { $('#veu').classList.remove('on'); $$('.folha').forEach((f) => f.classList.remove('on')); }
$('#veu').addEventListener('click', fecharFolhas);
$$('[data-fechar]').forEach((b) => b.addEventListener('click', fecharFolhas));

// ---------- conta ----------
function atualizarConta() {
  const on = !!A.logado();
  const chip = $('#chip-conta');
  chip.className = 'chip-conta' + (on ? ' on' : '');
  chip.innerHTML = `<i></i>${on ? 'Conectado' : 'Entrar'}`;
  $('#conta-box').innerHTML = on
    ? `<span>Instagram conectado</span><span><button type="button" id="btn-ver-ig2">Ver página</button> &nbsp; <button type="button" id="btn-sair">Sair</button></span>`
    : `<span>Sem conta conectada</span><button type="button" id="btn-entrar2">Entrar</button>`;
  const s = $('#btn-sair'); if (s) s.onclick = () => { A.sair(); atualizarConta(); aviso('Você saiu do Instagram'); };
  const e = $('#btn-entrar2'); if (e) e.onclick = () => A.entrar();
  const v = $('#btn-ver-ig2'); if (v) v.onclick = () => { fecharFolhas(); abrirInstagram(); };
}
$('#chip-conta').addEventListener('click', () => (A.logado() ? abrirFolha('f-ajustes') : A.entrar()));
$('#btn-login').addEventListener('click', () => { fecharFolhas(); A.entrar(); });
let depoisDoLogin = null;
window.aoEntrar = (ok) => {
  atualizarConta();
  if (ok) {
    aviso('Instagram conectado ✓');
    if (depoisDoLogin) { const f = depoisDoLogin; depoisDoLogin = null; f(); }
  }
};

// ---------- ajustes ----------
function pintarAjustes() {
  $$('[data-grupo="qualidade"] button').forEach((b) => b.classList.toggle('sel', b.dataset.v === pref.qualidade));
  $$('[data-grupo="idioma"] button').forEach((b) => b.classList.toggle('sel', b.dataset.v === pref.idioma));
  $$('[data-grupo="limite"] button').forEach((b) => b.classList.toggle('sel', +b.dataset.v === pref.limite));
  $$('[data-grupo="prints"] button').forEach((b) => b.classList.toggle('sel', +b.dataset.v === pref.prints));
  $$('[data-grupo="texto"] button').forEach((b) => b.classList.toggle('sel', b.dataset.v === pref.texto));
  $$('[data-grupo="largura"] button').forEach((b) => b.classList.toggle('sel', b.dataset.v === pref.largura));
  try { pintarResumoColeta(); } catch (e) {}
  if (typeof pintarNuvem === 'function') pintarNuvem();
  ['aoTerminar', 'mini', 'enxuto', 'printsModo'].forEach((g) => $$(`[data-grupo="${g}"] button`).forEach((b) => b.classList.toggle('sel', b.dataset.v === pref[g])));
  $('#chk-texto').checked = !!pref.lerTexto;
  $('#chk-turbo').checked = !!pref.turbo;
  $('#in-chave').value = pref.chave || '';
  $('#in-gemini').value = pref.gemini || '';
  $('#bloco-chave').classList.toggle('oculto', !pref.turbo);
  $('#mem-info').textContent = `${Object.keys(memoria).length} vídeos na memória · o arquivo leva os ${pref.limite} mais recentes`;
  $('#chk-gpu').checked = !!pref.gpu;
  $('#chk-gem-transc').checked = !!pref.gemTransc;
  $('#versao').textContent = 'Transcriptex ' + (A.versao ? A.versao() : '') + (EH_PC ? (EH_MAC ? ' · Mac' : ' · Windows') : ' · Android') + ' · mesma versão no celular e no PC';
}
$$('[data-grupo] button').forEach((b) => b.addEventListener('click', () => {
  const g = b.parentElement.dataset.grupo;
  pref[g] = g === 'limite' || g === 'prints' ? +b.dataset.v : b.dataset.v; salvarPref(); pintarAjustes(); aplicarAparencia(); A.toque();
}));
// aparência: tamanho do texto e largura do conteúdo (classes no <html>)
function aplicarAparencia() {
  const h = document.documentElement;
  h.classList.remove('txt-p', 'txt-g', 'larg-c', 'larg-l', 'mini-p', 'mini-g');
  if (pref.mini === 'p') h.classList.add('mini-p');
  if (pref.mini === 'g') h.classList.add('mini-g');
  if (pref.texto === 'p') h.classList.add('txt-p');
  if (pref.texto === 'g') h.classList.add('txt-g');
  if (pref.largura === 'c') h.classList.add('larg-c');
  if (pref.largura === 'l') h.classList.add('larg-l');
}
aplicarAparencia();
$('#chk-texto').addEventListener('change', (e) => { pref.lerTexto = e.target.checked; salvarPref(); });
let limparPend = false;
$('#btn-limpar-mem').addEventListener('click', () => {
  if (!limparPend) { limparPend = true; aviso('Toque de novo para apagar a memória'); setTimeout(() => { limparPend = false; }, 4000); return; }
  limparPend = false; Object.keys(memoria).forEach((k) => delete memoria[k]); salvarMemoria(); pintarAjustes(); aviso('Memória apagada');
});
$('#chk-gpu').addEventListener('change', (e) => { pref.gpu = e.target.checked; salvarPref(); });
$('#chk-gem-transc').addEventListener('change', (e) => { pref.gemTransc = e.target.checked; salvarPref(); if (e.target.checked && !pref.gemini) aviso('Coloque a chave do Gemini logo abaixo para usar'); });
$('#chk-turbo').addEventListener('change', (e) => {
  pref.turbo = e.target.checked; salvarPref(); pintarAjustes();
  if (pref.turbo && !pref.chave) setTimeout(() => $('#in-chave').focus(), 300);
});
$('#in-chave').addEventListener('change', (e) => { pref.chave = e.target.value.trim(); salvarPref(); aviso(pref.chave ? 'Chave salva ⚡' : 'Chave apagada'); });
$('#btn-colar-chave').addEventListener('click', () => {
  const t = (A.colar ? A.colar() : '').trim();
  if (!/^gsk_/.test(t)) return aviso('Copie a chave no site do Groq (começa com gsk_)');
  pref.chave = t; salvarPref(); pintarAjustes(); aviso('Chave salva ⚡');
});
$('#in-gemini').addEventListener('change', (e) => { pref.gemini = e.target.value.trim(); modelosGemini = null; salvarPref(); aviso(pref.gemini ? 'Chave do Gemini salva' : 'Chave do Gemini apagada'); });
$('#btn-colar-gemini').addEventListener('click', () => {
  const t = (A.colar ? A.colar() : '').trim();
  if (!t) return aviso('Nada copiado');
  $('#in-gemini').value = t; pref.gemini = t; modelosGemini = null; salvarPref(); aviso('Chave do Gemini salva');
});
$('#btn-criar-gemini').addEventListener('click', () => A.abrirLink('https://aistudio.google.com/apikey'));
$('#btn-testar-gemini').addEventListener('click', async () => {
  const t = $('#txt-teste-gemini'), b = $('#btn-testar-gemini');
  const chave = $('#in-gemini').value.trim();
  if (!chave) { t.className = 'erro'; t.textContent = 'Cole a chave primeiro'; return; }
  if (!A.http) { t.className = 'erro'; t.textContent = 'Só funciona no app'; return; }
  pref.gemini = chave; modelosGemini = null; salvarPref();
  b.disabled = true; t.className = ''; t.textContent = 'Testando…'; A.toque();
  try {
    const j = await geminiChat('Responda em JSON.', 'Responda {"ok":true}');
    t.className = j ? 'ok' : 'erro'; t.textContent = j ? `Funcionando ✓ (${modelosGemini[0]})` : 'Resposta estranha';
  } catch (e) {
    t.className = 'erro';
    t.textContent = e instanceof ErroChave ? 'Chave recusada. Confira se copiou inteira.' : 'Falhou: ' + ((e && e.message) || '').slice(0, 70);
  } finally { b.disabled = false; }
});
$('#btn-testar-chave').addEventListener('click', async () => {
  const t = $('#txt-teste-chave'), b = $('#btn-testar-chave');
  const chave = $('#in-chave').value.trim();
  if (!chave) { t.className = 'erro'; t.textContent = 'Cole a chave primeiro'; return; }
  if (!A.groq) { t.className = 'erro'; t.textContent = 'Só funciona no app'; return; }
  pref.chave = chave; salvarPref();
  b.disabled = true; t.className = ''; t.textContent = 'Testando…'; A.toque();
  const audio = new Float32Array(16000);
  for (let i = 0; i < audio.length; i++) audio[i] = Math.sin((i * 2 * Math.PI * 440) / 16000) * 0.1;
  try {
    await transcreverGroqUm(audio, 0);
    pref.turbo = true; salvarPref();
    t.className = 'ok'; t.textContent = 'Funcionando ✓ turbo ligado';
  } catch (e) {
    t.className = 'erro';
    t.textContent = e instanceof ErroChave ? 'Chave recusada. Confira se copiou inteira.' : 'Falhou: ' + ((e && e.message) || 'sem resposta').slice(0, 50);
  } finally { b.disabled = false; }
});
$('#btn-criar-chave').addEventListener('click', () => A.abrirLink('https://console.groq.com/keys'));
$('#btn-ajustes').addEventListener('click', () => { pintarAjustes(); abrirFolha('f-ajustes'); });
$('#btn-ajustes2').addEventListener('click', () => { pintarAjustes(); abrirFolha('f-ajustes'); });

// ---------- início ----------
function pintarQtd() { $$('#seg-qtd button').forEach((b) => b.classList.toggle('sel', +b.dataset.q === pref.qtd)); try { pintarResumoColeta(); } catch (e) {} }
$$('#seg-qtd button').forEach((b) => b.addEventListener('click', () => { pref.qtd = +b.dataset.q; salvarPref(); pintarQtd(); A.toque(); }));

function limparPerfil(t) {
  t = String(t || '').trim();
  const m = t.match(/instagram\.com\/(?!p\/|reel\/|reels\/|tv\/|stories\/)([A-Za-z0-9_.]+)/i);
  if (m) t = m[1];
  return t.replace(/^@/, '').split(/[?\s/]/)[0].toLowerCase();
}
$('#btn-colar').addEventListener('click', async () => {
  let t = '';
  try { t = A.colar ? A.colar() : ''; } catch (e) {}
  if (!t && navigator.clipboard) { try { t = await navigator.clipboard.readText(); } catch (e) {} }
  if (!t) return aviso('Nada copiado ainda');
  receberTexto(t, false);
});
$('#form-busca').addEventListener('submit', (e) => {
  e.preventDefault();
  const nome = limparPerfil($('#in-perfil').value);
  if (!nome) { $('#in-perfil').focus(); return aviso('Digite o @ do perfil'); }
  $('#in-perfil').value = nome;
  $('#in-perfil').blur();
  E.voltarPara = '';
  buscar(nome);
});

// recebe o que veio do "Compartilhar" do Instagram
async function receberTexto(t, buscarJa) {
  const reel = String(t).match(/instagram\.com\/(?:[A-Za-z0-9_.]+\/)?(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i);
  if (reel) {
    aviso('Descobrindo o autor do vídeo…');
    const dono = await donoDoPost(reel[1]);
    if (!dono) return aviso('Não consegui ver o autor. Compartilhe o perfil.');
    $('#in-perfil').value = dono;
    if (buscarJa) buscar(dono);
    return;
  }
  const nome = limparPerfil(t);
  if (!nome) return aviso('Não achei um perfil nesse texto');
  $('#in-perfil').value = nome;
  if (buscarJa) buscar(nome);
}
window.aoCompartilhar = (t) => { fecharFolhas(); ir('inicio'); receberTexto(t, true); };

// ---------- Instagram ----------
class ErroLogin extends Error {}
class ErroPerfil extends Error {}
class ErroPrivado extends Error {}
class ErroLimite extends Error {}
class ErroCaptura extends Error {}

// as buscas passam por uma página escondida do Instagram (igual ao site);
// se ela não responder, usa o caminho direto pelo app
const igPendentes = new Map();
let igSeq = 0;
window.igResposta = (id, status, texto) => {
  const p = igPendentes.get(id);
  if (p) { igPendentes.delete(id); p({ status, texto }); }
};
function viaPagina(caminho) {
  return new Promise((ok) => {
    const id = ++igSeq;
    igPendentes.set(id, ok);
    A.igFetch(id, caminho);
  });
}
async function viaDireto(caminho) {
  try {
    const r = await fetch('/ig/' + caminho, { cache: 'no-store' });
    return { status: r.status, texto: await r.text() };
  } catch (e) { return { status: 0, texto: String(e) }; }
}
let ultimoErro = '';
async function ig(caminho) {
  let r = A.igFetch ? await viaPagina(caminho) : { status: 0 };
  if (!r.status) r = await viaDireto(caminho);
  const { status, texto } = r;
  let j = null;
  try { j = JSON.parse(texto); } catch (e) {}
  ultimoErro = `HTTP ${status}${j && j.message ? ' · ' + j.message : ''}`;
  if (status === 404) throw new ErroPerfil();
  if (j && j.require_login) throw new ErroLogin();
  if (status === 429 || (j && /wait|aguarde|minut/i.test(j.message || ''))) throw new ErroLimite();
  if (status === 401 || status === 403) throw new ErroLogin();
  if (!j) throw status ? new ErroLogin() : new Error('sem conexão');
  if (j.status === 'fail') throw new Error(j.message || 'falha');
  return j;
}

// ---------- captura pela página escondida (o jeito principal) ----------
const cap = { midias: new Map(), usuarios: new Map(), estado: null, ouvintes: new Set() };
const avisarOuvintes = () => cap.ouvintes.forEach((f) => f());
window.igDados = (t) => {
  let d; try { d = JSON.parse(t); } catch (e) { return; }
  for (const m of d.m || []) {
    const a = cap.midias.get(m.codigo) || {};
    const pagAntes = a.paginas;
    for (const k in m) if (m[k] != null && m[k] !== '' && k !== 'ehVideo' && k !== 'ehCarrossel' && k !== 'paginas' && !(m.dom && a[k] != null)) a[k] = m[k];
    if (m.paginas && m.paginas.length && (!pagAntes || m.paginas.length >= pagAntes.length)) a.paginas = m.paginas;
    a.ehCarrossel = !!(a.ehCarrossel || m.ehCarrossel);
    a.ehVideo = !a.ehCarrossel && !!(a.ehVideo || m.ehVideo);
    if (a.ehCarrossel) a.video = null;
    cap.midias.set(m.codigo, a);
  }
  for (const u of d.u || []) {
    const k = u.username.toLowerCase();
    const atual = cap.usuarios.get(k) || {};
    for (const c in u) if (u[c] !== '' && u[c] != null) atual[c] = u[c];
    cap.usuarios.set(k, atual);
  }
  avisarOuvintes();
};
window.igEstadoPagina = (t) => { try { cap.estado = JSON.parse(t); } catch (e) {} avisarOuvintes(); };
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
function esperar(cond, ms) {
  return new Promise((ok) => {
    let fim = false;
    const t = setTimeout(() => { fim = true; cap.ouvintes.delete(f); ok(false); }, ms);
    const f = () => { if (!fim && cond()) { fim = true; cap.ouvintes.delete(f); clearTimeout(t); ok(true); } };
    cap.ouvintes.add(f); f();
  });
}
let filaIg = Promise.resolve();
function exclusivo(fn) { const p = filaIg.then(fn, fn); filaIg = p.catch(() => {}); return p; }
const temCaptura = () => !!(A.igAbrir && A.igRolar);

function erroDaPagina(e) {
  if (!e) return null;
  const p = e.path || '', t = e.texto || '';
  if (/^\/(accounts\/login|challenge|accounts\/suspended)/.test(p)) return new ErroLogin();
  if (!A.logado()) return new ErroLogin();
  if (/conta é privada|account is private|cuenta es privada/i.test(t)) return new ErroPrivado();
  if (/não está disponível|isn't available|no está disponible|page not found/i.test(t)) return new ErroPerfil();
  if (/tente novamente mais tarde|try again later|wait a few minutes|aguarde alguns minutos/i.test(t)) return new ErroLimite();
  return null;
}

// perfil que está aberto agora na página escondida (para "Carregar mais" continuar de onde parou)
let capPerfil = '';
let capApi = null;
function capturarPerfil(nome, alvo, continuar, opc) {
  const o = opc || {};
  return exclusivo(async () => {
    const reabrir = !continuar || capPerfil !== nome;
    if (reabrir) {
      cap.midias.clear(); cap.estado = null;
      A.igAbrir(`https://www.instagram.com/${nome}/`);
      capPerfil = nome;
    }
    const meus = () => [...cap.midias.values()].filter((m) => !m.dono || m.dono.toLowerCase() === nome);
    const itens = () => meus().filter((m) => m.ehVideo || m.ehCarrossel);
    const inicio = Date.now();
    const limite = o.tempo || (reabrir && continuar ? 90000 : 50000);
    let ultimo = -1, parado = 0, fim = false;
    if (reabrir || !capApi || capApi.nome !== nome) capApi = { nome, pk: null, max: null, acabou: false, ligado: false };
    // reserva: quando a rolagem para de trazer posts (no PC a página escondida às vezes não rola),
    // pede a próxima página do feed pelo mesmo endereço que o site usa ao rolar, no mesmo ritmo
    const paginaApi = async () => {
      if (capApi.acabou) return false;
      if (!capApi.pk) {
        const j = await ig(`api/v1/users/web_profile_info/?username=${encodeURIComponent(nome)}`);
        capApi.pk = j && j.data && j.data.user && j.data.user.id;
        if (!capApi.pk) { capApi.acabou = true; return false; }
      }
      const j = await ig(`api/v1/feed/user/${capApi.pk}/?count=12${capApi.max ? '&max_id=' + encodeURIComponent(capApi.max) : ''}`);
      capApi.max = j.next_max_id || null;
      if (!j.more_available || !capApi.max) capApi.acabou = true;
      return true;
    };
    while (Date.now() - inicio < limite) {
      await dormir(capApi.ligado ? 1800 : 1500);
      A.igPedirEstado();
      if (capApi.ligado) {
        try { await paginaApi(); } catch (e) { if (e instanceof ErroLimite) { fim = true; break; } capApi.acabou = true; }
        await esperar(() => false, 400);
        const n2 = itens().length;
        if (o.aoProgresso) o.aoProgresso(n2);
        if (n2 >= alvo || (o.parar && o.parar())) break;
        if (capApi.acabou) { fim = true; break; }
        continue;
      }
      const n = itens().length;
      if (!meus().length && Date.now() - inicio > 4000) {
        const err = erroDaPagina(cap.estado);
        if (err) throw err;
      }
      if (n >= alvo) break;
      if (o.parar && o.parar()) break;
      if (o.aoProgresso) o.aoProgresso(n);
      if (meus().length) {
        if (n === ultimo) {
          parado++;
          if (parado === 3 && !capApi.acabou) { capApi.ligado = true; continue; }
          if (parado === 6) {
            // o Instagram às vezes só carrega mais se a página subir e descer de novo
            if (A.igRolarVolta) { A.igRolarVolta(); continue; }
          }
          if (parado >= (o.paciencia || 9)) { fim = true; break; }
        } else parado = 0;
      } else if (Date.now() - inicio > 25000) break;
      ultimo = n;
      A.igRolar();
    }
    if (!meus().length) {
      capPerfil = '';
      const e = cap.estado || {};
      const err = new ErroCaptura('A página do perfil abriu, mas nenhum post apareceu.');
      err.detalhe = `Página: ${e.path || '?'} · Texto: ${(e.texto || '(vazia)').replace(/\s+/g, ' ').slice(0, 160)}`;
      throw err;
    }
    const u = cap.usuarios.get(nome) || {};
    if (u.privado && !meus().length) throw new ErroPrivado();
    const lista = itens().sort((a, b) => (b.data || 0) - (a.data || 0));
    return {
      perfil: { nome, titulo: u.full_name || nome, foto: u.foto || '', seguidores: u.seguidores ?? null, seguindo: u.seguindo ?? null, totalPosts: u.totalPosts ?? null, bio: u.bio || '', categoria: u.categoria || '', site: u.site || '', verificado: !!u.verificado },
      videos: lista.map(paraItem),
      limitado: false,
      fim,
    };
  });
}
function paraItem(m) {
  return {
    codigo: m.codigo, tipo: m.ehCarrossel ? 'carrossel' : 'video', thumb: m.thumb, capa: m.capa || m.thumb,
    video: m.ehCarrossel ? null : (m.video || null), descricao: m.descricao || '', data: m.data, duracao: m.duracao, views: m.views,
    nPaginas: m.nPaginas || (m.paginas ? m.paginas.length : null), paginas: m.paginas ? m.paginas.map((p) => ({ img: p.img, video: p.video })) : null,
    curtidas: m.curtidas ?? null, comentarios: m.comentarios ?? null, compartilhamentos: m.compartilhamentos ?? null,
    audio: m.audio || null, coautores: m.coautores || null, local: m.local || null, fixado: !!m.fixado,
  };
}

function capturarPost(codigo, cond) {
  return exclusivo(async () => {
    cap.estado = null;
    capPerfil = '';
    A.igAbrir(`https://www.instagram.com/p/${codigo}/`);
    const ok = await esperar(() => { const m = cap.midias.get(codigo); return !!(m && cond(m)); }, 20000);
    return ok ? cap.midias.get(codigo) : null;
  });
}

async function donoDoPost(codigo) {
  if (temCaptura()) {
    const m = await capturarPost(codigo, (x) => !!x.dono);
    return m ? m.dono.toLowerCase() : null;
  }
  try {
    const j = await ig(`p/${codigo}/?__a=1&__d=dis`);
    const it = (j.items && j.items[0]) || (j.graphql && j.graphql.shortcode_media);
    return (it && ((it.user && it.user.username) || (it.owner && it.owner.username))) || null;
  } catch (e) { return null; }
}

function deNo(n) {
  const leg = n.edge_media_to_caption && n.edge_media_to_caption.edges[0];
  return {
    codigo: n.shortcode, thumb: n.thumbnail_src || n.display_url, video: n.video_url || null,
    descricao: (leg && leg.node.text) || '', data: n.taken_at_timestamp, duracao: n.video_duration,
    views: n.video_view_count || n.video_play_count || null,
  };
}
function deItem(it) {
  const img = it.image_versions2 && it.image_versions2.candidates && it.image_versions2.candidates[0];
  const vid = it.video_versions && it.video_versions[0];
  return {
    codigo: it.code, thumb: img && img.url, video: vid ? vid.url : null,
    descricao: (it.caption && it.caption.text) || '', data: it.taken_at, duracao: it.video_duration,
    views: it.play_count || it.ig_play_count || it.view_count || null,
  };
}

async function buscarPerfil(nome, qtd, aoProgresso, parar) {
  if (temCaptura()) {
    return capturarPerfil(nome, qtd, false, { tempo: 40000 + qtd * 1300, paciencia: 12, aoProgresso, parar });
  }
  return buscarPerfilApi(nome, qtd);
}

async function buscarPerfilApi(nome, qtd) {
  const j = await ig('api/v1/users/web_profile_info/?username=' + encodeURIComponent(nome));
  const u = j && j.data && j.data.user;
  if (!u) throw new ErroPerfil();
  const perfil = { nome, id: u.id, titulo: u.full_name || nome, foto: u.profile_pic_url_hd || u.profile_pic_url, privado: u.is_private, total: (u.edge_owner_to_timeline_media || {}).count };
  if (u.is_private && !u.followed_by_viewer) throw new ErroPrivado();
  const vistos = new Set();
  const videos = [];
  for (const e of ((u.edge_owner_to_timeline_media || {}).edges || [])) {
    const n = e.node;
    if (n.is_video && !vistos.has(n.shortcode)) { vistos.add(n.shortcode); videos.push(deNo(n)); }
  }
  let limitado = false;
  const alvo = Math.max(qtd + 6, 12);
  if (videos.length < alvo) {
    if (A.logado()) {
      let maxId = '';
      for (let pag = 0; pag < 8 && videos.length < alvo; pag++) {
        let f;
        try { f = await ig(`api/v1/feed/user/${u.id}/?count=12${maxId ? '&max_id=' + encodeURIComponent(maxId) : ''}`); } catch (e) { break; }
        for (const it of f.items || []) {
          if (it.media_type === 2 && it.code && !vistos.has(it.code)) { vistos.add(it.code); videos.push(deItem(it)); }
        }
        if (!f.more_available || !f.next_max_id) break;
        maxId = f.next_max_id;
      }
    } else if (perfil.total > 12) {
      limitado = true;
    }
  }
  return { perfil, videos, limitado };
}

// ---------- busca ----------
let ultimaBusca = '';
$('#btn-ver-ig').addEventListener('click', () => { fecharFolhas(); A.igMostrar && A.igMostrar(true); });
$('#btn-tentar').addEventListener('click', () => { fecharFolhas(); if (ultimaBusca) buscar(ultimaBusca); });
function buscar(nome) {
  if (!A.logado()) { depoisDoLogin = () => buscar(nome); abrirFolha('f-login'); return; }
  A.toque();
  enfileirarPerfil(nome);
}

// ================= tarefas em segundo plano =================
// leitura: um perfil por vez (a página do Instagram é uma só); processamento: uma sessão por vez.
// As duas filas andam ao mesmo tempo: enquanto um perfil transcreve, o próximo já vai sendo lido.
const FILA = [];          // leituras: {id, nome, qtd, baixarTop, estado, n, msg, abrir}
const FILA_PROC = [];     // downloads esperando a sessão atual terminar: {id, nome, rotulo, montar}
let filaSeq = 0, filaRodando = false, procRodando = false;
const leituraAtiva = () => FILA.find((t) => t.estado === 'lendo');
const sessaoAtiva = () => rodando().length > 0;
function enfileirarPerfil(nome) {
  nome = nome.replace(/^@/, '').trim().toLowerCase();
  if (FILA.some((t) => t.nome === nome && (t.estado === 'fila' || t.estado === 'lendo'))) { aviso(`@${nome} já está na fila`); return; }
  const ocupada = !!leituraAtiva() || FILA.some((t) => t.estado === 'fila');
  const t = { id: ++filaSeq, nome, qtd: pref.qtd, baixarTop: pref.aoTerminar === 'top' || pref.aoTerminar === 'tudo', baixarTudo: pref.aoTerminar === 'tudo', estado: 'fila', n: 0, criada: Date.now(), abrir: !ocupada };
  FILA.push(t);
  aviso(ocupada ? `@${nome} entrou na fila · ${FILA.filter((x) => x.estado === 'fila').length}º` : `Lendo @${nome}… pode usar o app e sair dele, eu aviso quando terminar`);
  pintarTarefas(); checarBateria();
  rodarFila();
}
async function rodarFila() {
  if (filaRodando) return;
  filaRodando = true;
  try {
    for (;;) {
      const t = FILA.find((x) => x.estado === 'fila');
      if (!t) break;
      t.estado = 'lendo'; t.n = 0; t.inicio = Date.now();
      pintarTarefas(); notifGeral(true);
      try {
        const r = await buscarPerfil(t.nome, t.qtd, (n) => { t.n = n; pintarTarefas(true); notifGeral(); }, () => t.cancelar);
        if (t.cancelar) { t.estado = 'cancelado'; continue; }
        const g = await juntarComGuardado(t.nome, r, t.qtd);
        t.estado = 'pronto'; t.total = g.videos.length; t.fim = Date.now();
        const top = g.lotes[0] ? g.lotes[0].grupos.top.length : 0;
        avisarPronto(`@${t.nome} pronto ✓`, `${g.videos.length} posts lidos · Top ${top} marcado${t.baixarTudo ? ` · baixando os ${g.videos.length}` : t.baixarTop ? ' · baixando o Top ' + top : ''} · toque para abrir`, '@' + t.nome);
        if (t.baixarTop) enfileirarDownloadTop(t.nome, g, t.baixarTudo);
        // quem pediu e continua esperando na tela inicial vê o resultado na hora
        if (t.abrir && telaAtual === 'inicio' && !$('.folha.on')) abrirPerfilPronto(t.nome);
      } catch (e) {
        if (e instanceof ErroLogin) { t.estado = 'fila'; depoisDoLogin = () => rodarFila(); filaRodando = false; pintarTarefas(); notifGeral(true); abrirFolha('f-login'); return; }
        t.estado = 'erro';
        t.msg = e instanceof ErroPerfil ? 'perfil não encontrado' : e instanceof ErroPrivado ? 'perfil privado' : e instanceof ErroLimite ? 'o Instagram pediu uma pausa' : (e.message || 'erro');
        avisarPronto(`Não consegui ler @${t.nome}`, t.msg, 'tarefas');
        if (e instanceof ErroLimite) { FILA.filter((x) => x.estado === 'fila').forEach((x) => { x.estado = 'erro'; x.msg = 'parado: o Instagram pediu uma pausa'; }); }
      }
      pintarTarefas(); notifGeral(true);
    }
  } finally { filaRodando = false; pintarTarefas(); notifGeral(true); }
}
// junta o que acabou de ler com o que já estava guardado do perfil e classifica os lotes
async function juntarComGuardado(nome, r, qtd) {
  const guardado = await perfilGuardado(nome);
  const vistos = new Set(r.videos.map((v) => v.codigo));
  const maisNovoAntigo = Math.min(...r.videos.map((x) => x.data || Infinity));
  const antigos = guardado ? guardado.videos.filter((v) => !vistos.has(v.codigo) && (!r.videos.length || (v.data || 0) < maisNovoAntigo)) : [];
  const videos = [...r.videos, ...antigos];
  const tam = guardado && guardado.tam && antigos.length ? guardado.tam.slice() : [r.videos.length];
  const reg = { codigo: 'perfil:' + nome, em: Date.now(), perfil: r.perfil, videos: videos.map(paraItemLeve), tam, capturados: r.videos.length, limitado: r.limitado, fimFeed: r.fim, somados: antigos.length };
  await IDB.guardar(reg).catch(() => {});
  registrarLeitura(r.perfil, videos.length);
  const copia = videos.map((v) => ({ ...v }));
  const lotes = AN.dividirLotes(copia, tam).map((l) => Object.assign(l, AN.agruparLote(l.itens)));
  return { videos: copia, lotes, reg };
}
async function abrirPerfilPronto(nome) {
  const g = await perfilGuardado(nome);
  if (!g) { aviso('Não achei esse perfil guardado. Busque de novo.'); return; }
  E.perfil = g.perfil; E.videos = g.videos.map((v) => ({ ...v })); E.capturados = g.capturados || g.videos.length;
  E.lotesTam = (g.tam || [pref.qtd]).slice(); E.loteSel = 1; filtro = 'tudo';
  marcarNovos(); classificar();
  // tudo o que foi carregado já vem marcado; quem não quiser tudo escolhe "Só Top 20" ou desmarca
  E.sel = new Set(E.videos.map((v) => v.codigo));
  const t = FILA.find((x) => x.nome === nome && x.estado === 'pronto'); if (t) t.visto = true;
  pintarVideos(g.limitado, g.fimFeed);
  ir('videos');
  if (g.somados) setTimeout(() => aviso(`Somei ${g.somados} posts mais antigos que você já tinha lido`), 400);
  pintarTarefas();
  preaquecer();
}
// Top 20 do lote 1, com as opções marcadas no tecladinho
function enfileirarDownloadTop(nome, g, tudo) {
  const l = g.lotes[0];
  if (!l) return;
  const itens = tudo ? g.lotes.flatMap((x) => AN.ORDEM_GRUPOS.flatMap((k) => x.grupos[k])) : AN.ORDEM_GRUPOS.flatMap((k) => l.grupos[k]).filter((v) => v.grupo === 'top');
  if (!itens.length) return;
  enfileirarSessao({ perfil: g.reg.perfil, ficha: null, itens, saida: { ...pref.saida }, lote: tudo ? `todos (${itens.length} posts)` : `${l.n} (posts ${l.ini}–${l.fim})`, medianas: l.medianas, rotulo: tudo ? `${itens.length} posts de @${nome}` : `Top ${itens.length} de @${nome}` });
}
// uma sessão por vez: se já tem uma rodando, entra na fila de downloads
function enfileirarSessao(d) {
  FILA_PROC.push({ id: ++filaSeq, ...d, estado: 'fila' });
  if (rodando().length >= MAX_SESSOES) aviso(`${d.rotulo} entrou na fila de downloads`);
  pintarTarefas();
  rodarProc();
}
async function rodarProc() {
  if (procRodando) return;
  procRodando = true;
  try {
    for (;;) {
      const d = FILA_PROC.find((x) => x.estado === 'fila');
      if (!d) break;
      // vários perfis ao mesmo tempo (até 2 no celular e 3 no PC); as etapas dividem os limites
      while (rodando().length >= MAX_SESSOES) await dormir(1500);
      d.estado = 'rodando';
      d.s = iniciarSessao(d, false);
      pintarTarefas();
      const s = d.s;
      (async () => { await dormir(800); while (!s.fim || s.exportando) await dormir(1500); d.estado = s.cancelar ? 'cancelado' : 'pronto'; pintarTarefas(); })();
      await dormir(1200);
    }
  } finally { procRodando = false; pintarTarefas(); }
}
let sessSeq = 0;
function iniciarSessao(d, mostrar) {
  const itens = d.itens.map((v) => ({ ...v, paginas: v.paginas ? v.paginas.map((p) => ({ ...p })) : null, estado: 'fila', transcricao: '', et: null }));
  const s = { id: Date.now() + (++sessSeq), perfil: d.perfil, ficha: d.ficha || null, itens, inicio: Date.now(), fim: null, doHistorico: false, saida: d.saida, autoBaixar: true, lote: d.lote || '', medianas: d.medianas || null, rotuloFila: d.rotulo };
  // só troca a tela de resultado se ninguém estiver olhando outra sessão em andamento
  if (mostrar || !E.sessao || E.sessao.fim || E.sessao.doHistorico || telaAtual !== 'resultado') { E.sessao = s; pintarResultado(); }
  if (mostrar) ir('resultado');
  rodar(s);
  return s;
}
function pararTudo() {
  FILA.forEach((t) => { if (t.estado === 'fila') t.estado = 'cancelado'; if (t.estado === 'lendo') t.cancelar = true; });
  FILA_PROC.forEach((d) => { if (d.estado === 'fila') d.estado = 'cancelado'; });
  if (E.rodando) { E.cancelar = true; SESSOES.forEach((x) => { x.cancelar = true; }); }
  pararLote = true;
  aviso('Parei as tarefas');
  pintarTarefas(); notifGeral(true);
}
window.pararTudo = pararTudo;
window.abrirDoAviso = (alvo) => {
  if (alvo === 'tarefas') { abrirFolha('f-tarefas'); return; }
  if (alvo === 'sessao' || String(alvo).startsWith('sessao:')) {
    const id = String(alvo).split(':')[1];
    const s = id && (SESSOES.find((x) => String(x.id) === id) || (ler('historico', []).find((x) => String(x.id) === id)));
    if (s) E.sessao = SESSOES.includes(s) ? s : { ...s, doHistorico: true };
    if (E.sessao) { pintarResultado(); ir('resultado'); }
    return;
  }
  if (alvo && alvo[0] === '@') abrirPerfilPronto(alvo.slice(1));
};
// notificação única no celular: o que está lendo + o que está transcrevendo
let notifLigada = false, notifUlt = 0;
function notifGeral(forcar) {
  if (!A.notificar) return;
  if (!forcar && Date.now() - notifUlt < 1500) return;
  notifUlt = Date.now();
  const t = leituraAtiva();
  const ss = rodando();
  const espera = FILA.filter((x) => x.estado === 'fila').length + FILA_PROC.filter((x) => x.estado === 'fila').length;
  try { A.trabalhando && A.trabalhando(!!t); } catch (e) {}
  if (!t && !ss.length) { if (notifLigada) { try { A.notificar('parar', '', '', 0, 0); } catch (e) {} notifLigada = false; } return; }
  const soma = (k) => ss.reduce((a, x) => { const c = contaEtapa(x, k); return { tot: a.tot + c.tot, feitos: a.feitos + c.feitos }; }, { tot: 0, feitos: 0 });
  const tx = soma('texto'), cp = soma('capa'), pr = soma('prints');
  const partes = [];
  if (t) partes.push(`Lendo @${t.nome} · ${t.n} de ${t.qtd}`);
  if (ss.length) partes.push(`${ss.length > 1 ? ss.length + ' perfis · ' : '@' + ss[0].perfil.nome + ' · '}${[tx.tot ? `falas ${tx.feitos}/${tx.tot}` : '', cp.tot ? `capas ${cp.feitos}/${cp.tot}` : '', pr.tot ? `prints ${pr.feitos}/${pr.tot}` : ''].filter(Boolean).join(' · ')}`);
  const titulo = partes[0];
  const texto = [partes[1], espera ? `${espera} na fila` : ''].filter(Boolean).join(' · ') || 'Pode usar o celular normalmente';
  const tot = tx.tot + cp.tot + pr.tot, fe = tx.feitos + cp.feitos + pr.feitos;
  const atual = t ? t.n : fe, total = t ? t.qtd : Math.max(1, tot);
  try { A.notificar(notifLigada ? 'progresso' : 'inicio', titulo, texto, atual, total); notifLigada = true; } catch (e) {}
}
function avisarPronto(titulo, texto, alvo) {
  try { A.notificar && A.notificar('pronto:' + alvo, titulo, texto, 1, 1); } catch (e) {}
}
// economia de bateria: alguns celulares fecham o app em segundo plano mesmo com a notificação
let bateriaAvisada = false;
function checarBateria() {
  if (bateriaAvisada || !A.semEconomia) return;
  bateriaAvisada = true;
  try { if (A.semEconomia()) return; } catch (e) { return; }
  setTimeout(() => abrirFolha('f-bateria'), 900);
}
// pílula no topo + folha de tarefas
function pintarTarefas(leve) {
  const t = leituraAtiva();
  const ss = rodando();
  const s = ss[0] || null;
  const espera = FILA.filter((x) => x.estado === 'fila').length + FILA_PROC.filter((x) => x.estado === 'fila').length;
  const novos = FILA.filter((x) => x.estado === 'pronto' && !x.visto).length;
  const pil = $('#pilula');
  const partes = [];
  if (t) partes.push(`lendo @${t.nome} ${t.n}/${t.qtd}`);
  if (ss.length) { const tx = ss.reduce((a, x) => a + x.itens.filter((v) => v.estado === 'pronto').length, 0), tot = ss.reduce((a, x) => a + x.itens.length, 0); partes.push(`${ss.length > 1 ? ss.length + ' perfis' : '@' + s.perfil.nome} ${tx}/${tot}`); }
  if (espera) partes.push(`${espera} na fila`);
  if (!partes.length && novos) partes.push(`${novos} pronto${novos > 1 ? 's' : ''} para abrir`);
  pil.classList.toggle('oculto', !partes.length || (telaAtual === 'resultado' && !t) || telaLarga());
  document.documentElement.classList.toggle('com-pilula', !pil.classList.contains('oculto'));
  pil.classList.toggle('ativo', !!(t || s));
  $('#pilula-txt').textContent = partes.join(' · ');
  const at = $('#abas-tarefas');
  if (at) {
    const barra = (pct) => `<div class="barra"><i style="width:${Math.max(3, Math.min(100, pct))}%"></i></div>`;
    at.innerHTML = (t || ss.length || espera || novos) ? `<div class="rotulo">Tarefas</div>${t ? `<button type="button" class="at-item" data-at><b>@${esc(t.nome)}</b><small>lendo ${t.n}/${t.qtd}</small>${barra((t.n / t.qtd) * 100)}</button>` : ''}${ss.map((x) => { const tot = x.itens.length, ok = x.itens.filter((v) => v.estado === 'pronto').length; return `<button type="button" class="at-item" data-at><b>@${esc(x.perfil.nome)}</b><small>${ok}/${tot} prontos${x.pausarImagens ? ' · imagens pausadas' : ''}</small>${barra((ok / tot) * 100)}</button>`; }).join('')}${espera ? `<small class="at-fila">${espera} na fila</small>` : ''}${!t && !ss.length && novos ? `<button type="button" class="at-item" data-at><small>${novos} pronto${novos > 1 ? 's' : ''} para abrir</small></button>` : ''}` : '';
    $$('#abas-tarefas [data-at]').forEach((b) => (b.onclick = () => { A.toque(); pintarTarefas(); abrirFolha('f-tarefas'); }));
  }
  if (leve && (!$('#f-tarefas').classList.contains('on') || Date.now() - (pintarTarefas.ult || 0) < 700)) return;
  pintarTarefas.ult = Date.now();
  const linhas = [];
  // processando agora: uma barra por etapa, para cada perfil
  ss.forEach((x) => {
    linhas.push(`<div class="tarefa proc"><div><b>@${esc(x.perfil.nome)} · ${x.itens.length} posts</b><small>${x.textosEntregues ? 'textos já salvos · ' : ''}começou ${new Date(x.inicio).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</small>
      <div class="etapas">${htmlEtapas(x)}</div></div><button type="button" class="mini-bt" data-ver-s="${x.id}">Ver</button></div>`);
  });
  FILA.slice().reverse().forEach((x) => {
    if (x.estado === 'lendo') { linhas.unshift(`<div class="tarefa proc"><div><b>@${esc(x.nome)} · lendo o perfil</b><small>${x.n} de ${x.qtd} posts</small><div class="etapas"><div class="etapa"><div class="barra"><i style="width:${Math.min(100, Math.round((x.n / x.qtd) * 100))}%"></i></div></div></div></div><button type="button" class="mini-bt" data-cancelar="${x.id}">Cancelar</button></div>`); return; }
    const est = { fila: 'na fila', lendo: `lendo ${x.n} de ${x.qtd}`, pronto: `${x.total} posts lidos`, erro: x.msg || 'erro', cancelado: 'cancelada' }[x.estado];
    linhas.push(`<div class="tarefa t-${x.estado}"><div><b>@${esc(x.nome)}</b><small>${esc(est)}${x.baixarTudo ? ' · baixar tudo' : x.baixarTop ? ' · baixar o Top 20' : ''}</small></div>
      ${x.estado === 'pronto' ? `<button type="button" class="mini-bt" data-abrir="${esc(x.nome)}">Abrir</button>` : ''}
      ${x.estado === 'fila' ? `<button type="button" class="mini-bt" data-subir="${x.id}" aria-label="Subir na fila">↑</button>` : ''}
      ${x.estado === 'fila' || x.estado === 'lendo' ? `<button type="button" class="mini-bt" data-cancelar="${x.id}">Cancelar</button>` : ''}
      ${x.estado === 'erro' || x.estado === 'cancelado' ? `<button type="button" class="mini-bt" data-refazer="${esc(x.nome)}">Tentar de novo</button>` : ''}</div>`);
  });
  FILA_PROC.slice().reverse().forEach((d) => {
    if (d.estado === 'rodando') return;
    const est = { fila: 'esperando a vez', rodando: 'baixando agora', pronto: 'pronto · arquivos em Downloads', cancelado: 'cancelado' }[d.estado];
    linhas.push(`<div class="tarefa t-${d.estado}"><div><b>${esc(d.rotulo)}</b><small>${est}</small></div>${d.estado === 'rodando' || d.estado === 'pronto' ? '<button type="button" class="mini-bt" data-sessao>Ver</button>' : ''}${d.estado === 'fila' ? `<button type="button" class="mini-bt" data-cancproc="${d.id}">Cancelar</button>` : ''}</div>`);
  });
  $('#lista-tarefas').innerHTML = linhas.join('') || '<p class="vazio-tarefas">Nenhuma tarefa. Busque um @ na tela inicial: ele entra aqui e você pode continuar usando o celular.</p>';
  $('#btn-parar-tudo').classList.toggle('oculto', !(t || s || espera));
  ligarEtapas($('#lista-tarefas'));
  $$('#lista-tarefas [data-ver-s]').forEach((b) => (b.onclick = () => { const x = SESSOES.find((y) => String(y.id) === b.dataset.verS); if (!x) return; fecharFolhas(); E.sessao = x; pintarResultado(); ir('resultado'); }));
  $$('#lista-tarefas [data-abrir]').forEach((b) => (b.onclick = () => { fecharFolhas(); abrirPerfilPronto(b.dataset.abrir); }));
  $$('#lista-tarefas [data-cancelar]').forEach((b) => (b.onclick = () => { const x = FILA.find((y) => y.id === +b.dataset.cancelar); if (x) { if (x.estado === 'lendo') x.cancelar = true; else x.estado = 'cancelado'; } A.toque(); pintarTarefas(); }));
  $$('#lista-tarefas [data-subir]').forEach((b) => (b.onclick = () => { const i = FILA.findIndex((y) => y.id === +b.dataset.subir); const j = FILA.findIndex((y, k) => k < i && y.estado === 'fila'); if (i > 0 && j >= 0) { const [x] = FILA.splice(i, 1); FILA.splice(j, 0, x); } A.toque(); pintarTarefas(); }));
  $$('#lista-tarefas [data-refazer]').forEach((b) => (b.onclick = () => { A.toque(); enfileirarPerfil(b.dataset.refazer); }));
  $$('#lista-tarefas [data-cancproc]').forEach((b) => (b.onclick = () => { const d = FILA_PROC.find((y) => y.id === +b.dataset.cancproc); if (d) d.estado = 'cancelado'; pintarTarefas(); }));
  $$('#lista-tarefas [data-sessao]').forEach((b) => (b.onclick = () => { fecharFolhas(); pintarResultado(); ir('resultado'); }));
}
$('#pilula').addEventListener('click', () => { A.toque(); pintarTarefas(); abrirFolha('f-tarefas'); });
$('#btn-parar-tudo').addEventListener('click', () => { A.toque(); pararTudo(); });
$('#btn-bateria').addEventListener('click', () => { fecharFolhas(); try { A.pedirSemEconomia && A.pedirSemEconomia(); } catch (e) {} });

function fmtDur(s) { if (!s) return ''; s = Math.round(s); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
function fmtNum(n) {
  if (!n) return '';
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.0', '').replace('.', ',') + ' mi';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace('.0', '').replace('.', ',') + ' mil';
  return String(n);
}
function fmtData(ts) { if (!ts) return ''; const d = new Date(ts * 1000); return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', ''); }
function avatar(p) {
  return p.foto ? `<img src="${cdn(p.foto)}" alt="" onerror="this.outerHTML='<span class=av>${esc(p.nome[0].toUpperCase())}</span>'">` : `<span class="av">${esc(p.nome[0].toUpperCase())}</span>`;
}

const ehCarr = (v) => v && v.tipo === 'carrossel';
let filtro = 'tudo';
const passaFiltro = (v) => (filtro === 'novos' ? v.novo : filtro === 'naobaixados' ? !baixado(v.codigo) : filtro === 'baixados' ? !!baixado(v.codigo) : filtro === 'tudo' || (filtro === 'carrossel') === ehCarr(v));
const loteAtual = () => (E.lotes || []).find((l) => l.n === E.loteSel) || (E.lotes || [])[0] || null;
// ranking: grupos em ordem (melhores primeiro); linha do tempo: do mais novo ao mais antigo
function visiveis() {
  const l = loteAtual();
  if (!l) return E.videos.filter(passaFiltro);
  if (pref.visao === 'tempo') return l.itens.filter(passaFiltro).sort((a, b) => (b.data || 0) - (a.data || 0));
  return AN.ORDEM_GRUPOS.flatMap((g) => l.grupos[g].filter(passaFiltro));
}
// divide o feed em lotes e classifica cada lote separadamente
function classificar() {
  if (!E.lotesTam || !E.lotesTam.length) E.lotesTam = [E.videos.length];
  // cada lote = uma carga (a primeira, depois cada "Mais 100/200"); sobras pequenas entram no lote anterior
  const t = E.lotesTam.filter((x) => x > 0);
  const soma = t.reduce((a, b) => a + b, 0);
  if (soma < E.videos.length) t.push(E.videos.length - soma);
  for (let i = t.length - 1; i > 0; i--) if (t[i] < 30) { t[i - 1] += t[i]; t.splice(i, 1); }
  E.lotesTam = t.length ? t : [E.videos.length];
  E.lotes = AN.dividirLotes(E.videos, E.lotesTam).map((l) => Object.assign(l, AN.agruparLote(l.itens)));
}
async function perfilGuardado(nome) {
  try { const r = await IDB.pegar('perfil:' + nome.toLowerCase()); return r && Array.isArray(r.videos) ? r : null; } catch (e) { return null; }
}
function guardarPerfil() {
  if (!E.perfil || !E.videos.length || E.perfil.arquivo) return;
  const leve = E.videos.map((v) => { const c = paraItemLeve(v); return c; });
  IDB.guardar({ codigo: 'perfil:' + E.perfil.nome.toLowerCase(), em: Date.now(), perfil: E.perfil, videos: leve, tam: E.lotesTam }).catch(() => {});
}
const paraItemLeve = (v) => ({ codigo: v.codigo, tipo: v.tipo, thumb: v.thumb, capa: v.capa, video: v.video, descricao: v.descricao, data: v.data, duracao: v.duracao, views: v.views, nPaginas: v.nPaginas, paginas: v.paginas ? v.paginas.map((p) => ({ img: p.img, video: p.video })) : null, curtidas: v.curtidas, comentarios: v.comentarios, compartilhamentos: v.compartilhamentos, audio: v.audio, coautores: v.coautores, local: v.local, fixado: v.fixado });

// ---------- análise: desempenho, ficha do perfil e etiquetas ----------
const mediana = (xs) => {
  const a = xs.filter((x) => typeof x === 'number' && x > 0).sort((p, q) => p - q);
  if (!a.length) return null;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const fmtX = (x) => String(Math.round(Number(x) * 10) / 10).replace('.', ',') + '×';
// compara cada post com a mediana do próprio perfil (vídeo: views; carrossel: curtidas)
// fórmula documentada em analise.js (AN.FORMULA)
function calcularDesempenho(lista) { return AN.calcularDesempenho(lista); }
let etiquetas = ler('etiquetas', {});
const etiquetasDe = (nome) => etiquetas[(nome || '').toLowerCase()] || [];
function fichaPerfil(p, lista) {
  const m = calcularDesempenho(lista);
  const datas = lista.map((v) => v.data).filter(Boolean).sort((a, b) => a - b);
  let porSemana = null;
  if (datas.length >= 3) {
    const dias = (datas[datas.length - 1] - datas[0]) / 86400;
    if (dias > 0) porSemana = Math.round(((datas.length - 1) / dias) * 7 * 10) / 10;
  }
  const nc = lista.filter(ehCarr).length;
  const eng = p.seguidores ? mediana(lista.map((v) => (v.curtidas != null ? ((v.curtidas + (v.comentarios || 0)) / p.seguidores) * 100 : null))) : null;
  return {
    seguidores: p.seguidores ?? null, seguindo: p.seguindo ?? null, totalPosts: p.totalPosts ?? null,
    bio: p.bio || '', categoria: p.categoria || '', site: p.site || '', verificado: !!p.verificado,
    analisados: lista.length, videos: lista.length - nc, carrosseis: nc, postsPorSemana: porSemana,
    medianaViews: m.medViews ? Math.round(m.medViews) : null, medianaCurtidasVideo: m.medCurtV ? Math.round(m.medCurtV) : null,
    medianaCurtidasCarrossel: m.medCurtC && lista.filter((v) => ehCarr(v) && v.curtidas).length >= 3 ? Math.round(m.medCurtC) : null,
    engajamento: eng ? Math.round(eng * 100) / 100 : null,
    foraDaCurva: lista.filter((v) => v.desemp && v.desemp.x >= 2).length,
    etiquetas: etiquetasDe(p.nome),
  };
}
function pintarFicha() {
  const p = E.perfil, f = E.ficha, el = $('#ficha');
  if (!p || !f || !E.videos.length) { el.classList.add('oculto'); return; }
  const it = [
    f.seguidores != null ? `<span><b>${fmtNum(f.seguidores)}</b> seguidores</span>` : '',
    f.totalPosts != null ? `<span><b>${fmtNum(f.totalPosts)}</b> posts</span>` : '',
    f.postsPorSemana != null ? `<span><b>${String(f.postsPorSemana).replace('.', ',')}</b> posts/semana</span>` : '',
    f.medianaViews ? `<span>mediana <b>${fmtNum(f.medianaViews)}</b> views</span>` : '',
    f.engajamento != null ? `<span>engajamento <b>${String(f.engajamento).replace('.', ',')}%</b></span>` : '',
    f.foraDaCurva ? `<span>🔥 <b>${f.foraDaCurva}</b> fora da curva</span>` : '',
  ].filter(Boolean).join('');
  const minhas = etiquetasDe(p.nome);
  const todas = [...new Set(Object.values(etiquetas).flat())].filter((t) => !minhas.includes(t)).slice(0, 6);
  const rp = registro.perfis[p.nome.toLowerCase()];
  const nBx = E.videos.filter((v) => baixado(v.codigo)).length;
  const curto = [nBx ? `⬇ <b>${nBx}</b> baixados` : '', f.seguidores != null ? `<b>${fmtNum(f.seguidores)}</b> seguidores` : '', f.medianaViews ? `mediana <b>${fmtNum(f.medianaViews)}</b>` : '', f.foraDaCurva ? `🔥 <b>${f.foraDaCurva}</b>` : ''].filter(Boolean).join(' · ');
  el.classList.toggle('aberta', !!pref.fichaAberta);
  el.innerHTML = `<button type="button" class="ficha-resumo" id="ficha-resumo" aria-expanded="${!!pref.fichaAberta}"><span>${curto || 'Perfil'}</span><i>${pref.fichaAberta ? 'menos ▴' : 'detalhes ▾'}</i></button>
    <div class="ficha-mais"><div class="nums">${it || '<span>Sem números do perfil ainda</span>'}</div>
    ${f.categoria || f.bio ? `<div class="bio">${esc([f.categoria, f.bio].filter(Boolean).join(' · '))}</div>` : ''}
    <div class="etqs">${minhas.map((t) => `<button type="button" class="etq" data-tira="${esc(t)}">${esc(t)}<i>×</i></button>`).join('')}
      ${todas.map((t) => `<button type="button" class="etq sug" data-poe="${esc(t)}">+ ${esc(t)}</button>`).join('')}
      <button type="button" class="etq add" id="btn-etq">+ etiqueta</button></div>
    <button type="button" class="acomp-btn ${acomp[p.nome.toLowerCase()] ? 'on' : ''}" id="btn-acomp">${acomp[p.nome.toLowerCase()] ? '★ Acompanhando toda semana' : '☆ Acompanhar este perfil'}</button><button type="button" class="ver-ig" id="btn-ver-perfil">Ver no Instagram ↗</button><button type="button" class="ver-ig semelhantes" id="btn-semelhantes">🔎 Buscar semelhantes lá fora</button>
    ${rp && rp.downloads.length ? `<button type="button" class="ver-ig" id="btn-hist-perfil">🗂 Histórico: ${rp.downloads.length} download${rp.downloads.length > 1 ? 's' : ''} · último ${dataCurta(rp.downloads[0].em)}</button>` : ''}</div>`;
  el.classList.remove('oculto');
  const salvar = (lista) => { etiquetas[p.nome.toLowerCase()] = lista; gravar('etiquetas', etiquetas); f.etiquetas = lista; A.toque(); pintarFicha(); };
  $$('[data-tira]', el).forEach((b) => (b.onclick = () => salvar(minhas.filter((t) => t !== b.dataset.tira))));
  $$('[data-poe]', el).forEach((b) => (b.onclick = () => salvar([...minhas, b.dataset.poe])));
  $('#btn-acomp', el).onclick = alternarAcomp;
  $('#ficha-resumo', el).onclick = () => { pref.fichaAberta = !pref.fichaAberta; salvarPref(); A.toque(); pintarFicha(); };
  $('#btn-ver-perfil', el).onclick = () => { A.toque(); verNoInstagram(p.nome); };
  $('#btn-semelhantes', el).onclick = () => { A.toque(); buscarSemelhantes(); };
  if ($('#btn-hist-perfil', el)) $('#btn-hist-perfil', el).onclick = () => { A.toque(); abrirArquivo(p.nome, 'videos'); };
  $('#btn-etq', el).onclick = () => {
    const b = $('#btn-etq', el);
    b.outerHTML = '<input class="etq-in" id="in-etq" placeholder="ex.: comunicação" enterkeyhint="done">';
    const inp = $('#in-etq', el);
    inp.focus();
    const ok = () => { const t = inp.value.trim().toLowerCase(); if (t && !minhas.includes(t)) salvar([...minhas, t]); else pintarFicha(); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    inp.addEventListener('blur', ok);
  };
}
const IC_CARR = '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="13" height="13" rx="2.5"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/></svg>';
function pintarVideos(limitado, fim) {
  const p = E.perfil;
  const nc = E.videos.filter(ehCarr).length, nv = E.videos.length - nc;
  $('#perfil-cab').innerHTML = `${avatar(p)}<div><b>${esc(p.titulo)}</b><small>@${esc(p.nome)} · <span class="n-carr">${E.videos.length}</span> carregados${p.totalPosts ? ` de ${fmtNum(p.totalPosts)} no perfil` : ''} · ${nv} vídeo${nv === 1 ? '' : 's'}${nc ? ` · ${nc} carrosse${nc === 1 ? 'l' : 'is'}` : ''}</small></div>`;
  let aviso = '';
  if (!E.videos.length) {
    aviso = `<div class="vazio-tela"><b>Nenhum vídeo ou carrossel recente</b>Os últimos posts de @${esc(p.nome)} são só fotos.${A.logado() ? '' : '<br><br><button class="link" id="btn-mais">Entrar no Instagram para buscar mais</button>'}</div>`;
  } else if (limitado) {
    aviso = `<div class="aviso-cartao">Sem login, o Instagram mostra só os 12 posts mais recentes.<br><button class="link" id="btn-mais">Entrar para ver mais vídeos</button></div>`;
  }
  $('#aviso-videos').innerHTML = aviso;
  const bm = $('#btn-mais'); if (bm) bm.onclick = () => { depoisDoLogin = () => buscar(p.nome); A.entrar(); };
  E.ficha = fichaPerfil(p, E.videos);
  classificar();
  pintarFicha();
  const temNovos = E.videos.some((v) => v.novo);
  $('#filtros').classList.toggle('oculto', !E.videos.length || ((!nc || !nv) && !temNovos));
  $('#filtros [data-f="novos"]').classList.toggle('oculto', !temNovos);
  const nBaix = E.videos.filter((v) => baixado(v.codigo)).length;
  $('#filtros [data-f="baixados"]').classList.toggle('oculto', !nBaix);
  $('#filtros [data-f="naobaixados"]').classList.toggle('oculto', !nBaix);
  $('#filtros [data-f="baixados"]').textContent = `⬇ Baixados ${nBaix}`;
  $('#filtros').classList.toggle('oculto', !E.videos.length);
  if (aviso === '' && E.novidade) { $('#aviso-videos').innerHTML = `<div class="aviso-cartao novidade">${E.novidade}</div>`; }
  $$('#filtros button').forEach((b) => b.classList.toggle('sel', b.dataset.f === filtro));
  $$('#seg-visao button').forEach((b) => b.classList.toggle('sel', b.dataset.v === pref.visao));
  $('#seg-visao').classList.toggle('oculto', !E.videos.length);
  pintarLotes(fim);
  const lista = visiveis();
  const l = loteAtual();
  const cab = (v, i) => {
    if (!l) return '';
    if (pref.visao === 'tempo') {
      const mes = v.data ? new Date(v.data * 1000).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }).replace(/^./, (c) => c.toUpperCase()) : 'sem data';
      const ant = i > 0 && lista[i - 1].data ? new Date(lista[i - 1].data * 1000).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }).replace(/^./, (c) => c.toUpperCase()) : (i > 0 ? 'sem data' : null);
      return mes !== ant ? `<div class="grupo-cab mes"><b>${esc(mes)}</b></div>` : '';
    }
    if (i > 0 && lista[i - 1].grupo === v.grupo) return '';
    const n = lista.filter((x) => x.grupo === v.grupo).length;
    const dica = { top: 'os 20 maiores desempenhos do lote', fora: '2× a mediana ou mais', normal: 'do mais forte ao mais fraco', abaixo: '0,5× a mediana ou menos', recente: 'menos de 7 dias: ainda crescendo, fora do ranking', sem: 'o Instagram não mostrou views nem curtidas' }[v.grupo] || '';
    return `<div class="grupo-cab g-${v.grupo}"><div><b>${AN.GRUPOS[v.grupo].rotulo}</b><small>${n} post${n === 1 ? '' : 's'} · ${dica}</small></div><button type="button" class="marcar-grupo" data-g="${v.grupo}">marcar ${n}</button></div>`;
  };
  const selo = (v) => {
    if (v.grupo === 'top') return `<span class="curva alta">🏆 #${v.rank} · ${fmtX(v.desemp.x)}</span>`;
    if (v.grupo === 'fora') return `<span class="curva alta">🔥 ${fmtX(v.desemp.x)}</span>`;
    if (v.grupo === 'abaixo') return `<span class="curva baixa">📉 ${fmtX(v.desemp.x)}</span>`;
    if (v.grupo === 'recente') return `<span class="curva recente">⏳ ${v.desemp ? fmtX(v.desemp.x) : 'recente'}</span>`;
    if (v.desemp) return `<span class="curva">${fmtX(v.desemp.x)}</span>`;
    return '';
  };
  $('#grade').innerHTML = lista.map((v, i) => `${cab(v, i)}
    <button type="button" class="vid ${E.sel.has(v.codigo) ? 'sel' : ''}" data-c="${esc(v.codigo)}" style="animation-delay:${Math.min(i, 18) * 30}ms">
      ${baixado(v.codigo) ? `<span class="feito baixou" title="Baixado em ${dataHora(baixado(v.codigo).em)}">⬇ ${dataCurta(baixado(v.codigo).em)}</span>` : jaFeito(v.codigo) ? `<span class="feito">✓ ${ehCarr(v) ? 'lido' : 'transcrito'}</span>` : ''}
      ${v.thumb ? `<img loading="lazy" src="${cdn(v.thumb)}" alt="" onerror="this.remove()">` : ''}
      <span class="marca-sel"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>
      ${v.novo ? '<span class="novo">novo</span>' : ''}
      ${selo(v)}
      ${ehCarr(v)
    ? `<span class="dur carr">${IC_CARR}${v.nPaginas ? v.nPaginas + ' pág.' : 'Carrossel'}</span>`
    : `<span class="dur">${fmtDur(v.duracao)}</span>${v.views ? `<span class="vis"><svg viewBox="0 0 24 24"><path d="M7 4v16l13-8z"/></svg>${fmtNum(v.views)}</span>` : ''}`}
    </button>`).join('');
  $$('#grade .vid').forEach((el) => {
    let tm = null, x0 = 0, y0 = 0;
    const limpa = () => { clearTimeout(tm); tm = null; };
    el.addEventListener('pointerdown', (e) => { x0 = e.clientX; y0 = e.clientY; limpa(); tm = setTimeout(() => { el.dataset.lp = '1'; A.toque(); abrirPrevia(el.dataset.c); }, 480); });
    el.addEventListener('pointermove', (e) => { if (tm && Math.hypot(e.clientX - x0, e.clientY - y0) > 10) limpa(); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => el.addEventListener(ev, limpa));
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); limpa(); if (!el.dataset.lp) { el.dataset.lp = '1'; abrirPrevia(el.dataset.c); } });
  });
  $$('#grade .vid').forEach((el) => el.addEventListener('click', () => {
    if (el.dataset.lp) { delete el.dataset.lp; return; }
    const c = el.dataset.c;
    E.sel.has(c) ? E.sel.delete(c) : E.sel.add(c);
    el.classList.toggle('sel', E.sel.has(c));
    A.toque(); pintarSel();
  }));
  $$('#grade .marcar-grupo').forEach((b) => b.addEventListener('click', () => { alternarGrupo(b.dataset.g); }));
  pintarSel();
}
function abrirPrevia(codigo) {
  const v = E.videos.find((x) => x.codigo === codigo);
  if (!v) return;
  const g = v.grupo && AN.GRUPOS[v.grupo] ? AN.GRUPOS[v.grupo].rotulo : '';
  const m = memoria[v.codigo] || {};
  const head = hlDe({ ...m, ...v, capaTexto: v.capaTexto || m.capaTexto }) || '';
  const nums = [v.views != null ? `<span><b>${fmtNum(v.views) || 0}</b> views</span>` : '', v.curtidas != null ? `<span><b>${fmtNum(v.curtidas) || 0}</b> curtidas</span>` : '', v.comentarios != null ? `<span><b>${fmtNum(v.comentarios) || 0}</b> coment.</span>` : '', v.compartilhamentos != null ? `<span><b>${fmtNum(v.compartilhamentos) || 0}</b> compart.</span>` : ''].filter(Boolean).join('');
  const marcado = E.sel.has(v.codigo);
  $('#previa').innerHTML = `<div class="pv-topo">${v.thumb ? `<img src="${cdn(v.thumb)}" alt="" onerror="this.remove()">` : ''}<div>
      <b>${esc(g)}${v.rank ? ` · posição ${v.rank}` : ''}</b>
      <small>${v.desemp ? `${fmtX(v.desemp.x)} a mediana (${v.desemp.base})` : 'sem desempenho calculado'}</small>
      <small>${ehCarr(v) ? 'Carrossel' : 'Vídeo'}${v.duracao ? ' · ' + fmtDur(v.duracao) : ''}${v.data ? ' · ' + new Date(v.data * 1000).toLocaleDateString('pt-BR') : ''}${jaFeito(v.codigo) ? ' · ✓ já transcrito' : ''}</small>
      ${baixado(v.codigo) ? `<small class="pv-baixado">⬇ Baixado em ${dataHora(baixado(v.codigo).em)}${baixado(v.codigo).vezes > 1 ? ` (${baixado(v.codigo).vezes} vezes)` : ''} · ${baixado(v.codigo).ops.map((k) => OPS_CURTAS[k] || k).join(', ')}</small>` : '<small>Ainda não baixado</small>'}
    </div></div>
    ${nums ? `<div class="nums pv-nums">${nums}</div>` : ''}
    ${head ? `<div class="rotulo">Texto da capa</div><p class="pv-texto">${esc(head)}</p>` : ''}
    <div class="rotulo">Legenda</div><p class="pv-texto">${esc(v.descricao || '(sem legenda)')}</p>
    <div class="pv-bts"><button type="button" class="secundario" id="pv-ig">Abrir no Instagram ↗</button><button type="button" class="primario" id="pv-marcar"><span>${marcado ? 'Desmarcar' : 'Marcar'}</span></button></div>`;
  $('#pv-ig').onclick = () => { fecharFolhas(); A.abrirLink ? A.abrirLink(linkPost(v)) : window.open(linkPost(v)); };
  $('#pv-marcar').onclick = () => { marcado ? E.sel.delete(v.codigo) : E.sel.add(v.codigo); const el = $(`#grade .vid[data-c="${CSS.escape(v.codigo)}"]`); if (el) el.classList.toggle('sel', E.sel.has(v.codigo)); fecharFolhas(); A.toque(); pintarSel(); };
  abrirFolha('f-previa');
}
// ---------- capas do lote inteiro (só as miniaturas, sem transcrever) ----------
let capasLoteRodando = false;
async function capasDoLote() {
  const l = loteAtual();
  if (!l || capasLoteRodando) return;
  capasLoteRodando = true; A.toque();
  const lista = AN.ORDEM_GRUPOS.flatMap((g) => l.grupos[g]).map((v, i) => ({ ...v, num: i + 1 }));
  const capas = new Array(lista.length);
  let feitas = 0, prox = 0;
  const chip = () => { const b = $('#btn-capas-lote'); if (b) b.textContent = `🖼 Capas ${feitas}/${lista.length}…`; };
  try {
    const trab = async () => {
      while (prox < lista.length) {
        const i = prox++; const v = lista[i];
        let blob = null;
        for (const u of [v.capa, v.thumb]) { if (!u || blob) continue; try { blob = await baixarImagem(u); } catch (e) {} }
        capas[i] = { v, blob }; feitas++; chip();
      }
    };
    await Promise.all([trab(), trab(), trab(), trab()]);
    const mos = await mosaicosDeCapas(capas, E.perfil.nome);
    const comp = await mosaicoComparativo(capas, E.perfil.nome);
    if (comp) mos.push(comp);
    const indice = [`# Capas do lote ${l.n} · @${E.perfil.nome}`, `Posts ${l.ini}–${l.fim} do feed, em ordem de ranking. O #N está embaixo de cada capa nos mosaicos.`, `Miniaturas do Instagram (sem transcrever). Faltaram ${capas.filter((c) => !c.blob).length}.`, '', '| # | Grupo | Desempenho | Tipo | Data | Arquivo | Link |', '|---|---|---|---|---|---|---|'];
    mos.forEach((m) => m.posts.forEach((v) => indice.push(`| ${v.num} | ${AN.GRUPOS[v.grupo] ? AN.GRUPOS[v.grupo].curto : ''} | ${v.desemp ? String(v.desemp.x).replace('.', ',') + '×' : ''} | ${ehCarr(v) ? 'carrossel' : 'vídeo'} | ${v.data ? new Date(v.data * 1000).toLocaleDateString('pt-BR') : ''} | ${m.nome} | ${linkPost(v)} |`)));
    const arqs = [{ nome: 'indice.md', blob: new Blob([indice.join('\n')], { type: 'text/markdown' }) }, ...mos.map((m) => ({ nome: m.nome, blob: m.blob }))];
    const base = `${E.perfil.nome}-lote${l.n}-capas-${new Date().toISOString().slice(0, 10)}`;
    if (A.salvarEm) for (const a of arqs) A.salvarEm(base, a.nome, a.blob.type || 'image/jpeg', await blobB64(a.blob));
    const zip = await montarZip(arqs);
    if (A.binInicio) await enviarBinario(base + '.zip', 'application/zip', zip, true);
    else { const el = document.createElement('a'); el.href = URL.createObjectURL(zip); el.download = base + '.zip'; el.click(); }
    aviso(`${mos.length} mosaico${mos.length > 1 ? 's' : ''} salvos em Downloads › Transcritor › ${base}`);
  } catch (e) { aviso('Não consegui montar as capas: ' + ((e && e.message) || 'erro')); }
  finally { capasLoteRodando = false; pintarLotes(); }
}
// ---------- lotes: "Mais 100", "Mais 200" ----------
let carregandoLote = 0;
function pintarLotes(fim) {
  const el = $('#lotes');
  if (!E.lotes || !E.lotes.length) { el.innerHTML = ''; return; }
  const chips = E.lotes.map((l) => `<button type="button" class="chip ${l.n === E.loteSel ? 'sel' : ''}" data-lote="${l.n}">Lote ${l.n} · ${l.ini}–${l.fim}</button>`).join('');
  const mais = !temCaptura() ? '' : carregandoLote
    ? `<button type="button" class="chip mais girando-chip" data-parar>Lendo mais ${carregandoLote}… <span id="lote-prog"></span> · parar</button>`
    : `<button type="button" class="chip mais" data-mais="100">+ Mais 100</button><button type="button" class="chip mais" data-mais="200">+ Mais 200</button>`;
  el.innerHTML = chips + mais + `<button type="button" class="chip capas" id="btn-capas-lote">${capasLoteRodando ? '🖼 Montando…' : '🖼 Capas do lote'}</button>` + (fim && !carregandoLote ? '<span class="lote-fim">O Instagram não mostrou mais posts</span>' : '');
  $('#btn-capas-lote', el).onclick = capasDoLote;
  $$('[data-lote]', el).forEach((b) => (b.onclick = () => { E.loteSel = +b.dataset.lote; A.toque(); pintarVideos(false); }));
  $$('[data-mais]', el).forEach((b) => (b.onclick = () => carregarLote(+b.dataset.mais)));
  const pb = $('[data-parar]', el); if (pb) pb.onclick = () => { pararLote = true; };
}
let pararLote = false;
async function carregarLote(qtd) {
  if (carregandoLote || !E.perfil) return;
  carregandoLote = qtd; pararLote = false; A.toque(); A.manterTelaLigada(true);
  pintarLotes();
  const antes = E.videos.length;
  try {
    const r = await capturarPerfil(E.perfil.nome, (E.capturados || 0) + qtd, true, { tempo: 40000 + qtd * 1300, paciencia: 12, parar: () => pararLote, aoProgresso: (n) => { const s = $('#lote-prog'); if (s) s.textContent = `(${Math.max(0, n - (E.capturados || 0))})`; } });
    E.capturados = r.videos.length;
    const conhecidos = new Map(E.videos.map((v) => [v.codigo, v]));
    for (const v of r.videos) { if (conhecidos.has(v.codigo)) Object.assign(conhecidos.get(v.codigo), v); else { E.videos.push(v); conhecidos.set(v.codigo, v); } }
    const novos = E.videos.length - antes;
    if (novos) {
      const usados = E.lotesTam.reduce((a, b) => a + b, 0);
      if (antes > usados) E.lotesTam[E.lotesTam.length - 1] += antes - usados;
      E.lotesTam.push(novos);
      E.videos.slice(antes).forEach((v) => E.sel.add(v.codigo)); // o que acabou de carregar entra marcado
    }
    carregandoLote = 0;
    classificar();
    if (novos) E.loteSel = E.lotes[E.lotes.length - 1].n;
    atualizarAcomp(); guardarPerfil();
    pintarVideos(false, r.fim && !novos);
    aviso(novos ? `+${novos} posts · lote ${E.loteSel} classificado` : 'Nenhum post novo apareceu. Espere um pouco e tente de novo.');
  } catch (e) {
    carregandoLote = 0;
    pintarVideos(false, true);
    if (e instanceof ErroLimite) aviso('O Instagram pediu uma pausa. Tente daqui a pouco.');
    else if (e instanceof ErroLogin) { depoisDoLogin = null; abrirFolha('f-login'); }
    else aviso('Não consegui carregar mais agora.');
  } finally { A.manterTelaLigada(false); }
}
function alternarGrupo(g) {
  const l = loteAtual(); if (!l) return;
  const alvo = (g === 'lote' ? l.itens : l.grupos[g] || []).filter(passaFiltro);
  if (!alvo.length) { aviso('Nenhum post nesse grupo'); return; }
  const todos = alvo.every((v) => E.sel.has(v.codigo));
  alvo.forEach((v) => (todos ? E.sel.delete(v.codigo) : E.sel.add(v.codigo)));
  $$('#grade .vid').forEach((el) => el.classList.toggle('sel', E.sel.has(el.dataset.c)));
  A.toque(); pintarSel();
}
const ROT_OP = { headline: 'headline', legenda: 'legenda', transcricao: 'transcrição', prints: 'prints', insights: 'insights', metricas: 'métricas' };
function pintarSel() {
  const marcados = E.videos.filter((v) => E.sel.has(v.codigo));
  const n = marcados.length;
  const vids = marcados.filter((v) => !ehCarr(v)).length;
  const o = pref.saida;
  $('#txt-sel').innerHTML = `${n} post${n === 1 ? '' : 's'} marcado${n === 1 ? '' : 's'}`;
  const ops = Object.keys(ROT_OP).filter((k) => o[k]);
  const pesado = (o.transcricao || o.prints) && vids;
  const tempoTxt = pesado ? `~${Math.max(1, Math.round(vids * (turboLigado() ? 0.3 : 1.2)))} min` : 'rápido';
  $('#tec-dica').textContent = !ops.length ? 'escolha o que baixar ▴' : pref.tecAberto ? tempoTxt + ' ▾' : `${ops.map((k) => ROT_OP[k]).join(' · ')} ▴`;
  $('#teclado').classList.toggle('fechado', !pref.tecAberto);
  $('#tec-cab').setAttribute('aria-expanded', String(!!pref.tecAberto));
  $$('#tec-presets [data-p]').forEach((b) => { const p = PRESETS_SAIDA[b.dataset.p]; b.classList.toggle('sel', Object.keys(p).every((k) => !!o[k] === p[k])); });
  $$('#tec-ops [data-op]').forEach((b) => { b.classList.toggle('on', !!o[b.dataset.op]); b.setAttribute('aria-pressed', String(!!o[b.dataset.op])); });
  const nLotes = (E.lotes || []).length;
  $$('#tec-rap [data-rap]').forEach((b) => {
    const g = b.dataset.rap;
    const alvo = g === 'limpar' || g === 'semjá' ? [] : g === 'lote' ? E.videos : g === 'carr' ? E.videos.filter(ehCarr) : g === 'vid' ? E.videos.filter((v) => !ehCarr(v)) : (E.lotes || []).flatMap((l) => l.grupos[g] || []);
    if (g === 'carr') b.textContent = `Só 🖼 carrosséis (${alvo.length})`;
    if (g === 'vid') b.textContent = `Só 🎬 vídeos (${alvo.length})`;
    if (g === 'lote') b.textContent = `Tudo carregado (${E.videos.length})`;
    if (g === 'top') b.textContent = nLotes > 1 ? `Só 🏆 Top 20 de cada lote` : 'Só 🏆 Top 20';
    b.classList.toggle('oculto', g === 'semjá' ? !marcados.some((v) => baixado(v.codigo)) : g !== 'limpar' && g !== 'lote' && !alvo.length);
    if (g === 'semjá') b.textContent = `Tirar já baixados (${marcados.filter((v) => baixado(v.codigo)).length})`;
    b.classList.toggle('sel', alvo.length > 0 && alvo.length === n && alvo.every((v) => E.sel.has(v.codigo)));
  });
  const b = $('#btn-transcrever');
  b.disabled = !n || !ops.length;
  b.innerHTML = `<span>${!n ? 'Marque os posts' : !ops.length ? 'Escolha o que baixar' : `Baixar ${n} marcado${n === 1 ? '' : 's'}`}</span><svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>`;
  $('#btn-tudo').disabled = !n;
  ajustarRespiro();
}
function ajustarRespiro() { const t = $('#teclado'), r = $('#respiro-videos'); if (t && r) r.style.height = (innerWidth >= 1280 ? 40 : t.offsetHeight + 24) + 'px'; }
addEventListener('resize', () => { try { ajustarRespiro(); } catch (e) {} });
$('#tec-cab').addEventListener('click', () => { pref.tecAberto = !pref.tecAberto; salvarPref(); A.toque(); pintarSel(); });
$$('#tec-ops [data-op]').forEach((b) => b.addEventListener('click', () => { const k = b.dataset.op; pref.saida[k] = !pref.saida[k]; salvarPref(); A.toque(); pintarSel(); }));
$$('#tec-rap [data-rap]').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.rap === 'limpar') { E.sel.clear(); $$('#grade .vid').forEach((el) => el.classList.remove('sel')); A.toque(); pintarSel(); return; }
  if (b.dataset.rap === 'semjá') {
    let n = 0; [...E.sel].forEach((c) => { if (baixado(c)) { E.sel.delete(c); n++; } });
    $$('#grade .vid').forEach((el) => el.classList.toggle('sel', E.sel.has(el.dataset.c)));
    A.toque(); pintarSel(); aviso(n ? `Tirei ${n} que você já tinha baixado` : 'Nenhum dos marcados foi baixado antes'); return;
  }
  const g = b.dataset.rap;
  const alvo = g === 'lote' ? E.videos : g === 'carr' ? E.videos.filter(ehCarr) : g === 'vid' ? E.videos.filter((v) => !ehCarr(v)) : (E.lotes || []).flatMap((l) => l.grupos[g] || []);
  if (!alvo.length) { aviso('Nenhum post nesse grupo'); return; }
  E.sel = new Set(alvo.map((v) => v.codigo));
  $$('#grade .vid').forEach((el) => el.classList.toggle('sel', E.sel.has(el.dataset.c)));
  A.toque(); pintarSel();
  aviso(g === 'carr' ? `${alvo.length} carrosséis marcados` : g === 'vid' ? `${alvo.length} vídeos marcados` : g === 'lote' ? `Todos os ${alvo.length} posts carregados marcados` : `Só ${AN.GRUPOS[g].rotulo}: ${alvo.length} posts marcados`);
}));
$('#btn-tudo').addEventListener('click', () => { Object.keys(ROT_OP).forEach((k) => { pref.saida[k] = true; }); salvarPref(); pintarSel(); iniciarDownload(); });
$$('#filtros button').forEach((b) => b.addEventListener('click', () => {
  filtro = b.dataset.f; A.toque(); pintarVideos(false);
}));
$$('#seg-visao button').forEach((b) => b.addEventListener('click', () => { pref.visao = b.dataset.v; salvarPref(); A.toque(); pintarVideos(false); }));
$('#btn-carregar').addEventListener('click', async () => {
  const b = $('#btn-carregar');
  if (b.disabled || !E.perfil) return;
  b.disabled = true; A.toque();
  b.innerHTML = '<span>Carregando mais posts…</span><i class="girando"></i>';
  const antes = E.videos.length;
  try {
    const r = await capturarPerfil(E.perfil.nome, antes + 12, true);
    const conhecidos = new Map(E.videos.map((v) => [v.codigo, v]));
    E.videos = r.videos.map((v) => Object.assign(conhecidos.get(v.codigo) || {}, v));
    const novos = E.videos.length - antes;
    atualizarAcomp();
    pintarVideos(false, r.fim && !novos);
    aviso(novos ? `+${novos} posts carregados` : 'Nenhum post novo apareceu. Espere um pouco e tente de novo.');
  } catch (e) {
    pintarVideos(false, true);
    if (e instanceof ErroLimite) aviso('O Instagram pediu uma pausa. Tente daqui a pouco.');
    else if (e instanceof ErroLogin) { depoisDoLogin = null; abrirFolha('f-login'); }
    else aviso('Não consegui carregar mais agora.');
  }
});

// ---------- Whisper (worker) ----------
let worker = null, modeloPronto = false, device = '';
const pendentes = new Map();
const arquivosModelo = new Map();
function obterWorker() {
  if (worker) return worker;
  worker = new Worker('worker.js', { type: 'module' });
  worker.onmessage = (ev) => {
    const m = ev.data;
    ultimoSinal = Date.now();
    if (m.tipo === 'vivo') { if (telaAtual === 'resultado' && !turboLigado()) $('#pp-sub').textContent = 'Preparando o modelo de voz… (no primeiro uso pode levar 1 a 2 minutos)'; return; }
    if (m.tipo === 'carregando') { modeloPronto = false; }
    else if (m.tipo === 'progresso') {
      arquivosModelo.set(m.arquivo, m);
      let c = 0, t = 0; arquivosModelo.forEach((a) => { c += a.carregado; t += a.total; });
      if (telaAtual === 'resultado' && t > 0 && t - c > 1e6) {
        $('#pp-sub').textContent = pref.qualidade === 'rapida' && !pref.gpu ? `Carregando o modelo de voz: ${Math.round(c / 1e6)} de ${Math.round(t / 1e6)} MB` : `Baixando o modelo ${pref.qualidade === 'precisa' ? 'Precisa' : 'da GPU'} (só na primeira vez): ${Math.round(c / 1e6)} de ${Math.round(t / 1e6)} MB. O Rápida já vem no app.`;
      }
    } else if (m.tipo === 'pronto') { modeloPronto = true; device = m.device; arquivosModelo.clear(); if (/modelo/.test($('#pp-sub').textContent)) $('#pp-sub').textContent = ''; }
    else if (m.tipo === 'texto' || m.tipo === 'erro') {
      const p = pendentes.get(m.id);
      if (p) { pendentes.delete(m.id); m.tipo === 'texto' ? p.ok({ texto: m.texto, trechos: m.trechos || [] }) : p.falha(new Error(m.msg)); }
      else if (m.tipo === 'erro' && m.id == null) { console.error(m.msg); }
    }
  };
  worker.onerror = (e) => {
    console.error(e);
    pendentes.forEach((p) => p.falha(new Error('O motor de transcrição não abriu. Verifique a internet.')));
    pendentes.clear(); worker = null;
  };
  return worker;
}
// vigia: se o download do modelo parar, reinicia; se o turbo for ligado, troca na hora
class ErroTravou extends Error {}
let ultimoSinal = Date.now();
function reiniciarWorker(msg) {
  try { worker && worker.terminate(); } catch (e) {}
  worker = null; modeloPronto = false; arquivosModelo.clear();
  pendentes.forEach((p) => p.falha(new ErroTravou(msg))); pendentes.clear();
}
setInterval(() => {
  if (!pendentes.size) return;
  if (turboLigado() && groqLivre()) { reiniciarWorker('trocando para o turbo'); return; }
  if (!modeloPronto && Date.now() - ultimoSinal > 45000) reiniciarWorker('o download do modelo parou');
}, 5000);
function preaquecer() { if (turboLigado()) return; try { obterWorker().postMessage({ tipo: 'carregar', qualidade: pref.qualidade, gpu: pref.gpu }); } catch (e) {} }
// ---------- modo turbo (Groq) ----------
function wavBase64(f32) {
  const n = f32.length, buf = new ArrayBuffer(44 + n * 2), dv = new DataView(buf);
  const txt = (o, t) => { for (let i = 0; i < t.length; i++) dv.setUint8(o + i, t.charCodeAt(i)); };
  txt(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); txt(8, 'WAVE'); txt(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, 16000, true); dv.setUint32(28, 32000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  txt(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) { const x = Math.max(-1, Math.min(1, f32[i])); dv.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
  const u8 = new Uint8Array(buf); let bin = '';
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(bin);
}
const groqPend = new Map();
let groqSeq = 0;
window.groqResposta = (id, status, corpo) => { const p = groqPend.get(id); if (p) { groqPend.delete(id); p({ status, corpo }); } };
class ErroChave extends Error {}
async function transcreverGroq(audio) {
  // áudios longos vão em pedaços de 5 min (limite de tamanho do Groq)
  const PEDACO = 16000 * 300;
  if (audio.length <= PEDACO) return transcreverGroqUm(audio, 0);
  const partes = [];
  for (let i = 0; i < audio.length; i += PEDACO) {
    if (audio.length > PEDACO * 2) $('#pp-sub').textContent = `Modo turbo ⚡ · parte ${Math.floor(i / PEDACO) + 1} de ${Math.ceil(audio.length / PEDACO)}`;
    partes.push(await transcreverGroqUm(audio.subarray(i, i + PEDACO), i / 16000));
  }
  return { texto: partes.map((x) => x.texto).join(' ').replace(/\s+/g, ' ').trim(), trechos: partes.flatMap((x) => x.trechos) };
}
// plano grátis do Groq: cada modelo tem ~2 h de áudio por hora e ~8 h por dia. Quando um bate o limite,
// usa o outro; quando os dois batem, espera o tempo que o Groq informa e transcreve no aparelho enquanto isso.
const GROQ_MODELOS = ['whisper-large-v3-turbo', 'whisper-large-v3'];
const groqBloqueio = {};
class ErroLimiteGroq extends Error {}
function esperaDoGroq(msg) {
  const m = String(msg || '').match(/try again in\s+((?:\d+h)?(?:\d+m)?(?:[\d.]+s)?)/i);
  if (!m) return 10 * 60000;
  const h = +((m[1].match(/(\d+)h/) || [0, 0])[1]), mi = +((m[1].match(/(\d+)m/) || [0, 0])[1]), se = +((m[1].match(/([\d.]+)s/) || [0, 0])[1]);
  return Math.max(15000, ((h * 60 + mi) * 60 + se) * 1000 + 5000);
}
const groqLivre = () => GROQ_MODELOS.find((x) => !(groqBloqueio[x] > Date.now()));
async function transcreverGroqUm(audio, desloc) {
  const id = ++groqSeq;
  const modelo = groqLivre();
  if (!modelo) throw new ErroLimiteGroq('limite grátis do Groq');
  const { status, corpo } = await new Promise((ok) => { groqPend.set(id, ok); A.groq(id, wavBase64(audio), pref.chave, (pref.idioma || 'auto') + '|' + modelo); });
  let j = null; try { j = JSON.parse(corpo); } catch (e) {}
  if (status === 429 || (j && j.error && /rate limit/i.test(j.error.message || ''))) {
    groqBloqueio[modelo] = Date.now() + esperaDoGroq(j && j.error && j.error.message);
    if (groqLivre()) return transcreverGroqUm(audio, desloc);
    throw new ErroLimiteGroq('limite grátis do Groq');
  }
  if (status === 401 || status === 403) throw new ErroChave('chave do Groq recusada');
  if (status !== 200 || !j) throw new Error((j && j.error && j.error.message) || ('Groq ' + status));
  const r1 = (x) => Math.round(x * 10) / 10;
  const trechos = (j.segments || []).map((g) => ({ ini: r1((g.start || 0) + (desloc || 0)), fim: r1((g.end || 0) + (desloc || 0)), texto: String(g.text || '').replace(/\s+/g, ' ').trim() })).filter((g) => g.texto);
  return { texto: String(j.text || '').replace(/\s+/g, ' ').trim(), trechos };
}
let avisouTurbo = false, avisouLimite = 0;
// ---- transcrição pelo Gemini (plano grátis; modelos "lite" primeiro, que têm mais pedidos por dia) ----
const gemBloqueio = {};
class ErroLimiteGemini extends Error {}
const gemTranscLigado = () => !!(pref.gemTransc && pref.gemini && A.http);
async function modelosGemTransc() {
  const ms = (await escolherGemini()).slice();
  ms.sort((a, b) => (/lite/.test(b) - /lite/.test(a)));
  return ms;
}
const gemLivre = async () => (await modelosGemTransc()).find((m) => !(gemBloqueio[m] > Date.now()));
async function transcreverGeminiUm(audio, desloc) {
  const modelo = await gemLivre();
  if (!modelo) throw new ErroLimiteGemini('limite grátis do Gemini');
  const pedido = 'Transcreva exatamente o que é falado neste áudio, palavra por palavra, no idioma original, sem resumir, sem traduzir, sem corrigir e sem acrescentar nada. Divida em trechos curtos (uma frase cada) com o segundo em que cada trecho começa. Se não houver fala (só música), devolva a lista vazia. Responda só JSON: {"trechos":[{"ini":0.0,"texto":"..."}]}';
  const corpo = { contents: [{ role: 'user', parts: [{ text: pedido }, { inline_data: { mime_type: 'audio/wav', data: wavBase64(audio) } }] }], generationConfig: { temperature: 0, maxOutputTokens: 8192, responseMimeType: 'application/json' } };
  const r = await pedirHttp('POST', GEM + 'models/' + modelo + ':generateContent?key=' + encodeURIComponent(pref.gemini), JSON.stringify(corpo));
  if (r.status === 429) {
    let espera = 60000;
    try { const d = (JSON.parse(r.corpo).error.details || []).find((x) => x.retryDelay); if (d) espera = Math.max(15000, parseFloat(d.retryDelay) * 1000 + 3000); if (/per.?day|PerDay/i.test(r.corpo)) espera = Math.max(espera, 3 * 3600000); } catch (e) {}
    gemBloqueio[modelo] = Date.now() + espera;
    if (await gemLivre()) return transcreverGeminiUm(audio, desloc);
    throw new ErroLimiteGemini('limite grátis do Gemini');
  }
  if (r.status === 400 || r.status === 401 || r.status === 403) { let m = ''; try { m = JSON.parse(r.corpo).error.message; } catch (e) {} if (/key|API_KEY|permission/i.test(m) || r.status !== 400) throw new ErroChave('chave do Gemini recusada'); throw new Error('Gemini: ' + m.slice(0, 80)); }
  if (r.status !== 200) throw new Error('Gemini ' + r.status);
  let txt = ''; try { txt = (JSON.parse(r.corpo).candidates[0].content.parts || []).map((p) => p.text || '').join(''); } catch (e) {}
  const j = jsonDoTexto(txt) || {};
  const r1 = (x) => Math.round(x * 10) / 10;
  const trechos = (Array.isArray(j.trechos) ? j.trechos : []).map((g) => ({ ini: r1((+g.ini || 0) + (desloc || 0)), texto: String(g.texto || '').replace(/\s+/g, ' ').trim() })).filter((g) => g.texto);
  return { texto: trechos.map((g) => g.texto).join(' '), trechos };
}
async function transcreverGemini(audio) {
  const PEDACO = 16000 * 300; // pedaços de 5 min
  if (audio.length <= PEDACO) return transcreverGeminiUm(audio, 0);
  const partes = [];
  for (let i = 0; i < audio.length; i += PEDACO) partes.push(await transcreverGeminiUm(audio.subarray(i, i + PEDACO), i / 16000));
  return { texto: partes.map((x) => x.texto).join(' ').trim(), trechos: partes.flatMap((x) => x.trechos) };
}
async function transcreverMelhor(audio) {
  if (turboLigado() && groqLivre()) {
    try { return { ...(await transcreverGroq(audio)), turbo: true }; }
    catch (e) {
      if (e instanceof ErroLimiteGroq) {
        const volta = Math.min(...GROQ_MODELOS.map((x) => groqBloqueio[x] || 0));
        if (!avisouLimite || Date.now() - avisouLimite > 30 * 60000) { avisouLimite = Date.now(); aviso(`O Groq grátis bateu o limite de áudio. Sigo transcrevendo no aparelho e volto ao turbo às ${new Date(volta).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`); }
      } else if (e instanceof ErroChave) { pref.turbo = false; salvarPref(); aviso('A chave do Groq foi recusada. Voltei para o modo do celular.'); }
      else if (!avisouTurbo) { avisouTurbo = true; aviso('Turbo indisponível agora (' + (e.message || 'erro').slice(0, 40) + '). Usando o celular.'); }
    }
  }
  if (gemTranscLigado() && await gemLivre()) {
    try { return { ...(await transcreverGemini(audio)), turbo: true, motor: 'gemini' }; }
    catch (e) {
      if (e instanceof ErroChave) { pref.gemTransc = false; salvarPref(); aviso('A chave do Gemini foi recusada para transcrever. Sigo com o modelo do aparelho.'); }
      else if (e instanceof ErroLimiteGemini) { if (!avisouLimite || Date.now() - avisouLimite > 30 * 60000) { avisouLimite = Date.now(); aviso('O Gemini grátis bateu o limite. Sigo transcrevendo no aparelho, sem limite.'); } }
    }
  }
  for (let tent = 0; ; tent++) {
    try { return { ...(await comLimite(LIM.local, () => transcreverAudio(audio))), turbo: false }; }
    catch (e) {
      if (turboLigado() && groqLivre()) {
        try { return { ...(await transcreverGroq(audio)), turbo: true }; } catch (e2) {}
      }
      if (!(e instanceof ErroTravou) || tent >= 2) throw e;
      // o download do modelo "Precisa" (ou de GPU) travou: passa para o "Rápida", que já vem dentro do app
      if (pref.qualidade !== 'rapida' || pref.gpu) {
        pref.qualidade = 'rapida'; pref.gpu = false; salvarPref(); pintarAjustes();
        aviso('O download do modelo travou. Passei para a qualidade Rápida, que já vem instalada no app.');
      }
      $('#pp-sub').textContent = 'Usando o modelo que já vem no app…';
    }
  }
}

let idSeq = 0;
function transcreverAudio(audio) {
  return new Promise((ok, falha) => {
    const id = ++idSeq;
    pendentes.set(id, { ok, falha });
    ultimoSinal = Date.now();
    const copia = audio.slice();
    obterWorker().postMessage({ tipo: 'transcrever', id, audio: copia, qualidade: pref.qualidade, gpu: pref.gpu, idioma: pref.idioma }, [copia.buffer]);
  });
}

async function decodificar(buf, semAudio) {
  const ctx = new OfflineAudioContext(1, 16000, 16000);
  let ab;
  try { ab = await ctx.decodeAudioData(buf); } catch (e) { throw new Error(semAudio); }
  if (ab.numberOfChannels === 1) return new Float32Array(ab.getChannelData(0));
  const a = ab.getChannelData(0), b = ab.getChannelData(1), out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = (a[i] + b[i]) / 2;
  return out;
}
async function audioDoArquivo(v) {
  let buf;
  const web = arquivosWeb.get(v.arquivo.id);
  if (web) buf = await web.arrayBuffer();
  else {
    const r = await fetch('/arquivo?u=' + encodeURIComponent(v.arquivo.uri)).catch(() => ({ ok: false, status: 0 }));
    if (!r.ok) throw new Error(r.status === 404 ? 'Arquivo não encontrado. Escolha de novo.' : 'Não consegui abrir o arquivo (' + r.status + ')');
    buf = await r.arrayBuffer();
  }
  return decodificar(buf, 'Não achei áudio nesse arquivo');
}
async function audioDe(v) {
  if (v.arquivo) return { audio: await audioDoArquivo(v), blob: null };
  const blob = await blobDoVideo(v);
  return { audio: await decodificar(await blob.arrayBuffer(), 'Vídeo sem áudio'), blob };
}
async function blobDoVideo(v) {
  let url = v.video;
  if (!url && temCaptura()) {
    const m = await capturarPost(v.codigo, (x) => !!x.video);
    if (m) url = v.video = m.video;
    if (!url) throw new Error('Não consegui o link do vídeo');
  }
  if (!url) {
    try {
      const j = await ig(`p/${v.codigo}/?__a=1&__d=dis`);
      const it = j.items && j.items[0];
      url = it && it.video_versions && it.video_versions[0].url;
    } catch (e) {}
    if (!url) throw new Error('Não consegui o link do vídeo');
  }
  let r = await fetch(cdn(url)).catch(() => ({ ok: false, status: 0 }));
  if (!r.ok && temCaptura()) {
    // o link do vídeo expira: pega um novo abrindo o post e tenta de novo
    cap.midias.delete(v.codigo);
    const m = await capturarPost(v.codigo, (x) => !!x.video);
    if (m && m.video) { url = v.video = m.video; r = await fetch(cdn(url)).catch(() => ({ ok: false, status: 0 })); }
  }
  if (!r.ok) throw new Error('Falha ao baixar o vídeo (' + r.status + ')');
  const b = await r.blob();
  return b.type ? b : new Blob([b], { type: 'video/mp4' });
}

// ---------- arquivos do celular ----------
const arquivosWeb = new Map(); // só fora do APK (teste no navegador)
function hashCurto(t) { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
function sessaoDeArquivos(lista) {
  const itens = lista.filter((a) => a && (a.uri || a.id)).map((a, i) => ({
    codigo: 'arq-' + hashCurto((a.nome || '') + ':' + (a.tamanho || 0) + ':' + (a.tamanho ? '' : a.uri || i)),
    arquivo: { id: a.id || null, uri: a.uri || '', nome: a.nome || 'arquivo', tamanho: a.tamanho || 0 },
    descricao: '', data: null, duracao: a.duracao || null, views: null, estado: 'fila', transcricao: '',
  }));
  if (!itens.length) return;
  fecharFolhas();
  E.sessao = { id: Date.now(), perfil: { nome: 'arquivos', titulo: 'Arquivos do celular', arquivo: true }, itens, inicio: Date.now(), fim: null, doHistorico: false };
  pintarResultado();
  ir('resultado');
  rodar();
}
let modoArquivos = 'transcrever';
window.aoArquivos = (t) => {
  let l = []; try { l = JSON.parse(t); } catch (e) {}
  const extrair = modoArquivos === 'extrair' && telaAtual === 'extrator';
  modoArquivos = 'transcrever';
  if (!l.length) return;
  if (extrair) exAdicionar(l); else sessaoDeArquivos(l);
};
window.aoSalvarAudio = (ok, msg) => { aviso(msg); if (ok) A.toque(); };
$('#btn-arquivo').addEventListener('click', () => {
  A.toque();
  if (A.escolherArquivo) A.escolherArquivo();
  else $('#in-arquivo').click();
});
$('#in-arquivo').addEventListener('change', (e) => {
  const fs = [...e.target.files];
  e.target.value = '';
  sessaoDeArquivos(fs.map((f, i) => { const id = 'w' + Date.now() + i; arquivosWeb.set(id, f); return { id, nome: f.name, tamanho: f.size }; }));
});

// ---------- imagens: capa, prints do vídeo e páginas do carrossel ----------
// ficam guardadas no próprio app (IndexedDB) até você montar o pacote
const IDB = (() => {
  let p = null;
  const abrir = () => p || (p = new Promise((ok, falha) => {
    const r = indexedDB.open('transcritor', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('midia', { keyPath: 'codigo' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { p = null; falha(r.error); };
  }));
  const op = async (modo, fn) => {
    const db = await abrir();
    return new Promise((ok, falha) => {
      const t = db.transaction('midia', modo);
      const req = fn(t.objectStore('midia'));
      t.oncomplete = () => ok(req ? req.result : undefined);
      t.onerror = () => falha(t.error); t.onabort = () => falha(t.error);
    });
  };
  return {
    pegar: (c) => op('readonly', (s) => s.get(c)).catch(() => null),
    guardar: (reg) => op('readwrite', (s) => s.put(reg)),
    apagar: (c) => op('readwrite', (s) => s.delete(c)).catch(() => {}),
  };
})();
const MAX_MIDIA = 1500; // posts com imagens guardadas (os mais antigos saem)
async function guardarMidia(codigo, arquivos, trechos) {
  if (!arquivos.length && !(trechos && trechos.length)) return;
  if (!trechos) { const velho = await IDB.pegar(codigo); if (velho && velho.trechos) trechos = velho.trechos; }
  await IDB.guardar({ codigo, em: Date.now(), arquivos, trechos: trechos || null });
  const idx = ler('midiaIdx', {});
  idx[codigo] = Date.now();
  const ks = Object.keys(idx);
  if (ks.length > MAX_MIDIA) ks.sort((a, b) => idx[a] - idx[b]).slice(0, ks.length - MAX_MIDIA).forEach((k) => { delete idx[k]; IDB.apagar(k); });
  gravar('midiaIdx', idx);
}
const pad2 = (n) => String(n).padStart(2, '0');
const extDe = (b) => (/png/.test(b.type) ? 'png' : /webp/.test(b.type) ? 'webp' : 'jpg');
const blobB64 = (b) => new Promise((ok, falha) => {
  const fr = new FileReader();
  fr.onload = () => ok(String(fr.result).split(',')[1] || '');
  fr.onerror = () => falha(fr.error);
  fr.readAsDataURL(b);
});

async function baixarImagem(url) {
  if (!url) throw new Error('sem imagem');
  const r = await fetch(cdn(url)).catch(() => ({ ok: false, status: 0 }));
  if (!r.ok) throw new Error('imagem ' + r.status);
  const b = await r.blob();
  if (!b.size) throw new Error('imagem vazia');
  return b.type.startsWith('image/') ? b : new Blob([b], { type: 'image/jpeg' });
}
// os links das imagens expiram: abre o post de novo e pega links novos
async function atualizarUrls(v) {
  if (!temCaptura()) return;
  cap.midias.delete(v.codigo);
  const m = await capturarPost(v.codigo, (x) => !!(x.capa || x.thumb) && (!x.ehCarrossel || (x.paginas && x.paginas.length)));
  if (!m) return;
  if (m.capa || m.thumb) v.capa = m.capa || m.thumb;
  if (m.ehCarrossel) v.tipo = 'carrossel';
  if (m.paginas && m.paginas.length) v.paginas = m.paginas.map((p, k) => ({ ...((v.paginas && v.paginas[k]) || {}), img: p.img, video: p.video }));
  if (!v.descricao && m.descricao) v.descricao = m.descricao;
  if (m.video && !ehCarr(v)) v.video = m.video;
}

// ---------- leitura do texto das imagens (no próprio celular) ----------
const ocrPend = new Map();
let ocrSeq = 0;
window.aoOcr = (id, texto) => { const f = ocrPend.get(id); if (f) { ocrPend.delete(id); f(texto || ''); } };
const ocrBlPend = new Map();
let ocrBlSeq = 0;
window.aoOcrBlocos = (id, t) => { const f = ocrBlPend.get(id); if (f) { ocrBlPend.delete(id); let j = null; try { j = JSON.parse(t); } catch (e) { j = { erro: 'resposta inválida' }; } f(j); } };
// OCR com posição e tamanho de cada linha; sem a ponte nova, cai no texto simples (sem geometria)
async function lerOcrBlocos(blob) {
  const b64 = await blobB64(blob);
  if (A.ocrBlocos) {
    return new Promise((ok) => {
      const id = ++ocrBlSeq;
      ocrBlPend.set(id, ok);
      A.ocrBlocos(id, b64);
      setTimeout(() => { if (ocrBlPend.has(id)) { ocrBlPend.delete(id); ok({ erro: 'tempo esgotado (25 s)' }); } }, 25000);
    });
  }
  if (!A.ocr) return { erro: 'leitura de texto indisponível neste aparelho' };
  const t = await lerTexto(blob, true);
  return { linhas: t.split('\n').map((x) => ({ texto: x })) };
}
async function lerTexto(blob, forcar) {
  if ((!pref.lerTexto && !forcar) || !A.ocr) return '';
  try {
    const b64 = await blobB64(blob);
    const t = await new Promise((ok) => {
      const id = ++ocrSeq;
      ocrPend.set(id, ok);
      A.ocr(id, b64);
      setTimeout(() => { if (ocrPend.has(id)) { ocrPend.delete(id); ok(''); } }, 25000);
    });
    return String(t).split('\n').map((s) => s.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  } catch (e) { return ''; }
}

// ---------- prints do vídeo ----------
function esperarEvento(el, nome, ms) {
  return new Promise((ok, falha) => {
    const limpa = () => { clearTimeout(t); el.removeEventListener(nome, f); el.removeEventListener('error', e); };
    const f = () => { limpa(); ok(); };
    const e = () => { limpa(); falha(new Error('o vídeo não abriu')); };
    const t = setTimeout(() => { limpa(); falha(new Error('tempo esgotado')); }, ms);
    el.addEventListener(nome, f); el.addEventListener('error', e);
  });
}
function quadroJpeg(vid) {
  const w = vid.videoWidth, h = vid.videoHeight;
  if (!w || !h) return Promise.resolve(null);
  const k = Math.min(1, 1080 / w);
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(vid, 0, 0, c.width, c.height);
  return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.84));
}
// lê o vídeo inteiro em miniatura para achar os cortes (trocas de cena) e tira os prints
async function quadrosDoVideo(blob, modo, duracao) {
  const url = URL.createObjectURL(blob);
  const vid = document.createElement('video');
  vid.muted = true; vid.playsInline = true; vid.preload = 'auto';
  const ir = async (t) => {
    vid.currentTime = t;
    await esperarEvento(vid, 'seeked', 10000);
  };
  try {
    vid.src = url;
    await esperarEvento(vid, 'loadeddata', 20000);
    const d = isFinite(vid.duration) && vid.duration > 0 ? vid.duration : (duracao || 0);
    if (!d) return { prints: [], cortes: null, d: 0 };
    // 1) cortes: compara miniaturas de 32x32 ao longo do vídeo
    const W = 32, H = 32;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    const passo = Math.max(0.4, d / 150);
    const difs = [];
    let ant = null;
    const rapido = pref.printsModo !== 'cenas';
    if (rapido && modo === -1) modo = 5;
    for (let t = 0.05; !rapido && t < d - 0.1; t += passo) {
      if (E.cancelar) break;
      try { await ir(t); } catch (e) { continue; }
      cx.drawImage(vid, 0, 0, W, H);
      const px = cx.getImageData(0, 0, W, H).data;
      const luz = new Uint8Array(W * H);
      for (let k = 0; k < W * H; k++) luz[k] = (px[k * 4] * 3 + px[k * 4 + 1] * 6 + px[k * 4 + 2]) / 10;
      if (ant) { let soma = 0; for (let k = 0; k < luz.length; k++) soma += Math.abs(luz[k] - ant[k]); difs.push({ t, v: soma / luz.length }); }
      ant = luz;
    }
    const med = mediana(difs.map((x) => x.v)) || 0;
    const limiar = Math.max(22, med * 3.5);
    const cortes = rapido ? null : [];
    if (!rapido) difs.forEach((x) => { if (x.v >= limiar && (!cortes.length || x.t - cortes[cortes.length - 1] > passo * 1.5)) cortes.push(Math.round(x.t * 10) / 10); });
    // 2) prints: a cada corte (até 8) ou em posições fixas
    let marcas;
    if (modo === -1) {
      const cenas = [0.3, ...cortes.map((t) => Math.min(d - 0.15, t + 0.3))];
      marcas = cenas.length <= 8 ? cenas : Array.from({ length: 8 }, (_, i) => cenas[Math.round((i * (cenas.length - 1)) / 7)]);
    } else {
      const n = modo;
      marcas = n === 1 ? [d * 0.5] : Array.from({ length: n }, (_, i) => d * (0.12 + (0.76 * i) / (n - 1)));
    }
    const prints = [];
    for (const t0 of marcas) {
      const t = Math.max(0.05, Math.min(d - 0.15, t0));
      try { await ir(t); } catch (e) { continue; }
      await dormir(80);
      const b = await quadroJpeg(vid);
      if (b && b.size > 2000) prints.push({ blob: b, t: Math.round(t * 10) / 10 });
    }
    return { prints, cortes, d };
  } finally {
    vid.removeAttribute('src');
    try { vid.load(); } catch (e) {}
    URL.revokeObjectURL(url);
  }
}

async function midiaDoVideo(v, blob, nPrints) {
  if (nPrints == null) nPrints = pref.prints;
  const arquivos = [];
  let capa = null;
  try { capa = await baixarImagem(v.capa || v.thumb); }
  catch (e) {
    try { await atualizarUrls(v); capa = await baixarImagem(v.capa || v.thumb); } catch (e2) {}
  }
  if (capa) {
    arquivos.push({ nome: 'capa.' + extDe(capa), blob: capa });
    if (!v.capaTexto) v.capaTexto = await lerTexto(capa);
  v.headline = AN.headlineLimpa(v.capaTexto);
  }
  if (blob && nPrints) {
    try {
      const q = await quadrosDoVideo(blob, nPrints, v.duracao);
      v.prints = q.prints.map((p, k) => ({ nome: `print-${k + 1}.jpg`, t: p.t }));
      q.prints.forEach((p, k) => arquivos.push({ nome: `print-${k + 1}.jpg`, blob: p.blob }));
      if (q.cortes && q.d) { v.cortes = q.cortes; v.cortesMin = Math.round((q.cortes.length / (q.d / 60)) * 10) / 10; }
      // sem headline na capa? tenta ler o texto escrito no primeiro print
      if (!v.capaTexto && q.prints[0]) v.capaTexto = await lerTexto(q.prints[0].blob);
    } catch (e) {}
  }
  v.imgs = arquivos.map((a) => a.nome);
  try { await guardarMidia(v.codigo, arquivos, v.trechos); } catch (e) { v.imgs = []; }
}

// medidas visuais de uma imagem, sem IA: cores principais, brilho, saturação, quanto da página é texto e onde fica o título
async function medirVisual(blob, ocr) {
  try {
    const bm = await createImageBitmap(blob);
    const W = 48, H = Math.max(1, Math.round(48 * bm.height / bm.width));
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.drawImage(bm, 0, 0, W, H);
    const d = g.getImageData(0, 0, W, H).data;
    const baldes = new Map(); let soma = 0, somaS = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
      soma += 0.2126 * r + 0.7152 * gg + 0.0722 * b; somaS += mx ? (mx - mn) / mx : 0; n++;
      const k = ((r >> 5) << 6) | ((gg >> 5) << 3) | (b >> 5);
      const e = baldes.get(k) || { c: 0, r: 0, g: 0, b: 0 }; e.c++; e.r += r; e.g += gg; e.b += b; baldes.set(k, e);
    }
    const hex = (x) => Math.round(x).toString(16).padStart(2, '0');
    const cores = [...baldes.values()].sort((a, b) => b.c - a.c).slice(0, 3).map((e) => ({ hex: '#' + hex(e.r / e.c) + hex(e.g / e.c) + hex(e.b / e.c), pct: Math.round((e.c / n) * 100) }));
    const out = { cores, brilho: Math.round(soma / n / 2.55), saturacao: Math.round((somaS / n) * 100), proporcao: Math.round((bm.width / bm.height) * 100) / 100 };
    const L = (ocr && !ocr.erro && ocr.linhas) || [];
    const AW = (ocr && ocr.largura) || bm.width, AH = (ocr && ocr.altura) || bm.height;
    if (L.length && L.every((l) => l.h > 0)) {
      out.textoArea = Math.min(100, Math.round((L.reduce((q, l) => q + (l.w || 0) * l.h, 0) / (AW * AH)) * 100));
      const maior = L.reduce((a, l) => (l.h > a.h ? l : a), L[0]);
      const yc = (maior.y + maior.h / 2) / AH;
      out.tituloPos = yc < 0.36 ? 'topo' : yc > 0.64 ? 'base' : 'meio';
      out.tituloAltura = Math.round((maior.h / AH) * 1000) / 10;
    }
    return out;
  } catch (e) { return null; }
}
async function processarCarrossel(v, passo, lerPaginas) {
  const ocr = lerPaginas !== false;
  if (!v.paginas || !v.paginas.length) await atualizarUrls(v);
  let pags = v.paginas;
  if (!pags || !pags.length) throw new Error('Não consegui as páginas do carrossel');
  const arquivos = [];
  let renovou = false;
  for (let k = 0; k < pags.length; k++) {
    if (E.cancelar) throw new Error('cancelado');
    passo && passo(`Página ${k + 1} de ${pags.length}`);
    let b = null;
    try { b = await baixarImagem(pags[k].img); }
    catch (e) {
      if (!renovou) {
        renovou = true;
        try { await atualizarUrls(v); pags = v.paginas || pags; b = await baixarImagem(pags[k].img); } catch (e2) {}
      }
    }
    if (!b) continue;
    arquivos.push({ nome: `pag-${pad2(k + 1)}.${extDe(b)}`, blob: b });
    if (ocr && !pags[k].texto && pref.lerTexto !== false) {
      // com posição e tamanho de cada linha: separa título, subtítulo, texto e letra pequena
      if (A.ocrBlocos) { const o = await lerOcrBlocos(b); const h = AN.hierarquiaPagina(o && !o.erro ? o : null); pags[k].texto = h.texto; pags[k].estrutura = h.estrutura.length ? h.estrutura : undefined; pags[k].visual = await medirVisual(b, o) || undefined; }
      else pags[k].texto = await lerTexto(b);
    }
    if (!pags[k].visual) pags[k].visual = await medirVisual(b, null) || undefined;
  }
  if (!arquivos.length) throw new Error('Não consegui baixar as páginas');
  v.paginas = pags; v.nPaginas = pags.length;
  if (!ocr) v.semOcr = true; else delete v.semOcr;
  try { v.imgs = await juntarMidia(v.codigo, arquivos); } catch (e) { v.imgs = arquivos.map((a) => a.nome); }
}
const textoPaginas = (v) => (v.paginas || []).map((p, k) => `Página ${k + 1}\n${p.texto || '(sem texto)'}`).join('\n\n');

// ---------- pacote: .md + imagens (pasta e .zip) ----------
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
async function montarZip(arquivos) {
  const enc = new TextEncoder();
  const partes = [], central = [];
  let pos = 0;
  const d = new Date();
  const hora = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const dia = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const a of arquivos) {
    const dados = new Uint8Array(await a.blob.arrayBuffer());
    const nome = enc.encode(a.nome);
    const crc = crc32(dados);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, hora, true); h.setUint16(12, dia, true); h.setUint32(14, crc, true);
    h.setUint32(18, dados.length, true); h.setUint32(22, dados.length, true); h.setUint16(26, nome.length, true); h.setUint16(28, 0, true);
    partes.push(h.buffer, nome, dados);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, hora, true); c.setUint16(14, dia, true); c.setUint32(16, crc, true);
    c.setUint32(20, dados.length, true); c.setUint32(24, dados.length, true); c.setUint16(28, nome.length, true);
    c.setUint32(42, pos, true);
    central.push(c.buffer, nome);
    pos += 30 + nome.length + dados.length;
  }
  const tamC = central.reduce((s, x) => s + x.byteLength, 0);
  const f = new DataView(new ArrayBuffer(22));
  f.setUint32(0, 0x06054b50, true); f.setUint16(8, arquivos.length, true); f.setUint16(10, arquivos.length, true);
  f.setUint32(12, tamC, true); f.setUint32(16, pos, true);
  return new Blob([...partes, ...central, f.buffer], { type: 'application/zip' });
}
async function enviarBinario(nome, mime, blob, compartilhar) {
  A.binInicio(nome);
  const PED = 512 * 1024;
  for (let i = 0; i < blob.size; i += PED) A.binParte(await blobB64(blob.slice(i, i + PED)));
  return A.binFim(mime, !!compartilhar);
}
// ---------- pacote para IA: um .md enxuto + um mosaico por post ----------
const MOS_LARG = 1024, MOS_ALT_MAX = 1500, MOS_QUAL = 0.72;
const TOK_TEXTO = (t) => Math.ceil(t.length / 3.6); // português: ~3,6 caracteres por token
const TOK_IMG = (w, h) => Math.ceil((w * h) / 750); // conta usada pelo Claude (as outras IAs ficam perto disso)
const LIMITE_PARTE = { tokens: 60000, imagens: 18 };
// "impressão digital" 16x16 para descartar quadros quase iguais
function assinaturaDe(bmp) {
  const c = document.createElement('canvas'); c.width = 16; c.height = 16;
  const cx = c.getContext('2d', { willReadFrequently: true });
  cx.drawImage(bmp, 0, 0, 16, 16);
  const px = cx.getImageData(0, 0, 16, 16).data, out = new Uint8Array(256);
  for (let k = 0; k < 256; k++) out[k] = (px[k * 4] * 3 + px[k * 4 + 1] * 6 + px[k * 4 + 2]) / 10;
  return out;
}
const distAss = (a, b) => { let s = 0; for (let k = 0; k < a.length; k++) s += Math.abs(a[k] - b[k]); return s / a.length; };
function desenharCapa(cx, bmp, x, y, w, h) {
  const r = Math.max(w / bmp.width, h / bmp.height);
  const sw = w / r, sh = h / r;
  cx.drawImage(bmp, (bmp.width - sw) / 2, (bmp.height - sh) / 2, sw, sh, x, y, w, h);
}
// tiles: [{ blob, rot }] → [{ blob, w, h, n }] (carrossel com muitas páginas vira mais de um mosaico)
async function montarMosaicos(tiles, carrossel, opc) {
  const o = opc || {};
  const bmps = [];
  for (const t of tiles) {
    try {
      const b = await createImageBitmap(t.blob);
      const ass = assinaturaDe(b);
      if (!carrossel && bmps.some((x) => distAss(x.ass, ass) < 9)) { b.close && b.close(); continue; } // cena repetida
      bmps.push({ b, ass, rot: t.rot });
    } catch (e) {}
  }
  if (!bmps.length) return [];
  const porMosaico = o.porArquivo || (carrossel ? 9 : 8);
  const grupos = [];
  for (let i = 0; i < bmps.length; i += porMosaico) grupos.push(bmps.slice(i, i + porMosaico));
  const saida = [];
  for (const g of grupos) {
    const n = g.length;
    const cols = o.cols ? Math.min(o.cols, n) : carrossel ? Math.min(3, n) : (n <= 4 ? n : 4);
    const rows = Math.ceil(n / cols);
    const gap = 6;
    const tw = Math.floor((MOS_LARG - gap * (cols + 1)) / cols);
    const asp = Math.min(1.9, Math.max(0.5, g[0].b.height / g[0].b.width));
    let th = Math.round(tw * asp);
    let W = MOS_LARG, H = rows * th + gap * (rows + 1);
    let esc = 1;
    if (H > MOS_ALT_MAX) { esc = MOS_ALT_MAX / H; }
    const c = document.createElement('canvas');
    c.width = Math.round(W * esc); c.height = Math.round(H * esc);
    const cx = c.getContext('2d');
    cx.scale(esc, esc);
    cx.fillStyle = '#111'; cx.fillRect(0, 0, W, H);
    g.forEach((t, k) => {
      const x = gap + (k % cols) * (tw + gap), y = gap + Math.floor(k / cols) * (th + gap);
      if (o.conter) {
        const f = Math.min(tw / t.b.width, th / t.b.height), dw = t.b.width * f, dh = t.b.height * f;
        cx.drawImage(t.b, x + (tw - dw) / 2, y + (th - dh) / 2, dw, dh);
      } else desenharCapa(cx, t.b, x, y, tw, th);
      if (t.rot) {
        cx.font = 'bold 24px sans-serif';
        const lw = cx.measureText(t.rot).width + 16;
        cx.fillStyle = 'rgba(0,0,0,.72)'; cx.fillRect(x + 6, y + 6, lw, 32);
        cx.fillStyle = '#fff'; cx.fillText(t.rot, x + 14, y + 31);
      }
    });
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', MOS_QUAL));
    if (blob) saida.push({ blob, w: c.width, h: c.height, n });
  }
  bmps.forEach((x) => x.b.close && x.b.close());
  return saida;
}
async function mosaicosDaSessao(s, passo) {
  const imagens = [], mapa = {};
  const prontos = s.itens.filter((v) => v.estado === 'pronto' && !v.arquivo);
  for (let i = 0; i < s.itens.length; i++) {
    const v = s.itens[i];
    if (v.estado !== 'pronto' || v.arquivo) continue;
    passo && passo(`Montando imagens ${prontos.indexOf(v) + 1} de ${prontos.length}…`);
    const reg = await IDB.pegar(v.codigo);
    if (reg && reg.trechos && !v.trechos) v.trechos = reg.trechos;
    if (!reg || !reg.arquivos || !reg.arquivos.length) continue;
    const ord = (n) => (/^capa/.test(n) ? 0 : 1);
    const arqs = reg.arquivos.slice().sort((a, b) => ord(a.nome) - ord(b.nome) || a.nome.localeCompare(b.nome, 'pt', { numeric: true }));
    const tiles = arqs.map((a) => {
      let rot = '';
      if (/^capa/.test(a.nome)) rot = 'capa';
      else if (/^pag-/.test(a.nome)) rot = 'p.' + parseInt(a.nome.slice(4), 10);
      else if (/^print-/.test(a.nome)) { const p = (v.prints || []).find((x) => x.nome === a.nome); rot = p ? fmtT(p.t) : ''; }
      return { blob: a.blob, rot };
    });
    const mos = await montarMosaicos(tiles, ehCarr(v));
    mapa[v.codigo] = [];
    mos.forEach((m, k) => {
      const nome = `${pad2(i + 1)}${mos.length > 1 ? '-' + 'abcdefghij'[k] : ''}.jpg`;
      imagens.push({ nome, blob: m.blob, tokens: TOK_IMG(m.w, m.h), codigo: v.codigo });
      mapa[v.codigo].push('imagens/' + nome);
    });
  }
  return { imagens, mapa };
}

// fala agrupada em blocos de ~10 s (menos marcações, mesmo texto)
function falaAgrupada(v) {
  if (!(v.trechos && v.trechos.length && v.trechos[0].ini != null)) return v.transcricao || '(sem fala)';
  const out = [];
  let cur = null;
  for (const x of v.trechos) {
    if (!cur || (x.ini ?? 0) - cur.ini >= 10) { cur = { ini: x.ini ?? 0, t: x.texto }; out.push(cur); } else cur.t += ' ' + x.texto;
  }
  return out.map((x) => `[${fmtT(x.ini)}] ${x.t}`).join('\n');
}
const desempCurto = (d) => (d ? `${d.x >= 2 ? '🔥 ' : ''}${fmtX(d.x)} ${d.base === 'views' ? 'views' : 'curt.'}` : '');
function linhaMeta(v) {
  const c = ehCarr(v);
  const nPag = v.nPaginas || (v.paginas && v.paginas.length) || 0;
  const cortesN = v.cortes ? v.cortes.length : v.cortesN;
  return [
    c ? `Carrossel ${nPag ? nPag + ' pág.' : ''}`.trim() : `Vídeo ${fmtDur(v.duracao) || ''}`.trim(),
    v.data ? new Date(v.data * 1000).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '',
    v.views ? fmtNum(v.views) + ' views' : '', v.curtidas != null ? fmtNum(v.curtidas) + ' curt.' : '', v.comentarios != null ? fmtNum(v.comentarios) + ' coment.' : '',
    v.compartilhamentos ? fmtNum(v.compartilhamentos) + ' compart.' : '',
    desempCurto(v.desemp), !c && v.cortesMin != null ? `${String(v.cortesMin).replace('.', ',')} cortes/min` : (!c && cortesN != null ? `${cortesN} cortes` : ''),
    v.audio ? '♪ ' + v.audio : '', v.coautores ? 'com ' + v.coautores : '',
  ].filter(Boolean).join(' · ');
}
function blocoIA(v, i, imgs, perfil) {
  const c = ehCarr(v);
  const l = [`## ${i + 1}. ${tituloDe(v, i)}`];
  if (v.arquivo) { l.push(`Arquivo: ${nomeArq(v)}`, 'Fala:', falaAgrupada(v), ''); return l; }
  l.push(linhaMeta(v));
  l.push(`instagram.com/${c ? 'p' : 'reel'}/${v.codigo}${perfil ? ' · @' + perfil : ''}`);
  if (imgs && imgs.length) l.push(`Imagem: ${imgs.join(', ')}`);
  const head = headlineDe(v), fala = v.falaInicio || falaInicial(v);
  if (head || fala) l.push(`Gancho: ${[head ? `headline "${head}"` : '', fala ? `fala "${fala}"` : ''].filter(Boolean).join(' · ')}`);
  if (c) {
    l.push('Páginas:');
    (v.paginas || []).forEach((p, k) => l.push(`p${k + 1}: ${umaLinha(p.texto) || '(sem texto)'}`));
  } else {
    l.push('Fala:', falaAgrupada(v));
  }
  if (v.descricao) l.push(`Legenda: ${umaLinha(v.descricao)}`);
  l.push('');
  return l;
}
const GUIA_IA = '> Para a IA: referências de um perfil do Instagram. Cada post traz métricas, desempenho ("🔥 3,2× views" = 3,2 vezes a mediana do perfil), gancho (headline da capa + primeiros 3 s de fala), fala com tempo e legenda. As imagens em imagens/ são mosaicos: capa + um quadro por cena (tempo no canto) ou as páginas do carrossel (p.1, p.2…). Use tudo para achar os padrões de gancho, estrutura, edição e formato que explicam o desempenho.';
function fichaCurta(f, etqs) {
  if (!f) return '';
  return [f.seguidores != null ? fmtNum(f.seguidores) + ' seguidores' : '', f.postsPorSemana != null ? String(f.postsPorSemana).replace('.', ',') + ' posts/sem' : '',
    f.medianaViews ? 'mediana ' + fmtNum(f.medianaViews) + ' views' : '', f.engajamento != null ? 'engaj. ' + String(f.engajamento).replace('.', ',') + '%' : '',
    f.categoria || '', etqs && etqs.length ? 'etiquetas: ' + etqs.join(', ') : ''].filter(Boolean).join(' · ') + (f.bio ? `\nBio: ${umaLinha(f.bio)}` : '');
}
function gerarMdIA(s, itens, mapa, parte, total) {
  const p = s.perfil;
  const l = [`# @${p.nome} · referências${total > 1 ? ` (parte ${parte} de ${total})` : ''}`,
    `Coletado em ${new Date(s.fim || Date.now()).toLocaleDateString('pt-BR')} · instagram.com/${p.nome}`, '', GUIA_IA, ''];
  const fc = fichaCurta(s.ficha, etiquetasDe(p.nome));
  if (fc) l.push('Perfil: ' + fc, '');
  l.push('| # | Tipo | Desempenho | Gancho |', '|---|---|---|---|');
  itens.forEach(({ v, i }) => l.push(`| ${i + 1} | ${ehCarr(v) ? 'carrossel' : 'vídeo'} | ${desempCurto(v.desemp) || (v.views ? fmtNum(v.views) + ' views' : '-')} | ${(headlineDe(v) || falaInicial(v) || tituloDe(v, i)).replace(/\|/g, '/').slice(0, 70)} |`));
  l.push('');
  itens.forEach(({ v, i }) => l.push(...blocoIA(v, i, mapa[v.codigo], null)));
  return l.join('\n');
}
// divide em partes quando passa do que uma conversa aguenta bem
function dividirPartes(s, mapa, imagens) {
  const itens = s.itens.map((v, i) => ({ v, i })).filter(({ v }) => v.estado === 'pronto' && !v.arquivo);
  const tokImg = (v) => imagens.filter((m) => m.codigo === v.codigo).reduce((a, m) => a + m.tokens, 0);
  const nImg = (v) => (mapa[v.codigo] || []).length;
  const partes = [];
  let atual = [], tok = 1500, ni = 0;
  for (const it of itens) {
    const t = TOK_TEXTO(blocoIA(it.v, it.i, mapa[it.v.codigo], null).join('\n')) + tokImg(it.v);
    if (atual.length && (tok + t > LIMITE_PARTE.tokens || ni + nImg(it.v) > LIMITE_PARTE.imagens)) { partes.push(atual); atual = []; tok = 1500; ni = 0; }
    atual.push(it); tok += t; ni += nImg(it.v);
  }
  if (atual.length) partes.push(atual);
  return partes;
}
// capas inteiras (9:16, sem cortar nada) em grade 7×3 = 21 por arquivo, com o número do post embaixo.
// 1560×1302 px: dentro do limite que Claude, ChatGPT e Gemini leem sem reduzir.
const CAPA = { cols: 7, lin: 3, tw: 216, th: 384, rot: 30, gap: 6, topo: 36 };
const GR_CURTO = { top: 'TOP', fora: 'FORA', normal: 'NORMAL', abaixo: 'ABAIXO', recente: 'RECENTE', sem: '' };
async function mosaicosDeCapas(capas, perfil) {
  const C = CAPA, porArq = C.cols * C.lin, saida = [];
  for (let i = 0; i < capas.length; i += porArq) {
    const parte = capas.slice(i, i + porArq);
    const lin = Math.ceil(parte.length / C.cols);
    const W = C.cols * C.tw + (C.cols + 1) * C.gap;
    const H = C.topo + lin * (C.th + C.rot) + (lin + 1) * C.gap;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    g.fillStyle = '#101014'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#ffffff'; g.font = "700 18px system-ui, sans-serif"; g.textBaseline = 'middle';
    const ini = parte[0].v.num, fim = parte[parte.length - 1].v.num;
    g.fillText(`@${perfil} · capas dos posts #${ini} a #${fim} · o número embaixo de cada capa é o #N do brutos.md · TOP/FORA/ABAIXO = grupo de desempenho`, C.gap + 4, C.topo / 2 + 2);
    for (let k = 0; k < parte.length; k++) {
      const { v, blob } = parte[k];
      const x = C.gap + (k % C.cols) * (C.tw + C.gap);
      const y = C.topo + C.gap + Math.floor(k / C.cols) * (C.th + C.rot + C.gap);
      let ok = false;
      if (blob) {
        try {
          const bm = await createImageBitmap(blob);
          // imagem inteira dentro do quadro (sem recorte: nenhum texto da capa fica de fora)
          const esc2 = Math.min(C.tw / bm.width, C.th / bm.height);
          const dw = bm.width * esc2, dh = bm.height * esc2;
          g.fillStyle = '#000'; g.fillRect(x, y, C.tw, C.th);
          g.drawImage(bm, x + (C.tw - dw) / 2, y + (C.th - dh) / 2, dw, dh);
          bm.close && bm.close(); ok = true;
        } catch (e) {}
      }
      if (!ok) { g.fillStyle = '#26262e'; g.fillRect(x, y, C.tw, C.th); g.fillStyle = '#8E8C98'; g.font = '600 18px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText('capa não coletada', x + C.tw / 2, y + C.th / 2); g.textAlign = 'left'; }
      const dx = v.desemp ? String(v.desemp.x).replace('.', ',') + '×' : '';
      const rot = [`#${v.num}`, GR_CURTO[v.grupo] || '', dx, ehCarr(v) ? 'carrossel' : ''].filter(Boolean).join('  ');
      g.fillStyle = v.grupo === 'top' || v.grupo === 'fora' ? '#FFB066' : v.grupo === 'abaixo' ? '#A9CBFF' : '#ffffff';
      g.font = '800 18px system-ui, sans-serif';
      g.fillText(rot, x + 4, y + C.th + C.rot / 2 + 1, C.tw - 8);
    }
    const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.86));
    saida.push({ nome: `capas-${pad2(saida.length + 1)}.jpg`, blob, posts: parte.map((c) => c.v) });
  }
  return saida;
}
// 7 melhores em cima, 7 mais fracos embaixo, para comparar o visual lado a lado
async function mosaicoComparativo(capas, perfil) {
  const boas = capas.filter((c) => c.v.grupo === 'top' || c.v.grupo === 'fora').slice(0, 7);
  const fracas = capas.filter((c) => c.v.grupo === 'abaixo').slice(-7).reverse();
  if (!boas.length || !fracas.length) return null;
  const C = CAPA, sec = 30;
  const W = C.cols * C.tw + (C.cols + 1) * C.gap;
  const H = C.topo + 2 * (sec + C.th + C.rot + C.gap) + C.gap;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = '#101014'; g.fillRect(0, 0, W, H); g.textBaseline = 'middle';
  g.fillStyle = '#fff'; g.font = '700 18px system-ui, sans-serif';
  g.fillText(`@${perfil} · comparação: em cima os melhores, embaixo os mais fracos · #N = número no brutos.md`, C.gap + 4, C.topo / 2 + 2);
  const linha = async (lista, y0, titulo, cor) => {
    g.fillStyle = cor; g.font = '800 19px system-ui, sans-serif'; g.fillText(titulo, C.gap + 4, y0 + sec / 2);
    for (let k = 0; k < lista.length; k++) {
      const { v, blob } = lista[k];
      const x = C.gap + k * (C.tw + C.gap), y = y0 + sec;
      g.fillStyle = '#000'; g.fillRect(x, y, C.tw, C.th);
      if (blob) { try { const bm = await createImageBitmap(blob); const e2 = Math.min(C.tw / bm.width, C.th / bm.height); g.drawImage(bm, x + (C.tw - bm.width * e2) / 2, y + (C.th - bm.height * e2) / 2, bm.width * e2, bm.height * e2); bm.close && bm.close(); } catch (e) {} }
      g.fillStyle = cor; g.font = '800 18px system-ui, sans-serif';
      g.fillText(`#${v.num}  ${v.desemp ? String(v.desemp.x).replace('.', ',') + '×' : ''}`, x + 4, y + C.th + C.rot / 2 + 1);
    }
  };
  await linha(boas, C.topo, 'MELHORES (Top 20 e fora da curva)', '#FFB066');
  await linha(fracas, C.topo + sec + C.th + C.rot + C.gap, 'MAIS FRACOS (abaixo da curva)', '#A9CBFF');
  const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.86));
  return { nome: 'comparacao-melhores-x-fracos.jpg', blob, posts: [] };
}
// descrição visual das capas dos carrosséis pela IA (Gemini). Vai num arquivo separado: é interpretação, não dado bruto.
async function visualCarrosseisIA(s, capasCarr) {
  const mos = await mosaicosDeCapas(capasCarr, s.perfil.nome);
  const capasJs = [], padroes = [];
  for (let i = 0; i < mos.length; i += 4) {
    const parte = mos.slice(i, i + 4);
    const nums = parte.flatMap((m) => m.posts.map((v) => v.num));
    const imgs = [];
    for (const m of parte) imgs.push(await blobB64(m.blob));
    const lista = parte.flatMap((m) => m.posts).map((v) => `#${v.num}: ${v.desemp && v.desemp.x != null ? v.desemp.x + 'x' : 's/ desempenho'} · ${v.curtidas ?? '-'} curtidas · gancho lido: ${String(AN.tituloDaPagina((v.paginas || [])[0]) || '').slice(0, 120)}`).join('\n');
    const pedido = `As imagens são mosaicos com as CAPAS (página 1) de carrosséis do Instagram de @${s.perfil.nome}. Embaixo de cada capa há o rótulo #N.\nDados de cada uma:\n${lista}\n\nPara CADA capa #N (${nums.join(', ')}), descreva o visual com objetividade, sem inventar o que não dá para ver. Responda JSON: {"capas":[{"n":N,"tipo":"foto | ilustração | print de tela | só texto | colagem | outro","o_que_aparece":"pessoas, objetos, marcas, cenário","composicao":"onde está o texto e a imagem, enquadramento, espaço vazio","tipografia":"estilo da letra, caixa alta, destaque de palavras, cores do texto","cores_e_clima":"paleta e sensação","chamariz":"o elemento que mais puxa o olho"}],"padroes":["padrões visuais que se repetem nas capas de melhor desempenho em comparação com as piores, citando os #N"]}`;
    try {
      const j = await iaChat('Você descreve imagens de forma objetiva e encontra padrões visuais. Cita as capas pelo número #N. Responde só com JSON válido.', pedido, 12000, imgs);
      (j && j.capas || []).forEach((c) => capasJs.push(c));
      (j && j.padroes || []).forEach((p) => padroes.push(p));
    } catch (e) { padroes.push(`(parte com as capas ${nums[0]}–${nums[nums.length - 1]} não foi analisada: ${(e && e.message) || 'erro'})`); }
  }
  if (!capasJs.length && !padroes.length) return '';
  const porN = new Map(capasJs.map((c) => [Number(c.n), c]));
  const L = [`# Visual das capas dos carrosséis de @${s.perfil.nome} (análise da IA)`, '', `Feito por ${iaChat.ultimo || 'IA'} olhando os mosaicos das capas. É interpretação da IA, separada dos dados brutos (carrosseis.md). Confira nas imagens da pasta capas/.`, ''];
  if (padroes.length) { L.push('## Padrões visuais', ''); padroes.forEach((p) => L.push('- ' + p)); L.push(''); }
  L.push('## Capa por capa', '');
  capasCarr.map((c) => c.v).sort((a, b) => (b.desemp && b.desemp.x || 0) - (a.desemp && a.desemp.x || 0)).forEach((v) => {
    const c = porN.get(v.num);
    L.push(`### #${v.num} · ${v.desemp && v.desemp.x != null ? v.desemp.x + 'x' : 's/ desempenho'} · ${v.curtidas ?? '-'} curtidas`);
    if (!c) { L.push('- (a IA não descreveu esta capa)', ''); return; }
    [['Tipo', c.tipo], ['O que aparece', c.o_que_aparece], ['Composição', c.composicao], ['Tipografia', c.tipografia], ['Cores e clima', c.cores_e_clima], ['Chamariz', c.chamariz]].forEach(([k, t]) => { if (t) L.push(`- **${k}:** ${t}`); });
    L.push('');
  });
  return L.join('\n');
}
async function relatorioIA(s, itens, mosaicos) {
  if (!temIA()) return { md: null, erro: 'Sem chave do Gemini ou do Groq em Ajustes: o relatório da IA não foi gerado.' };
  try {
    const imgs = [];
    if (pref.gemini && mosaicos && mosaicos.length) for (const m of mosaicos.slice(0, 6)) imgs.push(await blobB64(m.blob));
    const j = await iaChat('Você analisa padrões de conteúdo no Instagram. Nunca inventa dados, cita os posts pelo número e responde só com JSON válido.', AN.pedidoRelatorio(itens, { imagens: imgs.length }), 12000, imgs);
    return { md: AN.mdRelatorio(j, itens, { perfil: s.perfil, modelo: iaChat.ultimo, geradoEm: Date.now() }) };
  } catch (e) {
    return { md: null, erro: 'A IA não respondeu: ' + ((e && e.message) || 'erro') };
  }
}
// modo: tudo (zip com tudo), brutos, relatorio, capas, csv
// ---------- entrega ao Vertex ----------
// Cada coleta leva um manifesto.json (contrato "transcriptex-coleta/1"): o Vertex sabe o que chegou sem abrir os arquivos.
function manifestoColeta(s, itens, arquivos, parcial) {
  const carr = itens.filter(ehCarr), vid = itens.filter((v) => !ehCarr(v));
  return {
    contrato: 'transcriptex-coleta/1', app: 'Transcriptex', versao: (A.versao && A.versao()) || '', aparelho: EH_PC ? (EH_MAC ? 'Mac' : 'PC') : 'Android',
    perfil: String((s.perfil && s.perfil.nome) || '').toLowerCase(), pasta: nomeArquivo(s).replace(/\.md$/, ''), criadoEm: new Date().toISOString(), parcial: !!parcial,
    posts: itens.length, carrosseis: carr.length, videos: vid.length,
    comTranscricao: vid.filter((v) => v.transcricao).length, comTextoDasPaginas: carr.filter((v) => (v.paginas || []).some((p) => p.texto)).length,
    seguidores: (s.perfil && s.perfil.seguidores) || null,
    arquivos, destinatarios: ['Argos', 'Astra', 'Lia'],
  };
}
let vertexAvisado = 0;
window.aoVertex = (ok, texto) => {
  if (ok) aviso('Vertex recebeu a coleta' + (texto ? ': ' + texto : '. O Argos atualiza a ficha.'));
  else if (texto === 'sem-rota' && Date.now() - vertexAvisado > 3600000) { vertexAvisado = Date.now(); aviso('Coleta anotada para o Vertex. Ele lê a pasta sozinho; o aviso direto chega com a próxima versão do Vertex.'); }
};
function entregarAoVertex(s, itens, arquivos, base, parcial) {
  if (!A.avisarVertex) return;
  try { A.avisarVertex(base, JSON.stringify(manifestoColeta(s, itens, arquivos, parcial))); } catch (e) {}
}
async function exportarPacote(modo, sessao) {
  if (typeof modo !== 'string') modo = 'tudo';
  const s = sessao || E.sessao;
  if (!s || s.exportando) return;
  s.exportando = true;
  const btn = $('#btn-pacote');
  const meu = () => E.sessao === s;
  if (meu()) btn.disabled = true;
  const passo = (t) => { if (meu()) $('#btn-pacote span').textContent = t; };
  const o = s.saida || { headline: true, legenda: true, transcricao: true, metricas: true, prints: true, insights: false };
  try {
    const base = nomeArquivo(s).replace(/\.md$/, '');
    if (modo === 'textos') {
      // transcrições e legendas prontas, sem esperar capas e prints
      const its = s.itens.filter((v) => v.estado === 'pronto' || (v.et && (v.et.texto === 'ok' || (v.et.texto === 'pulado' && !ehCarr(v)))));
      its.forEach((v, k) => { v.num = k + 1; });
      for (const v of its) { if (!(v.trechos && v.trechos.length)) { const r = await IDB.pegar(v.codigo).catch(() => null); if (r && r.trechos) v.trechos = r.trechos; } }
      const md = AN.mdBrutos({ perfil: s.perfil, itens: its, opcoes: { ...o, headline: false }, medianas: o.metricas ? s.medianas : null, lote: s.lote, geradoEm: Date.now(), parcial: true });
      const tx = [{ nome: 'brutos-textos.md', blob: new Blob([md], { type: 'text/markdown' }) }];
      // o dados.csv sai sempre: é por ele que o Vertex encontra a coleta
      tx.push({ nome: 'dados.csv', blob: new Blob([AN.csvPosts(its, { ...o, headline: false })], { type: 'text/csv' }) });
      tx.push({ nome: 'manifesto.json', blob: new Blob([JSON.stringify(manifestoColeta(s, its, tx.map((a) => a.nome).concat('manifesto.json'), true), null, 2)], { type: 'application/json' }) });
      if (A.salvarEm) for (const a of tx) A.salvarEm(base, a.nome, a.blob.type, await blobB64(a.blob));
      registrarDownload(s, its, 'textos', base, tx.map((a) => a.nome));
      entregarAoVertex(s, its, tx.map((a) => a.nome), base, true);
      aviso(`Textos salvos em Downloads › Transcritor › ${base} (capas e prints vêm depois)`);
      return;
    }
    const itens = s.itens.filter((v) => v.estado === 'pronto');
    itens.forEach((v, k) => { v.num = k + 1; });
    const arquivos = [];
    const querCapas = modo === 'capas' || modo === 'relatorio' || (modo === 'tudo' && o.headline) || modo === 'brutos';
    passo('Juntando as imagens…');
    // imagens só em mosaicos, pensados para a IA ler (nada de arquivo solto por capa)
    const capas = [];
    for (const v of itens) {
      const r = await IDB.pegar(v.codigo);
      if (r && r.trechos && !(v.trechos && v.trechos.length)) v.trechos = r.trechos;
      v.imagens = [];
      const arqs = (r && r.arquivos) || [];
      const capa = arqs.find((x) => /^capa\./.test(x.nome)) || arqs.find((x) => /^pag-0*1\./.test(x.nome));
      v.capaColetada = !!capa;
      if (querCapas) capas.push({ v, blob: capa ? capa.blob : null });
      if (modo !== 'tudo') continue;
      const ordNum = (n) => parseInt((n.match(/\d+/) || ['0'])[0], 10);
      if (o.prints && !ehCarr(v)) {
        const pr = arqs.filter((x) => /^print-/.test(x.nome)).sort((x, y) => ordNum(x.nome) - ordNum(y.nome));
        const tiles = pr.map((x) => { const q = (v.prints || []).find((z) => z.nome === x.nome); return { blob: x.blob, rot: q ? fmtT(q.t) : '' }; });
        const mos = tiles.length ? await montarMosaicos(tiles, false) : [];
        mos.forEach((m, k) => { const nome = `prints/${pad2(v.num)}-${v.codigo}${mos.length > 1 ? '-' + 'abcdefghij'[k] : ''}.jpg`; arquivos.push({ nome, blob: m.blob }); v.imagens.push(`Prints: ${nome}`); });
      }
      if ((o.headline || o.prints) && ehCarr(v)) {
        const pg = arqs.filter((x) => /^pag-/.test(x.nome)).sort((x, y) => ordNum(x.nome) - ordNum(y.nome));
        const mos = pg.length ? await montarMosaicos(pg.map((x) => ({ blob: x.blob, rot: 'p.' + ordNum(x.nome) })), true) : [];
        mos.forEach((m, k) => { const nome = `paginas/${pad2(v.num)}-${v.codigo}${mos.length > 1 ? '-' + 'abcdefghij'[k] : ''}.jpg`; arquivos.push({ nome, blob: m.blob }); v.imagens.push(`Páginas: ${nome}`); });
      }
    }
    let mosCapas = [];
    if (capas.length) {
      passo('Montando os mosaicos das capas…');
      mosCapas = await mosaicosDeCapas(capas, s.perfil.nome);
      mosCapas.forEach((m) => m.posts.forEach((v, k) => v.imagens.unshift(`Capa: capas/${m.nome}, quadro ${k + 1} (rótulo #${v.num})`)));
      const comp = await mosaicoComparativo(capas, s.perfil.nome);
      if (comp) mosCapas.push(comp);
    }
    const imgsCapas = mosCapas.map((m) => ({ nome: 'capas/' + m.nome, blob: m.blob }));
    let nota = '';
    const relatorio = async () => {
      if (s.relatorioMd) return s.relatorioMd;
      passo(pref.gemini ? 'A IA está lendo os textos e as capas…' : 'A IA está analisando…');
      const r = await relatorioIA(s, itens, mosCapas);
      if (r.md) s.relatorioMd = r.md; else nota = r.erro;
      return r.md;
    };
    const brutosMd = () => AN.mdBrutos({ perfil: s.perfil, itens, opcoes: o, medianas: o.metricas ? s.medianas : null, lote: s.lote, geradoEm: Date.now() });
    const salvar = async (lista) => {
      if (!A.salvarEm) return;
      for (const a of lista) {
        const k = a.nome.lastIndexOf('/');
        A.salvarEm(k < 0 ? base : `${base}/${a.nome.slice(0, k)}`, k < 0 ? a.nome : a.nome.slice(k + 1), a.blob.type || 'application/octet-stream', await blobB64(a.blob));
      }
    };
    const entregar = async (nome, mime, blob) => {
      if (A.binInicio) await enviarBinario(nome, mime, blob, true);
      else { const el = document.createElement('a'); el.href = URL.createObjectURL(blob); el.download = nome; el.click(); }
    };
    if (modo === 'brutos' || modo === 'csv' || modo === 'relatorio') {
      let nome, mime, txt;
      if (modo === 'brutos') { nome = 'brutos.md'; mime = 'text/markdown'; txt = brutosMd(); }
      else if (modo === 'csv') { nome = 'dados.csv'; mime = 'text/csv'; txt = AN.csvPosts(itens, o); }
      else { nome = 'relatorio-ia.md'; mime = 'text/markdown'; txt = await relatorio(); }
      if (!txt) { aviso(nota || 'Não consegui gerar o arquivo'); return; }
      const blob = new Blob([txt], { type: mime });
      await salvar([{ nome, blob }]);
      registrarDownload(s, itens, modo, base, [nome]);
      await entregar(`${base}-${nome}`, mime, blob);
      aviso(`Salvo em Downloads › Transcritor › ${base} › ${nome}`);
      return;
    }
    if (modo === 'capas') {
      if (!imgsCapas.length) { aviso('Nenhuma capa guardada para esses posts'); return; }
      await salvar(imgsCapas);
      registrarDownload(s, itens, 'capas', base, imgsCapas.map((a) => a.nome));
      await entregar(`${base}-capas.zip`, 'application/zip', await montarZip(imgsCapas));
      aviso(`Salvo: ${imgsCapas.length} mosaico${imgsCapas.length > 1 ? 's' : ''} de capas`);
      return;
    }
    passo('Montando o arquivo bruto…');
    const textos = [{ nome: 'brutos.md', blob: new Blob([brutosMd()], { type: 'text/markdown' }) }];
    if (itens.some(ehCarr)) textos.push({ nome: 'carrosseis.md', blob: new Blob([AN.mdCarrosseis({ perfil: s.perfil, itens, geradoEm: Date.now() })], { type: 'text/markdown' }) });
    textos.push({ nome: 'dados.csv', blob: new Blob([AN.csvPosts(itens, o)], { type: 'text/csv' }) });
    if (pref.enxuto === 's') textos.push({ nome: 'enxuto.md', blob: new Blob([gerarMdIA(s, itens.map((v, i) => ({ v, i })), {}, 1, 1)], { type: 'text/markdown' }) });
    if (o.insights) { const md = await relatorio(); if (md) textos.push({ nome: 'relatorio-ia.md', blob: new Blob([md], { type: 'text/markdown' }) }); }
    if (o.insights && pref.gemini && capas.some((c) => ehCarr(c.v) && c.blob)) {
      passo('A IA está olhando as capas dos carrosséis…');
      const r = await visualCarrosseisIA(s, capas.filter((c) => ehCarr(c.v) && c.blob));
      if (r) textos.push({ nome: 'carrosseis-visual-ia.md', blob: new Blob([r], { type: 'text/markdown' }) });
    }
    const nomesArq = [...textos.map((t) => t.nome), ...imgsCapas.map((a) => a.nome), ...arquivos.map((a) => a.nome), 'manifesto.json'];
    textos.push({ nome: 'manifesto.json', blob: new Blob([JSON.stringify(manifestoColeta(s, itens, nomesArq, false), null, 2)], { type: 'application/json' }) });
    passo('Salvando…');
    const todos = [...textos, ...imgsCapas, ...arquivos];
    await salvar(todos);
    entregarAoVertex(s, itens, nomesArq, base, false);
    registrarDownload(s, itens, 'tudo', base, [...textos.map((t) => t.nome), ...(imgsCapas.length ? [`capas/ (${imgsCapas.length})`] : []), ...(arquivos.length ? [`mosaicos por post (${arquivos.length})`] : [])]);
    await entregar(base + '.zip', 'application/zip', await montarZip(todos));
    s.resumoPacote = `${itens.length} posts · ${textos.map((t) => t.nome).join(', ')}`;
    aviso(nota ? `Salvo, mas ${nota}` : `Salvo em Downloads › Transcritor › ${base} (${textos.map((t) => t.nome).join(', ')})`);
  } catch (e) {
    aviso('Não consegui montar os arquivos: ' + ((e && e.message) || 'erro'));
  } finally {
    s.exportando = false;
    if (meu()) { btn.disabled = false; $('#btn-pacote span').textContent = 'Baixar arquivos'; }
  }
}
const MOTOR = 'https://claude.ai/code/artifact/d7acb9a6-714c-48f6-957f-1f8fdb246853';
function levarAoMotor() {
  if (!E.sessao) return;
  A.copiar(gerarMd(E.sessao, {}));
  A.toque();
  aviso('Copiado ✓ No Motor, cole no bloco "Transcrições do Instagram"');
  setTimeout(() => A.abrirLink(MOTOR), 900);
}
$('#btn-pacote').addEventListener('click', () => { if (!E.sessao) return; A.toque(); pintarFolhaBaixar(); abrirFolha('f-baixar'); });
function pintarFolhaBaixar() {
  const o = (E.sessao && E.sessao.saida) || {};
  $('#bx-relatorio').classList.toggle('oculto', !temIA());
  $('#bx-relatorio small').textContent = E.sessao && E.sessao.relatorioMd ? 'já gerado: baixa na hora' : 'a IA lê os textos' + (pref.gemini ? ' e as capas' : '') + ' · arquivo separado';
  $('#bx-csv').classList.toggle('oculto', !o.metricas && o.metricas !== undefined);
}
$$('#f-baixar [data-bx]').forEach((b) => b.addEventListener('click', () => { fecharFolhas(); A.toque(); exportarPacote(b.dataset.bx); }));
$('#btn-motor').addEventListener('click', levarAoMotor);

// ---------- descobrir referências gringas ----------
const PAISES = [
  ['us', '🇺🇸', 'EUA', 'United States'], ['ca', '🇨🇦', 'Canadá', 'Canada'], ['gb', '🇬🇧', 'Reino Unido', 'United Kingdom'],
  ['de', '🇩🇪', 'Alemanha', 'Germany'], ['fr', '🇫🇷', 'França', 'France'], ['es', '🇪🇸', 'Espanha', 'Spain'],
  ['it', '🇮🇹', 'Itália', 'Italy'], ['pt', '🇵🇹', 'Portugal', 'Portugal'], ['nl', '🇳🇱', 'Holanda', 'Netherlands'],
  ['se', '🇸🇪', 'Suécia', 'Sweden'], ['ch', '🇨🇭', 'Suíça', 'Switzerland'], ['au', '🇦🇺', 'Austrália', 'Australia'],
  ['mx', '🇲🇽', 'México', 'Mexico'], ['ar', '🇦🇷', 'Argentina', 'Argentina'], ['jp', '🇯🇵', 'Japão', 'Japan'],
  ['kr', '🇰🇷', 'Coreia do Sul', 'South Korea'], ['in', '🇮🇳', 'Índia', 'India'], ['tr', '🇹🇷', 'Turquia', 'Turkey'],
  ['ae', '🇦🇪', 'Emirados', 'United Arab Emirates'], ['br', '🇧🇷', 'Brasil', 'Brazil'],
];
const PRESETS = {
  fortes: ['us', 'gb', 'ca', 'de', 'fr', 'es', 'it', 'au'],
  europa: ['gb', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'se', 'ch'],
  americas: ['us', 'ca', 'mx', 'ar'],
  limpar: [],
};
const paisDe = (c) => PAISES.find((p) => p[0] === String(c || '').toLowerCase());
let descPref = ler('descPref', {});
if (!Array.isArray(descPref.paises)) descPref.paises = ['us', 'gb', 'ca', 'de', 'fr', 'es', 'pt'];
if (descPref.min == null) descPref.min = 10000;
let descobrindo = false, pararDesc = false;
let descAchados = ler('descUltimo', { nicho: '', lista: [] }).lista || [];
let descFila = [];
const MODELOS_CHAT = ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'llama-3.1-8b-instant'];
let verTodosPaises = false;
function pintarDescPref() {
  const lista = verTodosPaises || !descPref.paises.length ? PAISES : PAISES.filter((p) => descPref.paises.includes(p[0]));
  $('#btn-mais-paises').textContent = verTodosPaises ? 'Mostrar só os escolhidos' : `Escolher países (${PAISES.length})`;
  $('#paises').innerHTML = lista.map(([c, f, n]) => `<button type="button" data-pais="${c}" class="${descPref.paises.includes(c) ? 'sel' : ''}">${f} ${n}</button>`).join('');
  $$('#paises [data-pais]').forEach((b) => (b.onclick = () => {
    const c = b.dataset.pais;
    descPref.paises = descPref.paises.includes(c) ? descPref.paises.filter((x) => x !== c) : [...descPref.paises, c];
    gravar('descPref', descPref); A.toque(); pintarDescPref();
  }));
  $('#n-paises').textContent = descPref.paises.length ? `· ${descPref.paises.length}` : '';
  $$('#seg-tamanho button').forEach((b) => b.classList.toggle('sel', +b.dataset.t === descPref.min));
  $('#nota-descobrir').textContent = temIA() ? `IA: ${pref.gemini && A.http ? 'Gemini' : 'Groq'}`
    : 'Dica: com a chave do Gemini ou do Groq (em Ajustes) a IA sugere os perfis e traduz o nicho. Sem ela, eu procuro só pela busca do Instagram, que funciona melhor com termos em inglês.';
}
$('#btn-mais-paises').addEventListener('click', () => { verTodosPaises = !verTodosPaises; A.toque(); pintarDescPref(); });
$$('#atalhos-paises [data-preset]').forEach((b) => b.addEventListener('click', () => { descPref.paises = PRESETS[b.dataset.preset].slice(); gravar('descPref', descPref); pintarDescPref(); A.toque(); }));
$$('#seg-tamanho button').forEach((b) => b.addEventListener('click', () => { descPref.min = +b.dataset.t; gravar('descPref', descPref); pintarDescPref(); pintarAchados(); A.toque(); }));
$('#btn-descobrir').addEventListener('click', () => {
  A.toque(); pintarDescPref();
  const u = ler('descUltimo', null);
  if (u && u.nicho && !$('#in-nicho').value) $('#in-nicho').value = u.nicho;
  if (descPref.chaves && !$('#in-chaves').value) $('#in-chaves').value = descPref.chaves;
  pintarAchados();
  ir('descobrir');
});
const pedirGroq = (fn) => new Promise((ok) => { const id = ++groqSeq; groqPend.set(id, ok); fn(id); });
const erroGroq = (r) => { try { const j = JSON.parse(r.corpo); return (j.error && j.error.message) || r.corpo; } catch (e) { return r.corpo || 'sem resposta'; } };
let modelosChat = null;
async function escolherModelos() {
  if (modelosChat) return modelosChat;
  const pref1 = ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'meta-llama/llama-4-maverick-17b-128e-instruct', 'moonshotai/kimi-k2-instruct', 'qwen/qwen3-32b', 'openai/gpt-oss-20b', 'llama-3.1-8b-instant'];
  let ids = [];
  if (A.groqModelos) {
    const r = await pedirGroq((id) => A.groqModelos(id, pref.chave));
    if (r.status === 401 || r.status === 403) throw new ErroChave();
    try { ids = (JSON.parse(r.corpo).data || []).filter((m) => m.active !== false).map((m) => m.id); } catch (e) {}
  }
  const chat = ids.filter((m) => !/whisper|tts|guard|playai|orpheus|distil|prompt-guard|compound/i.test(m));
  modelosChat = ids.length ? [...pref1.filter((m) => chat.includes(m)), ...chat.filter((m) => !pref1.includes(m))].slice(0, 4) : MODELOS_CHAT;
  if (!modelosChat.length) modelosChat = MODELOS_CHAT;
  return modelosChat;
}
function jsonDoTexto(t) {
  try { return JSON.parse(t); } catch (e) {}
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch (e) {} }
  return null;
}
async function groqChat(msgs, maxTok) {
  let ultimo = '';
  for (const modelo of await escolherModelos()) {
    for (const comFormato of [true, false]) {
      const corpo = { model: modelo, messages: msgs, temperature: 0.3, max_tokens: maxTok || 3500 };
      if (comFormato) corpo.response_format = { type: 'json_object' };
      if (/gpt-oss/.test(modelo)) corpo.reasoning_effort = 'low';
      const r = await pedirGroq((id) => A.groqChat(id, JSON.stringify(corpo), pref.chave));
      if (r.status === 401 || r.status === 403) throw new ErroChave();
      if (r.status === 200) {
        let txt = '';
        try { txt = JSON.parse(r.corpo).choices[0].message.content || ''; } catch (e) {}
        const j = jsonDoTexto(txt);
        if (j) return j;
        ultimo = `${modelo}: resposta fora do formato`;
        break;
      }
      ultimo = `${modelo}: ${r.status} ${erroGroq(r)}`.slice(0, 160);
      if (r.status === 400 && comFormato) continue; // tenta de novo sem exigir JSON
      if (r.status === 429) await dormir(4000);
      break;
    }
  }
  throw new Error(ultimo || 'sem resposta');
}
// ---- Gemini (Google) ----
const httpPend = new Map();
let httpSeq = 0;
window.httpResposta = (id, status, corpo) => { const p = httpPend.get(id); if (p) { httpPend.delete(id); p({ status, corpo }); } };
const pedirHttp = (metodo, url, corpo) => new Promise((ok) => { const id = ++httpSeq; httpPend.set(id, ok); A.http(id, metodo, url, '{"Content-Type":"application/json"}', corpo || ''); });
const GEM = 'https://generativelanguage.googleapis.com/v1beta/';
let modelosGemini = null;
async function escolherGemini() {
  if (modelosGemini) return modelosGemini;
  const r = await pedirHttp('GET', GEM + 'models?pageSize=200&key=' + encodeURIComponent(pref.gemini));
  if (r.status === 400 || r.status === 401 || r.status === 403) throw new ErroChave();
  let ms = [];
  try { ms = (JSON.parse(r.corpo).models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace(/^models\//, '')); } catch (e) {}
  const ver = (n) => { const m = n.match(/gemini-(\d+(?:\.\d+)?)/); return m ? parseFloat(m[1]) : 0; };
  const bons = ms.filter((n) => /^gemini-/.test(n) && /flash/.test(n) && !/image|tts|live|audio|embedding|thinking|exp/.test(n));
  bons.sort((a, b) => ver(b) - ver(a) || (/lite/.test(a) - /lite/.test(b)) || (/preview/.test(a) - /preview/.test(b)));
  modelosGemini = (bons.length ? bons : ['gemini-flash-latest']).slice(0, 3);
  return modelosGemini;
}
async function geminiChat(sistema, pedido, maxTok, imagens) {
  let ultimo = '';
  for (const m of await escolherGemini()) {
    const partes = [{ text: pedido }, ...(imagens || []).map((d) => ({ inline_data: { mime_type: 'image/jpeg', data: d } }))];
    const corpo = { systemInstruction: { parts: [{ text: sistema }] }, contents: [{ role: 'user', parts: partes }], generationConfig: { temperature: 0.3, maxOutputTokens: maxTok || 6000, responseMimeType: 'application/json' } };
    const r = await pedirHttp('POST', GEM + 'models/' + m + ':generateContent?key=' + encodeURIComponent(pref.gemini), JSON.stringify(corpo));
    if (r.status === 401 || r.status === 403) throw new ErroChave();
    if (r.status === 200) {
      let txt = '';
      try { txt = (JSON.parse(r.corpo).candidates[0].content.parts || []).map((p) => p.text || '').join(''); } catch (e) {}
      const j = jsonDoTexto(txt);
      if (j) return j;
      ultimo = `${m}: resposta fora do formato`;
      continue;
    }
    let msg = r.corpo; try { msg = JSON.parse(r.corpo).error.message; } catch (e) {}
    ultimo = `${m}: ${r.status} ${msg}`.slice(0, 160);
    if (r.status === 429) await dormir(3000);
  }
  throw new Error(ultimo || 'sem resposta');
}
const temIA = () => !!((pref.gemini && A.http) || (pref.chave && A.groqChat));
async function iaChat(sistema, pedido, maxTok, imagens) {
  if (pref.gemini && A.http) {
    try { const j = await geminiChat(sistema, pedido, maxTok ? Math.max(maxTok, 6000) : 0, imagens); iaChat.ultimo = 'Gemini' + (imagens && imagens.length ? ' (com as capas)' : ''); return j; }
    catch (e) { if (!(pref.chave && A.groqChat)) throw e; }
  }
  const j = await groqChat([{ role: 'system', content: sistema }, { role: 'user', content: pedido }], maxTok ? Math.min(maxTok, 8000) : 0);
  iaChat.ultimo = 'Groq';
  return j;
}
async function sugerirComIA(nicho, paises, chaves) {
  const lista = paises.map((c) => paisDe(c)).filter(Boolean);
  const porPais = lista.length <= 2 ? 8 : lista.length <= 4 ? 5 : lista.length <= 6 ? 4 : 3;
  const pedido = `Nicho: "${nicho}".${chaves && chaves.length ? `\nPalavras-chave do que eu procuro dentro do nicho: ${chaves.map((c) => `"${c}"`).join(', ')}. Dê preferência a perfis que tratam desses assuntos.` : ''}
Países: ${lista.map((p) => `${p[3]} (código ${p[0]})`).join(', ')}.
Para cada país, liste ${porPais} perfis REAIS e ATIVOS no Instagram, criadores ou marcas, que sejam os maiores e mais influentes nesse nicho naquele país, com Reels e carrosséis fortes. Podem postar no idioma do país ou em inglês. Não invente: se não tiver certeza do @ exato, deixe de fora.
Responda só com JSON neste formato:
{"termos":["3 a 5 termos de busca para o nicho, em inglês e nos idiomas dos países"],"perfis":[{"usuario":"nome de usuário sem @","pais":"código do país da lista","temas":["2 a 4 temas que ele aborda, em português"],"motivo":"por que é referência, em português, até 15 palavras"}]}`;
  return iaChat('Você conhece bem criadores de conteúdo e marcas internacionais no Instagram. Responde sempre em JSON válido.', pedido);
}
async function buscarSemelhantes() {
  const p = E.perfil;
  if (!p) return;
  if (!temIA()) { aviso('Coloque a chave do Gemini (grátis) em Ajustes para buscar semelhantes'); return; }
  aviso('Entendendo do que o perfil trata…');
  const l = E.lotes && E.lotes[0];
  const fortes = ((l && [...l.grupos.top, ...l.grupos.fora]) || E.videos).slice(0, 15)
    .map((v) => umaLinha(v.capaTexto || (v.descricao || '').split('\n').find((x) => x.trim()) || '').slice(0, 140)).filter(Boolean);
  try {
    const j = await iaChat('Você analisa perfis do Instagram. Responde só com JSON válido.',
      `Perfil @${p.nome}. Categoria: ${p.categoria || '-'}. Bio: ${umaLinha(p.bio) || '-'}. Etiquetas: ${etiquetasDe(p.nome).join(', ') || '-'}.
Começo dos posts mais fortes:\n${fortes.map((t) => '- ' + t).join('\n')}
Diga o nicho em 2 a 5 palavras, em português, e de 3 a 6 palavras-chave, em português, dos assuntos específicos que esse perfil trata.
JSON: {"nicho":"...","chaves":["..."]}`);
    const nicho = umaLinha(j && j.nicho), chaves = Array.isArray(j && j.chaves) ? j.chaves.map(umaLinha).filter(Boolean).slice(0, 6) : [];
    if (!nicho) throw new Error('sem nicho');
    descPref.paises = (descPref.paises || []).filter((c) => c !== 'br');
    if (!descPref.paises.length) descPref.paises = PRESETS.fortes.slice();
    descPref.excluir = p.nome.toLowerCase();
    descPref.chaves = chaves.join(', ');
    gravar('descPref', descPref);
    $('#in-nicho').value = nicho;
    $('#in-chaves').value = chaves.join(', ');
    $('#btn-descobrir').click();
    aviso(`Buscando perfis lá fora parecidos com @${p.nome}`);
    setTimeout(() => $('#form-descobrir').requestSubmit(), 300);
  } catch (e) {
    aviso('Não consegui entender o perfil agora: ' + ((e && e.message) || 'erro'));
  }
}
const usuarioValido = (u) => /^[a-z0-9._]{2,30}$/.test(u);
// abre o perfil na página escondida só para ler os números
function espiarPerfil(nome) {
  return exclusivo(async () => {
    capPerfil = '';
    A.igAbrir(`https://www.instagram.com/${nome}/`);
    const t0 = Date.now();
    let u = null;
    const posts = () => [...cap.midias.values()].filter((m) => m.dono && m.dono.toLowerCase() === nome && (m.ehVideo || m.ehCarrossel));
    while (Date.now() - t0 < 11000) {
      await dormir(900);
      A.igPedirEstado();
      u = cap.usuarios.get(nome);
      if (u && (u.seguidores != null || u.totalPosts != null) && (posts().length >= 6 || Date.now() - t0 > 4500)) break;
      const err = Date.now() - t0 > 3500 ? erroDaPagina(cap.estado) : null;
      if (err instanceof ErroLogin || err instanceof ErroLimite) throw err;
      if (err) return null;
    }
    return u && (u.seguidores != null || u.bio || u.full_name) ? { ...u, posts: posts().map(paraItem) } : null;
  });
}
// busca do Instagram por palavra-chave: junta os donos dos posts que aparecem
function buscaInstagram(termo) {
  return exclusivo(async () => {
    capPerfil = '';
    const antes = new Set(cap.midias.keys());
    A.igAbrir(`https://www.instagram.com/explore/search/keyword/?q=${encodeURIComponent(termo)}`);
    for (let k = 0; k < 4; k++) { await dormir(1800); A.igPedirEstado(); if (k === 1) A.igRolar(); }
    const err = erroDaPagina(cap.estado);
    if (err instanceof ErroLogin || err instanceof ErroLimite) throw err;
    const peso = new Map();
    for (const [k, m] of cap.midias) {
      if (antes.has(k) || !m.dono) continue;
      const d = m.dono.toLowerCase();
      peso.set(d, (peso.get(d) || 0) + 1 + (m.views ? Math.log10(m.views + 1) / 6 : 0) + (m.curtidas ? Math.log10(m.curtidas + 1) / 6 : 0));
    }
    return [...peso.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]).slice(0, 8);
  });
}
// lê os primeiros posts do perfil e diz onde ele é mais forte
function forcaDoPerfil(posts) {
  if (!posts || !posts.length) return null;
  const vids = posts.filter((v) => !ehCarr(v)), carrs = posts.filter(ehCarr);
  const mv = mediana(vids.map((v) => v.views)), lv = mediana(vids.map((v) => v.curtidas)), lc = mediana(carrs.map((v) => v.curtidas));
  let forte = '';
  if (vids.length >= 2 && carrs.length >= 2 && lv && lc) forte = lv >= lc * 1.2 ? 'vídeo' : lc >= lv * 1.2 ? 'carrossel' : 'equilibrado';
  else if (vids.length >= posts.length * 0.8) forte = 'vídeo (quase só posta vídeo)';
  else if (carrs.length >= posts.length * 0.8) forte = 'carrossel (quase só posta carrossel)';
  const topV = vids.filter((v) => v.views).sort((a, b) => b.views - a.views)[0];
  const tops = posts.slice().sort((a, b) => (b.views || b.curtidas * 30 || 0) - (a.views || a.curtidas * 30 || 0)).slice(0, 3);
  const tags = {};
  posts.forEach((v) => hashtagsDe(v.descricao).forEach((h) => { const k = h.toLowerCase(); tags[k] = (tags[k] || 0) + 1; }));
  return {
    lidos: posts.length, videos: vids.length, carrosseis: carrs.length,
    medViews: mv, medCurtV: lv, medCurtC: lc, forte, topViews: topV ? topV.views : null,
    tops: tops.map((v) => ({ thumb: v.thumb, rot: v.views ? fmtNum(v.views) + ' views' : v.curtidas ? fmtNum(v.curtidas) + ' curt.' : '', codigo: v.codigo, carr: ehCarr(v) })),
    hashtags: Object.entries(tags).sort((a, b) => b[1] - a[1]).slice(0, 4).map((x) => x[0]),
  };
}
function statusDesc(t, girando) {
  const el = $('#desc-status');
  el.classList.toggle('oculto', !t);
  el.innerHTML = t ? `${girando ? '<span class="girando" style="position:static;width:16px;height:16px;border-width:2px;border-color:rgba(255,154,61,.3);border-top-color:var(--a1)"></span>' : ''}<span>${t}</span>` : '';
}
// perfil que escreve em português quando o Brasil/Portugal não foram escolhidos
function pareceBrasileiro(c) {
  if (descPref.paises.includes('br') || descPref.paises.includes('pt')) return false;
  if (c.pais && paisDe(c.pais)) return false;
  const t = ' ' + [c.info.bio, c.info.categoria, ...((c.forca && c.forca.hashtags) || [])].join(' ').toLowerCase() + ' ';
  const marcas = [' não ', ' você', 'ção', 'ções', ' para ', ' sua ', ' seu ', ' com ', ' é ', ' do ', ' da ', ' que ', ' ã', 'õ'];
  return marcas.filter((m) => t.includes(m)).length >= 2;
}
function pintarAchados() {
  const min = descPref.min || 0;
  const ok = descAchados.filter((c) => c.info && !c.info.privado && (c.info.seguidores == null || c.info.seguidores >= min) && !pareceBrasileiro(c))
    .sort((a, b) => (b.info.seguidores || 0) - (a.info.seguidores || 0));
  const fora = descAchados.filter((c) => c.info && !ok.includes(c)).length;
  $('#lista-descobrir').innerHTML = ok.map((c) => {
    const u = c.info, k = c.usuario;
    return `<div class="desc-perfil">
      <div class="topo-p">${u.foto ? `<img src="${cdn(u.foto)}" alt="">` : '<span class="sem"></span>'}
        <div><b>${paisDe(c.pais) ? paisDe(c.pais)[1] + ' ' : ''}@${esc(k)}${u.verificado ? ' ✓' : ''}</b><small>${[u.full_name, u.seguidores != null ? fmtNum(u.seguidores) + ' seguidores' : '', u.totalPosts != null ? fmtNum(u.totalPosts) + ' posts' : '', paisDe(c.pais) ? paisDe(c.pais)[2] : c.pais].filter(Boolean).map(esc).join(' · ')}</small></div></div>
      ${c.motivo ? `<div class="motivo">${esc(c.motivo)}</div>` : ''}
      ${(c.temas && c.temas.length) || (c.forca && c.forca.hashtags.length) ? `<div class="temas">${[...(c.temas || []), ...((c.forca && !(c.temas || []).length) ? c.forca.hashtags : [])].slice(0, 5).map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
      ${u.bio || u.categoria ? `<div class="bio">${esc([u.categoria, u.bio].filter(Boolean).join(' · '))}</div>` : ''}
      ${c.forca ? `<div class="forca">${c.forca.forte ? `Mais forte em <b>${esc(c.forca.forte)}</b><br>` : ''}${[
    c.forca.videos ? `${c.forca.videos} vídeos${c.forca.medViews ? ` · mediana ${fmtNum(Math.round(c.forca.medViews))} views` : ''}${c.forca.topViews ? ` · top ${fmtNum(c.forca.topViews)}` : ''}` : '',
    c.forca.carrosseis ? `${c.forca.carrosseis} carrosséis${c.forca.medCurtC ? ` · mediana ${fmtNum(Math.round(c.forca.medCurtC))} curtidas` : ''}` : '',
  ].filter(Boolean).join('<br>')}<br><small style="color:var(--mudo)">nos ${c.forca.lidos} posts mais recentes</small></div>` : ''}
      ${c.forca && c.forca.tops.length ? `<div class="tops">${c.forca.tops.map((t) => `<figure>${t.thumb ? `<img src="${cdn(t.thumb)}" alt="">` : ''}<figcaption>${t.carr ? '▦ ' : '▶ '}${esc(t.rot)}</figcaption></figure>`).join('')}</div>` : ''}
      <div class="acoes-p">
        <button type="button" class="pri" data-analisar="${esc(k)}">Ver posts</button>
        <button type="button" data-ig="${esc(k)}">Abrir Instagram</button>
        <button type="button" data-seguir="${esc(k)}">${acomp[k] ? '★ Acompanhando' : '☆ Acompanhar'}</button>
      </div></div>`;
  }).join('') + (fora ? `<p class="nota-descobrir">${fora} perfil${fora > 1 ? 's' : ''} escondido${fora > 1 ? 's' : ''} por ser privado, menor que o tamanho escolhido ou brasileiro.</p>` : '')
    + (descFila.length ? `<div class="rotulo" style="margin-top:14px">Na fila para conferir · ${descFila.length}</div>` + descFila.map((c) => `<div class="fila-desc ${c.agora ? 'agora' : ''}">${paisDe(c.pais) ? paisDe(c.pais)[1] + ' ' : ''}<b>@${esc(c.usuario)}</b>${c.agora ? ' · conferindo…' : ''}${c.motivo ? `<small>${esc(c.motivo)}</small>` : ''}</div>`).join('') : '');
  $$('#lista-descobrir [data-analisar]').forEach((b) => (b.onclick = () => { A.toque(); E.voltarPara = 'descobrir'; $('#in-perfil').value = b.dataset.analisar; buscar(b.dataset.analisar); }));
  $$('#lista-descobrir [data-ig]').forEach((b) => (b.onclick = () => { A.toque(); verNoInstagram(b.dataset.ig); }));
  $$('#lista-descobrir [data-seguir]').forEach((b) => (b.onclick = () => {
    const k = b.dataset.seguir;
    if (acomp[k]) delete acomp[k];
    else acomp[k] = { desde: Date.now(), visto: Date.now(), codigos: [], titulo: k };
    gravar('acomp', acomp); A.toque(); pintarAcomp(); pintarAchados();
  }));
}
function verNoInstagram(nome) {
  if (!A.igAbrir) return A.abrirLink(`https://www.instagram.com/${nome}/`);
  exclusivo(async () => { capPerfil = ''; A.igAbrir(`https://www.instagram.com/${nome}/`); A.igMostrar && A.igMostrar(true); });
}
$('#form-descobrir').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (descobrindo) { pararDesc = true; statusDesc('Parando…', true); return; }
  const nicho = $('#in-nicho').value.trim();
  if (!nicho) { $('#in-nicho').focus(); return aviso('Escreva o nicho'); }
  if (!descPref.paises.length) return aviso('Escolha pelo menos um país');
  const chaves = $('#in-chaves').value.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 8);
  descPref.chaves = $('#in-chaves').value.trim(); gravar('descPref', descPref);
  if (!temCaptura()) return aviso('Só funciona no app');
  if (!A.logado()) { depoisDoLogin = null; abrirFolha('f-login'); return; }
  $('#in-nicho').blur();
  descobrindo = true; pararDesc = false; A.toque(); A.manterTelaLigada(true);
  $('#btn-procurar span').textContent = 'Parar';
  descAchados = [];
  pintarAchados();
  $('#desc-termos').classList.add('oculto');
  const candidatos = new Map();
  try {
    let termos = [];
    if (temIA()) {
      statusDesc('Pedindo sugestões à IA…', true);
      try {
        const r = await sugerirComIA(nicho, descPref.paises, chaves);
        termos = (r.termos || []).map((t) => String(t).trim()).filter(Boolean).slice(0, 5);
        for (const p of r.perfis || []) {
          const u = String(p.usuario || '').replace(/^@/, '').trim().toLowerCase();
          if (usuarioValido(u) && !candidatos.has(u)) candidatos.set(u, { usuario: u, pais: String(p.pais || '').toLowerCase(), motivo: p.motivo || '', temas: Array.isArray(p.temas) ? p.temas.slice(0, 4).map(String) : [] });
        }
      } catch (e2) {
        aviso(e2 instanceof ErroChave ? 'A chave da IA foi recusada. Vou só pela busca do Instagram.' : 'A IA não respondeu. Vou só pela busca do Instagram.');
        if (!(e2 instanceof ErroChave)) $('#nota-descobrir').textContent = 'Motivo: ' + ((e2 && e2.message) || 'sem resposta');
      }
    }
    if (!termos.length) termos = [nicho];
    // palavras-chave também viram busca no Instagram (depois dos termos da IA)
    for (const c of chaves) if (!termos.some((t) => t.toLowerCase() === c.toLowerCase())) termos.push(c);
    $('#desc-termos').innerHTML = termos.map((t) => `<span class="etq sug">${esc(t)}</span>`).join('');
    $('#desc-termos').classList.remove('oculto');
    for (const t of termos.slice(0, (candidatos.size ? 2 : 3) + Math.min(2, chaves.length))) {
      if (pararDesc) break;
      statusDesc(`Buscando "${esc(t)}" no Instagram…`, true);
      try {
        for (const u of await buscaInstagram(t)) if (!candidatos.has(u)) candidatos.set(u, { usuario: u, pais: '', motivo: `Apareceu na busca do Instagram por "${t}"` });
      } catch (e3) { if (e3 instanceof ErroLogin || e3 instanceof ErroLimite) throw e3; }
    }
    if (descPref.excluir) { candidatos.delete(descPref.excluir); descPref.excluir = ''; gravar('descPref', descPref); }
    const lista = [...candidatos.values()].slice(0, 30);
    descFila = lista.slice();
    pintarAchados();
    let k = 0;
    for (const c of lista) {
      if (pararDesc) break;
      k++;
      c.agora = true; pintarAchados();
      statusDesc(`Conferindo @${esc(c.usuario)} · ${k} de ${lista.length}`, true);
      const u = await espiarPerfil(c.usuario);
      c.agora = false;
      descFila = descFila.filter((x) => x !== c);
      if (u) { c.forca = forcaDoPerfil(u.posts); delete u.posts; c.info = u; descAchados.push(c); }
      pintarAchados();
      await dormir(700);
    }
    const bons = descAchados.filter((c) => !c.info.privado && (c.info.seguidores == null || c.info.seguidores >= (descPref.min || 0)) && !pareceBrasileiro(c)).length;
    statusDesc(bons ? `${bons} perfis conferidos. Toque em "Ver posts" para analisar.` : 'Não achei perfis com esse filtro. Tente um termo em inglês ou outro tamanho.', false);
    gravar('descUltimo', { nicho, lista: descAchados.map((c) => ({ ...c, info: { ...c.info } })) });
  } catch (e) {
    if (e instanceof ErroLogin) { statusDesc('', false); depoisDoLogin = null; abrirFolha('f-login'); }
    else if (e instanceof ErroLimite) statusDesc('O Instagram pediu uma pausa. Os perfis já conferidos ficam aqui.', false);
    else statusDesc('Parou: ' + esc((e && e.message) || 'erro'), false);
  } finally {
    descobrindo = false; A.manterTelaLigada(false);
    descFila = []; pintarAchados();
    $('#btn-procurar span').textContent = 'Procurar perfis';
    capPerfil = '';
  }
});

// ---------- banco de headlines: headline da capa + legenda, sem transcrever ----------
// Modelo de cada registro (v2) e regras: ver analise.js (migrarRegistro, classificarTextoCapa, relatorioQualidade)
const HLDB = (() => {
  let p = null;
  const abrir = () => p || (p = new Promise((ok, falha) => {
    const r = indexedDB.open('headlines', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('capas', { keyPath: 'codigo' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { p = null; falha(r.error); };
  }));
  const op = async (modo, fn) => {
    const db = await abrir();
    return new Promise((ok, falha) => {
      const t = db.transaction('capas', modo);
      const req = fn(t.objectStore('capas'));
      t.oncomplete = () => ok(req ? req.result : undefined);
      t.onerror = () => falha(t.error);
    });
  };
  return { guardar: (r) => op('readwrite', (s) => s.put(r)), pegar: (c) => op('readonly', (s) => s.get(c)) };
})();
let banco = ler('bancoHeadlines', {});
for (const k of Object.keys(banco)) banco[k] = AN.migrarRegistro(banco[k]);
let hlPref = Object.assign({ qtd: 30, tipo: 'video', filtro: 'todos', perfil: '', mos: '3x3' }, ler('hlPref', {}));
let coletandoHl = false, pararHl = false, ultimoRelatorio = null;
const salvarBanco = () => gravar('bancoHeadlines', banco);
const salvarHlPref = () => gravar('hlPref', hlPref);
function pintarHlPref() {
  $$('#seg-hl-qtd button').forEach((b) => b.classList.toggle('sel', +b.dataset.q === hlPref.qtd));
  $$('#seg-hl-tipo button').forEach((b) => b.classList.toggle('sel', b.dataset.t === hlPref.tipo));
  $$('#seg-hl-filtro button').forEach((b) => b.classList.toggle('sel', b.dataset.f === hlPref.filtro));
  $$('#seg-hl-mos button').forEach((b) => b.classList.toggle('sel', b.dataset.m === hlPref.mos));
  const perfis = [...new Set(Object.values(banco).map((x) => x.perfil))].sort();
  $('#sel-hl-perfil').innerHTML = `<option value="">Todos os perfis (${perfis.length})</option>` + perfis.map((p) => `<option value="${esc(p)}" ${p === hlPref.perfil ? 'selected' : ''}>@${esc(p)}</option>`).join('');
  const sug = [...new Set([...Object.keys(acomp), ...ler('historico', []).map((x) => x.perfil && x.perfil.nome).filter(Boolean)])].slice(0, 8);
  $('#hl-atalhos').innerHTML = sug.map((n) => `<button type="button" class="etq sug" data-hlp="${esc(n)}">@${esc(n)}</button>`).join('');
  $$('#hl-atalhos [data-hlp]').forEach((b) => (b.onclick = () => { $('#in-hl').value = b.dataset.hlp; A.toque(); }));
}
$$('#seg-hl-qtd button').forEach((b) => b.addEventListener('click', () => { hlPref.qtd = +b.dataset.q; salvarHlPref(); pintarHlPref(); A.toque(); }));
$$('#seg-hl-tipo button').forEach((b) => b.addEventListener('click', () => { hlPref.tipo = b.dataset.t; salvarHlPref(); pintarHlPref(); A.toque(); }));
$$('#seg-hl-filtro button').forEach((b) => b.addEventListener('click', () => { hlPref.filtro = b.dataset.f; salvarHlPref(); pintarHlPref(); pintarBanco(); A.toque(); }));
$$('#seg-hl-mos button').forEach((b) => b.addEventListener('click', () => { hlPref.mos = b.dataset.m; salvarHlPref(); pintarHlPref(); A.toque(); }));
$('#sel-hl-perfil').addEventListener('change', (e) => { hlPref.perfil = e.target.value; salvarHlPref(); pintarBanco(); });
$('#btn-headlines').addEventListener('click', () => { A.toque(); pintarHlPref(); pintarBanco(); ir('headlines'); });

const ROT_STATUS = { completa: 'completa', parcial: 'parcial', revisao: 'revisar', ausente: 'sem texto na capa', falhou: 'falha' };
function listaBanco(semFiltro) {
  return Object.values(banco)
    .filter((x) => !hlPref.perfil || x.perfil === hlPref.perfil)
    .filter((x) => semFiltro || hlPref.filtro !== 'fogo' || (x.desemp && x.desemp.x >= 2))
    .sort((a, b) => ((b.desemp && b.desemp.x) || 0) - ((a.desemp && a.desemp.x) || 0) || ((b.metricas && (b.metricas.views || b.metricas.curtidas)) || 0) - ((a.metricas && (a.metricas.views || a.metricas.curtidas)) || 0));
}
function pintarQualidade(q) {
  if (!q) { $('#hl-qualidade').innerHTML = ''; return; }
  const i = q.indicadores, c = q.cobertura;
  const card = (n, rot, cls) => `<div class="q-card ${cls || ''}"><b>${n}</b><small>${rot}</small></div>`;
  $('#hl-qualidade').innerHTML = `<div class="q-grade">
      ${card(i.headlines_completas, 'completas', 'ok')}${card(i.headlines_parciais + i.headlines_revisao, 'para revisar', i.headlines_parciais + i.headlines_revisao ? 'atencao' : '')}
      ${card(i.headlines_ausentes, 'sem texto na capa')}${card(i.headlines_falha_ocr + i.capas_faltando, 'falhas', i.headlines_falha_ocr + i.capas_faltando ? 'erro' : '')}
    </div>
    <details class="dica-dobra q-det"><summary>Cobertura da coleta (${i.posts_processados} posts)</summary>
      <p>Capas salvas: <b>${i.capas_disponiveis}</b> (${c.capa_pct}%) · Legendas: <b>${i.legendas_completas}</b> (${c.legenda_pct}%) · Com views: <b>${i.com_views}</b> (${c.views_pct}%) · Com curtidas: <b>${i.com_curtidas}</b> · Parciais: <b>${i.headlines_parciais}</b> · Revisar: <b>${i.headlines_revisao}</b></p>
      ${q.avisos.length ? `<p>${q.avisos.map(esc).join('<br>')}</p>` : ''}
    </details>`;
}
const urlsHl = [];
let hlFormAberto = false;
function pintarFormHl() {
  const tem = Object.keys(banco).length > 0;
  const aberto = !tem || hlFormAberto || coletandoHl;
  $('#form-hl').classList.toggle('oculto', !aberto);
  $('#btn-hl-novo').classList.toggle('oculto', aberto);
}
$('#btn-hl-novo').addEventListener('click', () => { hlFormAberto = true; A.toque(); pintarFormHl(); $('#in-hl').focus(); });
async function pintarBanco() {
  pintarFormHl();
  const l = listaBanco();
  $('#hl-sub').textContent = `${Object.keys(banco).length} posts no banco`;
  $('#hl-acoes').classList.toggle('oculto', !l.length);
  $('#hl-mos-barra').classList.toggle('oculto', !l.length);
  pintarQualidade(l.length ? AN.relatorioQualidade(listaBanco(true)) : null);
  urlsHl.splice(0).forEach((u) => URL.revokeObjectURL(u));
  $('#lista-hl').innerHTML = l.length ? l.slice(0, 400).map((x, i) => {
    const h = x.headline || {}, m = x.metricas || {};
    return `
    <button type="button" class="hl" data-hl="${esc(x.codigo)}">
      <span class="num">${i + 1}</span>
      <span class="sem" data-capa="${esc(x.codigo)}"></span>
      <span style="flex:1;min-width:0"><b class="${h.clean ? '' : 'vazio'}">${esc(h.clean || (h.status === 'falhou' ? '(falha ao ler a capa)' : '(sem texto na capa)'))}</b>
        <small><span class="st st-${esc(h.status)}">${esc(ROT_STATUS[h.status] || h.status || '?')}</span>${[x.desemp ? `<span class="${x.desemp.x >= 2 ? 'fogo' : ''}">${x.desemp.x >= 2 ? '🔥 ' : ''}${fmtX(x.desemp.x)} ${esc(x.desemp.base)}</span>` : '', m.views ? fmtNum(m.views) + ' views' : m.curtidas ? fmtNum(m.curtidas) + ' curt.' : '', x.tipo === 'carrossel' ? 'carrossel' : 'vídeo', '@' + esc(x.perfil)].filter(Boolean).map((t) => ' · ' + t).join('')}</small>
        ${h.motivo ? `<span class="leg">${esc(h.motivo)}</span>` : ''}
        ${x.legenda && x.legenda.texto ? `<span class="leg">${esc(umaLinha(x.legenda.texto).slice(0, 160))}</span>` : ''}</span>
    </button>`;
  }).join('') : '<p class="nota-descobrir" style="margin-top:14px">Nenhuma headline ainda. Digite um @ e toque em Coletar.</p>';
  $$('#lista-hl [data-hl]').forEach((b) => (b.onclick = () => {
    const x = banco[b.dataset.hl];
    if (x && x.headline && x.headline.clean) { A.copiar(x.headline.clean); aviso('Headline copiada'); }
  }));
  for (const el of $$('#lista-hl [data-capa]').slice(0, 150)) {
    try {
      const r = await HLDB.pegar(el.dataset.capa);
      if (r && r.blob && el.isConnected) { const u = URL.createObjectURL(r.blob); urlsHl.push(u); el.outerHTML = `<img src="${u}" alt="">`; }
    } catch (e) {}
  }
}
function statusHl(t, girando) {
  const el = $('#hl-status');
  el.classList.toggle('oculto', !t);
  el.innerHTML = t ? `${girando ? '<span class="girando" style="position:static;width:16px;height:16px;border-width:2px;border-color:rgba(255,154,61,.3);border-top-color:var(--a1)"></span>' : ''}<span>${t}</span>` : '';
}
// capa guardada em até 720 px de largura, sem distorcer
async function reduzirCapa(blob) {
  try {
    const b = await createImageBitmap(blob);
    const f = Math.min(1, 720 / b.width);
    const c = document.createElement('canvas'); c.width = Math.round(b.width * f); c.height = Math.round(b.height * f);
    c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
    const dim = { largura: b.width, altura: b.height };
    b.close && b.close();
    return { blob: await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.82)), ...dim };
  } catch (e) { return null; }
}
// baixa a capa registrando a origem e o motivo da falha; tenta links novos se os antigos expiraram
async function obterCapa(v) {
  const tentativas = [];
  const tentar = async (url, origem) => {
    if (!url) { tentativas.push(`${origem}: sem link`); return null; }
    try { const b = await baixarImagem(url); return { blob: b, origem }; } catch (e) { tentativas.push(`${origem}: ${e.message}`); return null; }
  };
  let r = await tentar(v.capa, 'capa_da_fonte');
  if (!r && v.thumb && v.thumb !== v.capa) r = await tentar(v.thumb, 'miniatura_da_fonte');
  if (!r && temCaptura()) {
    try { await atualizarUrls(v); } catch (e) { tentativas.push('reabrir o post: ' + e.message); }
    r = await tentar(v.capa, 'capa_da_fonte (link renovado)');
  }
  return r ? { ...r, tentativas } : { blob: null, origem: null, tentativas };
}
// views: a grade do perfil não traz reproduções; a aba Reels traz (play_count)
function coletarViewsReels(nome, codigos, parar) {
  return exclusivo(async () => {
    capPerfil = '';
    A.igAbrir(`https://www.instagram.com/${nome}/reels/`);
    const faltam = () => codigos.filter((c) => { const m = cap.midias.get(c); return !(m && m.views > 0); }).length;
    const t0 = Date.now();
    let antes = -1, parado = 0;
    while (Date.now() - t0 < Math.min(180000, 20000 + codigos.length * 900)) {
      await dormir(1500);
      A.igPedirEstado();
      const f = faltam();
      statusHl(`Lendo as views na aba Reels… ${codigos.length - f} de ${codigos.length}`, true);
      if (!f || (parar && parar())) break;
      if (f === antes) { parado++; if (parado === 3 && A.igRolarVolta) { A.igRolarVolta(); continue; } if (parado >= 7) break; } else parado = 0;
      antes = f;
      A.igRolar();
    }
    capPerfil = '';
  });
}
$('#form-hl').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (coletandoHl) { pararHl = true; statusHl('Parando…', true); return; }
  const nome = limparPerfil($('#in-hl').value);
  if (!nome) { $('#in-hl').focus(); return aviso('Digite o @ do perfil'); }
  if (!temCaptura()) return aviso('Só funciona no app');
  if (!A.logado()) { depoisDoLogin = null; abrirFolha('f-login'); return; }
  $('#in-hl').value = nome; $('#in-hl').blur();
  coletandoHl = true; pararHl = false; A.toque(); A.manterTelaLigada(true);
  $('#btn-hl span').textContent = 'Parar';
  let encontrados = 0;
  try {
    statusHl(`Lendo o feed de @${esc(nome)}…`, true);
    const todos = hlPref.qtd >= 999;
    const r = await capturarPerfil(nome, todos ? 600 : hlPref.qtd + 6, false, {
      tempo: todos ? 10 * 60000 : 90000, paciencia: todos ? 14 : 9,
      parar: () => pararHl,
      aoProgresso: (n) => statusHl(`Lendo o feed de @${esc(nome)}… ${n} posts`, true),
    });
    let lista = r.videos;
    encontrados = lista.length;
    if (hlPref.tipo === 'video') lista = lista.filter((v) => !ehCarr(v));
    if (!todos) lista = lista.slice(0, hlPref.qtd);
    // views pela aba Reels (antes de calcular o desempenho)
    const vids = lista.filter((v) => !ehCarr(v));
    if (vids.length && !pararHl && vids.filter((v) => v.views > 0).length < vids.length * 0.5) {
      try {
        await coletarViewsReels(nome, vids.map((v) => v.codigo), () => pararHl);
        for (const v of vids) { const m = cap.midias.get(v.codigo); if (m && m.views > 0) v.views = m.views; }
      } catch (e2) { if (e2 instanceof ErroLogin || e2 instanceof ErroLimite) throw e2; }
    }
    // desempenho sobre todos os posts lidos do perfil (mesmo grupo), como documentado
    AN.calcularDesempenho(r.videos);
    const coletadoEm = new Date().toISOString();
    let k = 0;
    for (const v of lista) {
      if (pararHl) break;
      k++;
      statusHl(`Lendo as capas · ${k} de ${lista.length}`, true);
      const velho = banco[v.codigo];
      const reg = {
        v: 2, codigo: v.codigo, perfil: nome, tipo: ehCarr(v) ? 'carrossel' : 'video', link: linkPost(v),
        publicado: v.data ? new Date(v.data * 1000).toISOString() : null, coletadoEm, duracao: v.duracao || null,
        headline: null, secundario: [],
        legenda: v.descricao ? { texto: v.descricao, status: 'completa', fonte: 'dados_do_instagram' }
          : v.dom ? { texto: '', status: 'indisponivel', fonte: 'grade_da_pagina (sem legenda nos dados)' }
          : { texto: '', status: 'vazia', fonte: 'dados_do_instagram' },
        capa: null,
        metricas: { views: v.views > 0 ? v.views : null, curtidas: v.curtidas ?? null, comentarios: v.comentarios ?? null, compartilhamentos: v.compartilhamentos ?? null, salvamentos: null },
        desemp: v.desemp || null, categorias: null, avisos: [], erros: [],
      };
      if (!reg.metricas.views && reg.tipo === 'video') reg.avisos.push('views não disponíveis (nem na aba Reels)');
      const reaproveitar = velho && velho.v === 2 && velho.capa && velho.capa.status === 'ok' && velho.headline && velho.headline.status !== 'falhou' && velho.headline.linhasOcr !== undefined && (await HLDB.pegar(v.codigo));
      if (reaproveitar) {
        reg.headline = velho.headline; reg.secundario = velho.secundario || []; reg.capa = velho.capa;
      } else {
        const c = await obterCapa(v);
        if (!c.blob) {
          reg.capa = { status: 'falhou', origem: null, erro: c.tentativas.join(' | ').slice(0, 300) || 'sem link de imagem', arquivo: null };
          reg.headline = { raw: null, clean: null, fonte: null, confianca: null, status: 'falhou', motivo: 'não foi possível baixar a capa', timestamp: null };
          reg.erros.push('capa: ' + reg.capa.erro);
        } else {
          const ocr = await lerOcrBlocos(c.blob);
          const cl = AN.classificarTextoCapa(ocr, reg.tipo === 'carrossel' ? 'ocr_pagina1' : 'ocr_capa');
          reg.headline = { ...cl.headline, linhasOcr: cl.linhasOcr, motorOcr: ocr && ocr.motor || null };
          reg.secundario = cl.secundario;
          if (ocr && ocr.erro) reg.erros.push('ocr: ' + ocr.erro);
          const red = await reduzirCapa(c.blob);
          if (red && red.blob) {
            await HLDB.guardar({ codigo: v.codigo, blob: red.blob });
            reg.capa = { status: 'ok', origem: c.origem, largura: red.largura, altura: red.altura, erro: null, tentativas: c.tentativas.length ? c.tentativas : undefined };
          } else {
            reg.capa = { status: 'falhou', origem: c.origem, erro: 'imagem corrompida (não abriu)', arquivo: null };
            reg.erros.push('capa corrompida');
          }
        }
      }
      reg.categorias = AN.categoriasHeadline(reg.headline && reg.headline.clean);
      banco[v.codigo] = reg;
      if (k % 5 === 0) salvarBanco();
    }
    // padrão do perfil: texto curto repetido no mesmo lugar = legenda da fala
    AN.reclassificarPorPerfil(Object.values(banco).filter((x) => x.perfil === nome));
    salvarBanco();
    hlPref.perfil = nome; salvarHlPref(); pintarHlPref();
    const doPerfil = Object.values(banco).filter((x) => x.perfil === nome);
    ultimoRelatorio = AN.relatorioQualidade(doPerfil, { encontrados });
    const ind = ultimoRelatorio.indicadores;
    statusHl(`${k} posts de @${esc(nome)} processados · ${ind.headlines_completas} completas, ${ind.headlines_parciais} parciais, ${ind.headlines_revisao} para revisar, ${ind.headlines_ausentes} sem texto, ${ind.headlines_falha_ocr} falhas · ${ind.capas_disponiveis} capas · ${ind.com_views} com views.`, false);
    pintarBanco();
  } catch (e) {
    if (e instanceof ErroLogin) { statusHl('', false); depoisDoLogin = null; abrirFolha('f-login'); }
    else if (e instanceof ErroLimite) statusHl('O Instagram pediu uma pausa. O que já foi lido ficou no banco.', false);
    else statusHl('Parou: ' + esc((e && e.message) || 'erro'), false);
    salvarBanco(); pintarBanco();
  } finally {
    coletandoHl = false; A.manterTelaLigada(false); hlFormAberto = false;
    $('#btn-hl span').textContent = 'Coletar headlines';
    pintarFormHl();
  }
});
$('#btn-hl-copiar').addEventListener('click', () => {
  const l = listaBanco().filter((x) => x.headline && x.headline.clean);
  if (!l.length) return;
  A.copiar(l.map((x, i) => `${i + 1}. ${x.headline.clean} [${ROT_STATUS[x.headline.status] || x.headline.status}]${x.desemp ? ` — ${x.desemp.x >= 2 ? '🔥 ' : ''}${fmtX(x.desemp.x)} ${x.desemp.base}` : ''} (@${x.perfil})`).join('\n'));
  aviso(`${l.length} headlines copiadas`);
});
// pacote: manifest.json, posts.json, headlines.csv, resumo.md, legendas/, transcricoes/, capas/, mosaicos/, relatorio_qualidade.json
$('#btn-hl-ia').addEventListener('click', async () => {
  const btn = $('#btn-hl-ia'), rot = $('#btn-hl-ia span');
  const l = listaBanco();
  if (!l.length || btn.disabled) return;
  btn.disabled = true; A.toque();
  try {
    const num = (i) => String(i + 1).padStart(3, '0');
    const arquivos = [];
    const regs = l.map((x) => JSON.parse(JSON.stringify(x)));
    // capas individuais (todas as disponíveis)
    const tiles = [];
    for (let i = 0; i < regs.length; i++) {
      rot.textContent = `Capas ${i + 1} de ${regs.length}…`;
      const r = regs[i];
      const c = await HLDB.pegar(r.codigo);
      if (c && c.blob) {
        const nomeArq = `capas/${num(i)}-${r.codigo}.jpg`;
        arquivos.push({ nome: nomeArq, blob: c.blob });
        r.capa = { ...(r.capa || {}), status: 'ok', arquivo: nomeArq };
        tiles.push({ blob: c.blob, rot: '#' + (i + 1) });
      } else if (r.capa && r.capa.status === 'ok') {
        r.capa = { ...r.capa, status: 'falhou', erro: 'capa não encontrada no armazenamento do app', arquivo: null };
      }
      // transcrição, se este post já foi transcrito no app (camada separada)
      const m = memoria[r.codigo];
      r.transcricao = m && m.transcricao ? { texto: m.transcricao, status: 'disponivel', fonte: 'transcrição feita no Transcriptex' } : { texto: null, status: 'nao_coletada' };
      if (r.legenda && r.legenda.texto) arquivos.push({ nome: `legendas/${num(i)}-${r.codigo}.txt`, blob: new Blob([r.legenda.texto], { type: 'text/plain' }) });
      if (r.transcricao.texto) arquivos.push({ nome: `transcricoes/${num(i)}-${r.codigo}.txt`, blob: new Blob([r.transcricao.texto], { type: 'text/plain' }) });
    }
    // mosaicos de TODAS as capas disponíveis, na grade escolhida
    rot.textContent = 'Montando mosaicos…';
    const [cols, linhas] = hlPref.mos.split('x').map(Number);
    const mos = tiles.length ? await montarMosaicos(tiles, true, { cols, porArquivo: cols * linhas, conter: true }) : [];
    const nomesMos = mos.map((m, k) => `mosaicos/mosaico-${String(k + 1).padStart(2, '0')}.jpg`);
    mos.forEach((m, k) => arquivos.push({ nome: nomesMos[k], blob: m.blob }));
    const q = AN.relatorioQualidade(regs);
    const md = AN.mdResumo(regs, q, { mosaicos: nomesMos });
    const posts = regs.map((r, i) => ({ ordem: i + 1, ...r }));
    const manifest = {
      app: 'Transcritor', versao: (A.versao && A.versao()) || '', gerado_em: new Date().toISOString(), modelo: 'v2',
      ordem: 'desempenho relativo (maior primeiro)', formula_desempenho: AN.FORMULA,
      arquivos: { 'posts.json': 'todos os posts, com status de cada campo', 'headlines.csv': 'uma linha por post', 'resumo.md': 'resumo legível para IA, com legendas integrais', 'relatorio_qualidade.json': 'cobertura e avisos' },
      mosaicos: [],
      posts: posts.map((p) => ({ numero: p.ordem, codigo: p.codigo, link: p.link, capa: p.capa && p.capa.arquivo || null, legenda: p.legenda && p.legenda.texto ? `legendas/${num(p.ordem - 1)}-${p.codigo}.txt` : null, transcricao: p.transcricao && p.transcricao.texto ? `transcricoes/${num(p.ordem - 1)}-${p.codigo}.txt` : null })),
      limitacoes: ['salvamentos não são públicos no Instagram', 'views só aparecem quando o Instagram mostra (aba Reels)', 'headline vem de OCR da capa: confira os itens "revisar"', 'o desempenho não prova que a headline causou o resultado'],
    };
    // cada mosaico lista os posts que ele mostra (só entram posts com capa)
    let idx = 0;
    manifest.mosaicos = nomesMos.map((n) => ({ arquivo: n, posts: [] }));
    posts.forEach((p) => { if (p.capa && p.capa.arquivo) { const k = Math.floor(idx / (cols * linhas)); if (manifest.mosaicos[k]) manifest.mosaicos[k].posts.push({ numero: p.ordem, codigo: p.codigo }); idx++; } });
    arquivos.unshift(
      { nome: 'manifest.json', blob: new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }) },
      { nome: 'posts.json', blob: new Blob([JSON.stringify(posts, null, 2)], { type: 'application/json' }) },
      { nome: 'headlines.csv', blob: new Blob([AN.csvDe(regs)], { type: 'text/csv' }) },
      { nome: 'resumo.md', blob: new Blob([md], { type: 'text/markdown' }) },
      { nome: 'relatorio_qualidade.json', blob: new Blob([JSON.stringify(q, null, 2)], { type: 'application/json' }) },
    );
    const base = `headlines-${hlPref.perfil || 'banco'}-${new Date().toISOString().slice(0, 10)}`;
    rot.textContent = 'Salvando…';
    if (A.salvarEm) for (const a of arquivos) {
      const partes = a.nome.split('/'); const nomeF = partes.pop();
      A.salvarEm([base, ...partes].join('/'), nomeF, a.blob.type || 'application/octet-stream', await blobB64(a.blob));
    }
    const zip = await montarZip(arquivos.map((a) => ({ nome: 'exportacao/' + a.nome, blob: a.blob })));
    if (A.binInicio) await enviarBinario(base + '.zip', 'application/zip', zip, true);
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(zip); a.download = base + '.zip'; a.click(); }
    const i = q.indicadores;
    aviso(`${regs.length} posts · ${i.capas_disponiveis} capas · ${mos.length} mosaicos · ${i.headlines_revisao} para revisar`);
  } catch (e) {
    aviso('Não consegui montar: ' + ((e && e.message) || 'erro'));
  } finally { btn.disabled = false; rot.textContent = 'Exportar pacote'; }
});

// ---------- abas: início e biblioteca ----------
$('#tab-inicio').addEventListener('click', () => { A.toque(); ir('inicio'); });
// tela inicial: os últimos perfis, com o que já foi baixado de cada um
function pintarPerfisInicio() {
  const lista = Object.values(registro.perfis).filter((p) => p.lidoEm || p.downloads.length).sort((a, b) => Math.max(b.lidoEm || 0, (b.downloads[0] || {}).em || 0) - Math.max(a.lidoEm || 0, (a.downloads[0] || {}).em || 0)).slice(0, 4);
  $('#bloco-perfis-inicio').classList.toggle('oculto', !lista.length);
  $('#perfis-inicio').innerHTML = lista.map((p) => {
    const nPosts = Object.values(registro.posts).filter((x) => x.p === p.nome).length;
    const ult = p.downloads[0];
    return `<button type="button" class="perfil-hist" data-p="${esc(p.nome)}"><span class="av">${esc(p.nome[0].toUpperCase())}</span>
      <div><b>@${esc(p.nome)}</b><small>${p.nLidos ? `${p.nLidos} lidos · ` : ''}${nPosts ? `<span class="bx">⬇ ${nPosts} baixados</span>` : 'nada baixado ainda'}${ult ? ` · último ${dataCurta(ult.em)}` : p.lidoEm ? ` · lido ${dataCurta(p.lidoEm)}` : ''}</small></div>
      ${p.nLidos && nPosts >= p.nLidos ? '<span class="st-perfil ok">Completo ✓</span>' : p.nLidos ? `<span class="st-perfil">Faltam ${p.nLidos - nPosts} · continuar</span>` : ''}</button>`;
  }).join('');
  $$('#perfis-inicio .perfil-hist').forEach((b) => (b.onclick = () => { A.toque(); abrirArquivo(b.dataset.p, 'inicio'); }));
}
$('#ver-todos-perfis').addEventListener('click', () => { A.toque(); $('#btn-biblioteca').click(); setTimeout(() => { const a = $('#bloco-perfis'); a && a.scrollIntoView({ behavior: 'smooth' }); }, 300); });
// ================= BAIXADOS: tudo deste aparelho, de todos os perfis =================
// headline legível (o texto bruto do OCR continua guardado em capaTexto)
const hlDe = (m) => (m && (m.headline || AN.headlineLimpa(m.tipo === 'carrossel' ? ((m.paginas || [])[0] || {}).texto : m.capaTexto))) || '';
const BX = { termo: '', perfil: '', tipo: '', ordem: 'em', sel: new Set(), limite: 200, oque: 'tudo', lista: [] };
function linhasBaixados() {
  const tn = semAcento(BX.termo.trim());
  const lista = [];
  for (const m of Object.values(memoria)) {
    if (!m || !m.codigo || !m.em) continue;
    if (BX.perfil && m.perfil !== BX.perfil) continue;
    if (BX.tipo && (m.tipo === 'carrossel' ? 'carrossel' : 'video') !== BX.tipo) continue;
    let achado = null;
    if (tn.length >= 2) {
      const pags = (m.paginas || []).map((p) => p.texto || '').join('\n');
      achado = trechoCom(m.capaTexto || '', tn, 70) && { rot: 'Headline', t: trechoCom(m.capaTexto || '', tn, 70) }
        || trechoCom(m.transcricao || '', tn, 70) && { rot: 'Fala', t: trechoCom(m.transcricao || '', tn, 70) }
        || trechoCom(m.descricao || '', tn, 70) && { rot: 'Legenda', t: trechoCom(m.descricao || '', tn, 70) }
        || trechoCom(pags, tn, 70) && { rot: 'Páginas', t: trechoCom(pags, tn, 70) };
      if (!achado) continue;
    }
    lista.push({ m, achado });
  }
  const k = BX.ordem;
  lista.sort((a, b) => k === 'desemp' ? (((b.m.desemp || {}).x || 0) - ((a.m.desemp || {}).x || 0)) : k === 'data' ? ((b.m.data || 0) - (a.m.data || 0)) : (((registro.posts[b.m.codigo] || {}).em || b.m.em) - ((registro.posts[a.m.codigo] || {}).em || a.m.em)));
  return lista;
}
function abrirBaixados() {
  const perfis = [...new Set(Object.values(memoria).map((m) => m.perfil).filter(Boolean))].sort();
  $('#bx-perfil').innerHTML = '<option value="">Todos os perfis</option>' + perfis.map((p) => `<option value="${esc(p)}" ${p === BX.perfil ? 'selected' : ''}>@${esc(p)} (${Object.values(memoria).filter((m) => m.perfil === p).length})</option>`).join('');
  BX.limite = 200;
  pintarBaixados();
  ir('baixados');
}
function pintarBaixados() {
  const lista = linhasBaixados();
  BX.lista = lista;
  const total = Object.values(memoria).filter((m) => m && m.em).length;
  $('#bx-sub').textContent = `${total} posts de ${new Set(Object.values(memoria).map((m) => m.perfil)).size} perfis, neste ${EH_PC ? 'computador' : 'aparelho'}`;
  $$('#bx-tipo button').forEach((b) => b.classList.toggle('sel', b.dataset.t === BX.tipo));
  $('#bx-ordem').value = BX.ordem;
  $('#bx-conta').textContent = `${lista.length} post${lista.length === 1 ? '' : 's'}${BX.termo ? ` com "${BX.termo}"` : ''} · selecionar todos`;
  $('#bx-todos').checked = lista.length > 0 && lista.every((x) => BX.sel.has(x.m.codigo));
  const sinal = (ok, rot) => `<span class="${ok ? 'et-ok' : 'et-falta'}">${rot} ${ok ? '✓' : '–'}</span>`;
  $('#bx-lista').innerHTML = lista.slice(0, BX.limite).map((x, i) => {
    const m = x.m, imgs = m.imgs || [], carr = m.tipo === 'carrossel';
    const tit = hlDe(m) || (m.descricao || '').split('\n').find((l) => l.trim()) || (carr ? 'Carrossel' : 'Vídeo');
    const r = registro.posts[m.codigo];
    return `<div class="bx-item ${BX.sel.has(m.codigo) ? 'sel' : ''}" data-c="${esc(m.codigo)}">
      <button type="button" class="bx-check" aria-label="Selecionar"></button>
      <button type="button" class="bx-corpo"><b>${esc(String(tit).replace(/\s+/g, ' ').slice(0, 110))}</b>
        <small>@${esc(m.perfil || '?')} · ${carr ? 'carrossel' : 'vídeo'}${m.data ? ' · ' + new Date(m.data * 1000).toLocaleDateString('pt-BR') : ''}${m.desemp ? ' · ' + fmtX(m.desemp.x) : ''} · <span class="bx">⬇ ${dataCurta((r && r.em) || m.em)}</span></small>
        ${x.achado ? `<p class="busca-trecho"><span class="busca-fonte">${x.achado.rot}</span> ${esc(x.achado.t.antes)}<mark>${esc(x.achado.t.achado)}</mark>${esc(x.achado.t.depois)}</p>` : ''}
        <div class="et-post">${carr ? '' : sinal(!!m.transcricao, 'Fala')}${sinal(!!(m.capaTexto || (m.paginas || []).some((p) => p.texto) || imgs.some((n) => /^(capa|pag-)/.test(n))), carr ? 'Páginas' : 'Headline')}${sinal(!!m.descricao, 'Legenda')}${carr ? '' : sinal(imgs.some((n) => /^print-/.test(n)), 'Prints')}</div>
      </button>
      <div class="bx-det oculto"></div></div>`;
  }).join('') || `<p class="nota" style="padding:24px 4px">${total ? 'Nada com esses filtros.' : 'Nada baixado ainda neste aparelho. Colete um perfil e baixe os posts: eles aparecem aqui, todos juntos.'}</p>`;
  $('#bx-mais').classList.toggle('oculto', lista.length <= BX.limite);
  $$('#bx-lista .bx-item').forEach((el) => {
    const c = el.dataset.c;
    $('.bx-check', el).onclick = () => { BX.sel.has(c) ? BX.sel.delete(c) : BX.sel.add(c); el.classList.toggle('sel'); A.toque(); pintarPainelBx(); };
    $('.bx-corpo', el).onclick = () => { const d = $('.bx-det', el); if (!d.classList.contains('oculto')) { d.classList.add('oculto'); return; } d.innerHTML = detalheBaixado(memoria[c]); d.classList.remove('oculto'); ligarDetalhe(d, memoria[c]); };
  });
  pintarPainelBx();
}
function detalheBaixado(m) {
  const link = `https://www.instagram.com/${m.tipo === 'carrossel' ? 'p' : 'reel'}/${m.codigo}/`;
  const bloco = (rot, t) => (t ? `<div class="rotulo">${rot}</div><p class="pv-texto">${esc(t)}</p>` : '');
  return `${bloco('Headline', hlDe(m))}${bloco('Texto da capa (OCR bruto)', m.capaTexto)}${(m.paginas || []).map((p, k) => bloco('Página ' + (k + 1), p.texto)).join('')}${bloco('Legenda', m.descricao)}${bloco('Fala', m.transcricao)}
    <div class="busca-bts"><button type="button" class="mini-bt" data-ig>Abrir no Instagram ↗</button><button type="button" class="mini-bt" data-perfil>Abrir o perfil</button></div>`;
}
function ligarDetalhe(d, m) {
  $('[data-ig]', d).onclick = () => { const u = `https://www.instagram.com/${m.tipo === 'carrossel' ? 'p' : 'reel'}/${m.codigo}/`; A.abrirLink ? A.abrirLink(u) : window.open(u); };
  $('[data-perfil]', d).onclick = () => abrirArquivo(m.perfil, 'baixados');
}
const BX_OQUE = { headlines: { rot: 'só as headlines', o: { headline: true, legenda: false, transcricao: false, metricas: true } }, legendas: { rot: 'headlines e legendas', o: { headline: true, legenda: true, transcricao: false, metricas: true } }, falas: { rot: 'só as falas', o: { headline: false, legenda: false, transcricao: true, metricas: true } }, tudo: { rot: 'tudo (texto)', o: { headline: true, legenda: true, transcricao: true, metricas: true } } };
function pintarPainelBx() {
  const n = BX.sel.size || BX.lista.length;
  $('#bx-sel-txt').textContent = BX.sel.size ? `${BX.sel.size} selecionados` : `Todos os ${BX.lista.length} da lista`;
  $$('#bx-oque button').forEach((b) => b.classList.toggle('sel', b.dataset.q === BX.oque));
  const b = $('#bx-exportar');
  b.disabled = !n;
  b.innerHTML = `<span>Exportar ${BX_OQUE[BX.oque].rot} · ${n} posts</span>`;
}
async function exportarBaixados() {
  const cods = BX.sel.size ? [...BX.sel] : BX.lista.map((x) => x.m.codigo);
  if (!cods.length) return;
  const cfg = BX_OQUE[BX.oque];
  const b = $('#bx-exportar'); b.disabled = true; b.innerHTML = '<span>Montando…</span>';
  try {
    const porPerfil = new Map();
    for (const c of cods) { const m = memoria[c]; if (!m) continue; if (!porPerfil.has(m.perfil)) porPerfil.set(m.perfil, []); porPerfil.get(m.perfil).push({ ...m, paginas: m.paginas ? m.paginas.map((p) => ({ ...p })) : null }); }
    const partes = [], todos = [];
    for (const [perfil, its] of porPerfil) {
      if (cfg.o.transcricao) for (const v of its) { if (v.tipo !== 'carrossel') { const r = await IDB.pegar(v.codigo); if (r && r.trechos) v.trechos = r.trechos; } }
      its.forEach((v, k) => { v.num = todos.length + k + 1; });
      todos.push(...its);
      partes.push(AN.mdBrutos({ perfil: { nome: perfil }, itens: its, opcoes: cfg.o, geradoEm: Date.now() }));
    }
    const base = `baixados-${BX.oque}-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;
    const md = partes.join('\n\n');
    const arqs = [{ nome: `${base}.md`, blob: new Blob([md], { type: 'text/markdown' }) }, { nome: `${base}.csv`, blob: new Blob([AN.csvPosts(todos, cfg.o)], { type: 'text/csv' }) }];
    if (cfg.o.headline) arqs.unshift({ nome: `${base}-lista.txt`, blob: new Blob([AN.txtHeadlines(todos)], { type: 'text/plain' }) });
    if (todos.some((v) => v.tipo === 'carrossel')) arqs.push({ nome: `${base}-carrosseis.md`, blob: new Blob([AN.mdCarrosseis({ perfil: { nome: [...new Set(todos.filter((v) => v.tipo === 'carrossel').map((v) => v.perfil))].join(', @') }, itens: todos, geradoEm: Date.now() })], { type: 'text/markdown' }) });
    if (A.salvarEm) for (const a of arqs) A.salvarEm('arquivo', a.nome, a.blob.type, await blobB64(a.blob));
    const zip = await montarZip(arqs);
    if (A.binInicio) await enviarBinario(base + '.zip', 'application/zip', zip, true);
    else { const el = document.createElement('a'); el.href = URL.createObjectURL(zip); el.download = base + '.zip'; el.click(); }
    aviso(`Exportado: ${todos.length} posts (${cfg.rot}) em Downloads › Transcritor › arquivo`);
  } catch (e) { aviso('Não consegui exportar: ' + ((e && e.message) || 'erro')); }
  finally { pintarPainelBx(); }
}
// ---------- reler carrosséis com IA (Gemini olha a imagem de cada página) ----------
// Para quando o OCR veio com ruído de foto. Guarda em memoria[c].paginasIA e gera carrosseis-ia.md (arquivo separado: é leitura da IA).
async function imgParaIA(blob, max = 1100) {
  const bm = await createImageBitmap(blob);
  const k = Math.min(1, max / Math.max(bm.width, bm.height));
  const cv = document.createElement('canvas'); cv.width = Math.round(bm.width * k); cv.height = Math.round(bm.height * k);
  cv.getContext('2d').drawImage(bm, 0, 0, cv.width, cv.height);
  const b = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.82));
  return blobB64(b);
}
let relendo = false;
async function relerCarrosseisIA() {
  if (relendo) { relendo = false; aviso('Vou parar depois deste carrossel'); return; }
  if (!pref.gemini) { aviso('Coloque a chave do Gemini (grátis) em Ajustes para reler os carrosséis'); return; }
  const cods = (BX.sel.size ? [...BX.sel] : BX.lista.map((x) => x.m.codigo)).filter((c) => memoria[c] && memoria[c].tipo === 'carrossel');
  if (!cods.length) { aviso('Nenhum carrossel na lista. Filtre por Carrosséis ou marque alguns.'); return; }
  const falta = cods.filter((c) => !memoria[c].paginasIA);
  const b = $('#bx-reler');
  relendo = true;
  let feitos = 0, semImg = 0, erro = '';
  try {
    for (const c of falta) {
      if (!relendo) break;
      b.innerHTML = `<span>Relendo ${feitos + 1}/${falta.length}… (toque para parar)</span>`;
      const r = await IDB.pegar(c).catch(() => null);
      const pags = ((r && r.arquivos) || []).filter((a) => /^pag-/.test(a.nome) && a.blob).sort((x, y) => x.nome.localeCompare(y.nome)).slice(0, 20);
      if (!pags.length) { semImg++; continue; }
      const imgs = []; for (const a of pags) imgs.push(await imgParaIA(a.blob));
      const pedido = `As ${imgs.length} imagens são as páginas de UM carrossel do Instagram, na ordem (página 1 = primeira imagem).
Para CADA página, transcreva EXATAMENTE todo o texto escrito que aparece nela, na ordem de leitura, sem corrigir, traduzir, resumir nem completar. Ignore letras soltas que façam parte de uma foto ou desenho (placas, roupas, logos ao fundo), mas mantenha @ e créditos escritos na arte.
Separe cada trecho pelo tamanho visual da letra: "titulo" (a maior), "sub" (destaque menor), "texto" (corpo), "pequeno" (rodapé, crédito, fonte).
Descreva a imagem da página em até 20 palavras (o que aparece, tipo: foto, ilustração, print, só texto).
Na capa (página 1), diga também o tipo, a composição e a tipografia.
Responda só JSON: {"paginas":[{"n":1,"niveis":[{"n":"titulo","t":"..."}],"imagem":"..."}],"capa":{"tipo":"...","composicao":"...","tipografia":"..."}}`;
      let j;
      try { j = await geminiChat('Você transcreve textos de imagens com fidelidade total, palavra por palavra, e responde só JSON válido.', pedido, 8000, imgs); }
      catch (e) { erro = (e && e.message) || 'erro'; if (/limite|quota|429|RESOURCE/i.test(erro)) break; continue; }
      const ps = ((j && j.paginas) || []).map((p) => ({ niveis: (p.niveis || []).filter((e) => e && e.t).map((e) => ({ n: ['titulo', 'sub', 'texto', 'pequeno'].includes(e.n) ? e.n : 'texto', t: String(e.t) })), imagem: p.imagem ? String(p.imagem) : '' }));
      if (!ps.length) continue;
      memoria[c].paginasIA = ps; memoria[c].visualIA = j.capa || undefined; memoria[c].iaLidoEm = Date.now();
      feitos++;
      if (feitos % 5 === 0) salvarMemoria();
    }
  } finally {
    relendo = false; salvarMemoria();
    b.innerHTML = '<span>🔎 Reler carrosséis com IA</span>';
  }
  // arquivo com todos os que já foram relidos (os de antes e os de agora)
  const its = cods.map((c) => ({ ...memoria[c] })).filter((v) => v.paginasIA);
  if (its.length) {
    const perfis = [...new Set(its.map((v) => v.perfil))];
    const nome = `carrosseis-ia-${perfis.length === 1 ? perfis[0] : 'varios'}-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.md`;
    const md = AN.mdCarrosseisIA({ perfil: { nome: perfis.join(', @') }, itens: its, ia: 'Gemini', geradoEm: Date.now() });
    const blob = new Blob([md], { type: 'text/markdown' });
    if (A.salvarEm) A.salvarEm('arquivo', nome, blob.type, await blobB64(blob));
    else { const el = document.createElement('a'); el.href = URL.createObjectURL(blob); el.download = nome; el.click(); }
  }
  aviso(`${feitos} carrosséis relidos agora · ${its.length} no arquivo (Downloads › Transcritor › arquivo)` + (semImg ? ` · ${semImg} sem as imagens das páginas neste aparelho` : '') + (erro ? ` · parei: ${erro.slice(0, 80)}` : ''));
}
$('#bx-reler').addEventListener('click', () => { A.toque(); relerCarrosseisIA(); });
let bxTimer = null;
$('#in-bx').addEventListener('input', () => { clearTimeout(bxTimer); bxTimer = setTimeout(() => { BX.termo = $('#in-bx').value; BX.limite = 200; pintarBaixados(); }, 250); });
$('#bx-perfil').addEventListener('change', (e) => { BX.perfil = e.target.value; BX.limite = 200; pintarBaixados(); });
$('#bx-ordem').addEventListener('change', (e) => { BX.ordem = e.target.value; pintarBaixados(); });
$$('#bx-tipo button').forEach((b) => b.addEventListener('click', () => { BX.tipo = b.dataset.t; A.toque(); pintarBaixados(); }));
$('#bx-todos').addEventListener('change', (e) => { BX.lista.forEach((x) => (e.target.checked ? BX.sel.add(x.m.codigo) : BX.sel.delete(x.m.codigo))); pintarBaixados(); });
$('#bx-mais').addEventListener('click', () => { BX.limite += 300; pintarBaixados(); });
$$('#bx-oque button').forEach((b) => b.addEventListener('click', () => { BX.oque = b.dataset.q; A.toque(); pintarPainelBx(); }));
$('#bx-exportar').addEventListener('click', () => { A.toque(); exportarBaixados(); });
$('#btn-baixados').addEventListener('click', () => { A.toque(); abrirBaixados(); });
// levar o que foi baixado de um aparelho para o outro (só textos e histórico)
$('#bx-backup').addEventListener('click', () => { A.toque(); abrirFolha('f-backup'); });
$('#bk-exportar').addEventListener('click', async () => {
  fecharFolhas();
  const dados = JSON.stringify({ transcritor: 1, em: Date.now(), de: EH_PC ? 'pc' : 'celular', memoria, registro });
  const nome = `transcritor-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const blob = new Blob([dados], { type: 'application/json' });
  if (A.salvarEm) A.salvarEm('', nome, 'application/json', await blobB64(blob));
  if (A.binInicio) await enviarBinario(nome, 'application/json', blob, true);
  else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome; a.click(); }
  aviso(`Arquivo gerado: Downloads › Transcritor › ${nome}. Abra ele no outro aparelho em Baixados › ⇄.`);
});
$('#bk-importar').addEventListener('click', () => $('#bk-arquivo').click());
$('#bk-arquivo').addEventListener('change', async (e) => {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    if (!j || !j.transcritor || !j.memoria) throw new Error('não é um arquivo do Transcriptex');
    let novos = 0;
    for (const [k, v] of Object.entries(j.memoria)) if (!memoria[k] || (v.em || 0) > (memoria[k].em || 0)) { if (!memoria[k]) novos++; memoria[k] = v; }
    for (const [k, v] of Object.entries((j.registro || {}).posts || {})) if (!registro.posts[k] || (v.em || 0) > (registro.posts[k].em || 0)) registro.posts[k] = v;
    for (const [k, p] of Object.entries((j.registro || {}).perfis || {})) {
      const r = regPerfil(k);
      r.titulo = r.titulo || p.titulo; r.nLidos = Math.max(r.nLidos || 0, p.nLidos || 0); r.lidoEm = Math.max(r.lidoEm || 0, p.lidoEm || 0) || undefined;
      const ids = new Set(r.downloads.map((d) => d.id));
      (p.downloads || []).forEach((d) => { if (!ids.has(d.id)) r.downloads.push({ ...d, outroAparelho: j.de }); });
      r.downloads.sort((a, b) => b.em - a.em);
    }
    salvarMemoria(); salvarRegistro(); fecharFolhas(); abrirBaixados();
    aviso(`Somei ${novos} posts novos vindos do ${j.de === 'pc' ? 'computador' : 'celular'}`);
  } catch (err) { aviso('Não consegui abrir: ' + err.message); }
});
// abas do perfil
$('#abas-perfil-v [data-ir-arq]').addEventListener('click', () => { if (E.perfil) { A.toque(); abrirArquivo(E.perfil.nome, 'videos'); } });
$('#abas-perfil-v [data-ir-dl]').addEventListener('click', () => { if (E.perfil) { A.toque(); abrirHistPerfil(E.perfil.nome); } });
$('#abas-perfil-a [data-ir-posts]').addEventListener('click', () => { A.toque(); abrirPerfilPronto(ARQ.nome); });
$('#abas-perfil-a [data-ir-dl]').addEventListener('click', () => { A.toque(); abrirHistPerfil(ARQ.nome); });
// atalhos do que baixar
const PRESETS_SAIDA = { headlines: { headline: true, legenda: true, transcricao: false, prints: false, insights: false, metricas: true }, falas: { headline: false, legenda: true, transcricao: true, prints: false, insights: false, metricas: true }, tudo: { headline: true, legenda: true, transcricao: true, prints: true, insights: false, metricas: true }, imagens: { headline: false, legenda: true, transcricao: false, prints: false, insights: false, metricas: true } };
$$('#tec-presets [data-p]').forEach((b) => b.addEventListener('click', () => {
  Object.assign(pref.saida, PRESETS_SAIDA[b.dataset.p]); salvarPref(); A.toque();
  // "Carrosséis: só imagens" já marca só os carrosséis
  if (b.dataset.p === 'imagens') {
    const c = E.videos.filter(ehCarr);
    if (c.length) { E.sel = new Set(c.map((v) => v.codigo)); $$('#grade .vid').forEach((el) => el.classList.toggle('sel', E.sel.has(el.dataset.c))); aviso(`${c.length} carrosséis marcados · só as imagens, sem ler o texto`); }
    else aviso('Este perfil não tem carrosséis carregados');
  }
  pintarSel();
}));
$('#tab-ajustes').addEventListener('click', () => { A.toque(); abrirFolha('f-ajustes'); });
// resumo das opções da coleta (ficam recolhidas, com o padrão já escolhido)
function pintarResumoColeta() {
  const t = { ler: 'só mostrar', tudo: 'baixar tudo', top: 'baixar o Top 20' }[pref.aoTerminar] || 'só mostrar';
  $('#opcoes-resumo').innerHTML = `<span>${pref.qtd} posts · ao terminar: ${t}</span><i>alterar</i>`;
}
addEventListener('resize', () => { try { pintarAbas(telaAtual); } catch (e) {} });

// ================= busca em tudo o que já foi baixado =================
const BUSCA = { termo: '', filtro: 'tudo' };
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function trechoCom(texto, termoN, raio) {
  const n = semAcento(texto), i = n.indexOf(termoN);
  if (i < 0) return null;
  const a = Math.max(0, i - raio), b = Math.min(texto.length, i + termoN.length + raio);
  return { antes: (a > 0 ? '…' : '') + texto.slice(a, i), achado: texto.slice(i, i + termoN.length), depois: texto.slice(i + termoN.length, b) + (b < texto.length ? '…' : '') };
}
async function buscarNoArquivo(termo) {
  BUSCA.termo = termo.trim();
  $('#in-busca2').value = BUSCA.termo;
  $$('#busca-filtros button').forEach((b) => b.classList.toggle('sel', b.dataset.f === BUSCA.filtro));
  ir('busca');
  const tn = semAcento(BUSCA.termo);
  if (tn.length < 2) { $('#busca-res').innerHTML = ''; $('#busca-info').textContent = 'Digite pelo menos 2 letras.'; return; }
  const achados = [];
  for (const m of Object.values(memoria)) {
    const fontes = [];
    if (BUSCA.filtro === 'tudo' || BUSCA.filtro === 'fala') { const t = trechoCom(m.transcricao || '', tn, 90); if (t) fontes.push({ tipo: 'fala', rot: 'Fala', t }); }
    if (BUSCA.filtro === 'tudo' || BUSCA.filtro === 'legenda') { const t = trechoCom(m.descricao || '', tn, 90); if (t) fontes.push({ tipo: 'legenda', rot: 'Legenda', t }); }
    if (BUSCA.filtro === 'tudo' || BUSCA.filtro === 'capa') {
      const t = trechoCom(m.capaTexto || '', tn, 90); if (t) fontes.push({ tipo: 'capa', rot: 'Headline', t });
      (m.paginas || []).forEach((p, k) => { const t2 = trechoCom(p.texto || '', tn, 90); if (t2) fontes.push({ tipo: 'capa', rot: `Página ${k + 1}`, t: t2 }); });
    }
    if (fontes.length) achados.push({ m, fontes });
  }
  achados.sort((a, b) => ((b.m.desemp && b.m.desemp.x) || 0) - ((a.m.desemp && a.m.desemp.x) || 0) || (b.m.data || 0) - (a.m.data || 0));
  const perfis = new Set(achados.map((x) => x.m.perfil));
  $('#busca-info').textContent = achados.length ? `${achados.length} post${achados.length > 1 ? 's' : ''} em ${perfis.size} perfi${perfis.size > 1 ? 's' : 'l'} · os de melhor desempenho primeiro` : `Nada com "${BUSCA.termo}" no que você já baixou (${Object.keys(memoria).length} posts).`;
  const mostra = achados.slice(0, 150);
  $('#busca-res').innerHTML = mostra.map((x, i) => {
    const m = x.m;
    const link = `https://www.instagram.com/${m.tipo === 'carrossel' ? 'p' : 'reel'}/${m.codigo}/`;
    return `<div class="busca-item" data-i="${i}"><div class="busca-cab"><b>@${esc(m.perfil || '?')}</b><small>${m.data ? new Date(m.data * 1000).toLocaleDateString('pt-BR') : ''}${m.desemp ? ' · ' + fmtX(m.desemp.x) : ''}${m.tipo === 'carrossel' ? ' · carrossel' : ''}</small></div>
      ${x.fontes.map((f, k) => `<p class="busca-trecho"><span class="busca-fonte" data-tempo="${i}-${k}">${f.rot}</span> ${esc(f.t.antes)}<mark>${esc(f.t.achado)}</mark>${esc(f.t.depois)}</p>`).join('')}
      <div class="busca-bts"><button type="button" class="mini-bt" data-copiar="${i}">Copiar trecho</button><button type="button" class="mini-bt" data-abrir-ig="${esc(link)}">Abrir no Instagram ↗</button></div></div>`;
  }).join('');
  $$('#busca-res [data-abrir-ig]').forEach((b) => (b.onclick = () => { A.toque(); A.abrirLink ? A.abrirLink(b.dataset.abrirIg) : window.open(b.dataset.abrirIg); }));
  $$('#busca-res [data-copiar]').forEach((b) => (b.onclick = () => { const x = mostra[+b.dataset.copiar]; const f = x.fontes[0]; A.copiar(`${f.t.antes}${f.t.achado}${f.t.depois}\n— @${x.m.perfil} · https://www.instagram.com/reel/${x.m.codigo}/`); aviso('Trecho copiado'); }));
  // tempo exato da fala (vem dos trechos guardados com o vídeo)
  for (let i = 0; i < mostra.length; i++) {
    const x = mostra[i];
    const kf = x.fontes.findIndex((f) => f.tipo === 'fala');
    if (kf < 0) continue;
    const r = await IDB.pegar(x.m.codigo);
    const tr = r && r.trechos && r.trechos.find((t) => semAcento(t.texto).includes(tn));
    const el = $(`#busca-res [data-tempo="${i}-${kf}"]`);
    if (tr && el && tr.ini != null) el.textContent = `Fala ${fmtT(tr.ini)}`;
  }
}
if ($('#form-busca-arq')) $('#form-busca-arq').addEventListener('submit', (e) => { e.preventDefault(); const t = $('#in-busca-arq').value; if (t.trim()) { A.toque(); $('#in-busca-arq').blur(); buscarNoArquivo(t); } });
$('#form-busca2').addEventListener('submit', (e) => { e.preventDefault(); $('#in-busca2').blur(); buscarNoArquivo($('#in-busca2').value); });
$$('#busca-filtros button').forEach((b) => b.addEventListener('click', () => { BUSCA.filtro = b.dataset.f; A.toque(); buscarNoArquivo(BUSCA.termo); }));

// ================= arquivo do perfil: tudo o que foi lido, o que já baixou e o que falta =================
const ARQ = { nome: '', videos: [], filtro: 'todos', sel: new Set(), lotes: null };
function estadoPost(v) {
  const m = memoria[v.codigo];
  const imgs = (m && m.imgs) || [];
  const carr = v.tipo === 'carrossel';
  const fala = carr ? 'na' : !m ? 'falta' : m.pulouFala ? 'falta' : m.transcricao ? 'ok' : 'semfala';
  const capa = imgs.some((n) => /^(capa|pag-)/.test(n)) || (m && (m.capaTexto || (m.paginas || []).some((p) => p.texto))) ? 'ok' : 'falta';
  const prints = carr ? 'na' : imgs.some((n) => /^print-/.test(n)) ? 'ok' : 'falta';
  const o = pref.saida;
  const precisa = [o.transcricao && fala !== 'na' ? fala : 'ok', (o.headline || carr) ? capa : 'ok', o.prints && prints !== 'na' ? prints : 'ok'];
  const completo = precisa.every((x) => x === 'ok' || x === 'semfala');
  const nada = !m && !baixado(v.codigo);
  return { fala, capa, prints, completo, nada, reg: baixado(v.codigo) };
}
async function abrirArquivo(nome, voltarPara) {
  const g = await perfilGuardado(nome);
  const rp = registro.perfis[String(nome).toLowerCase()];
  if (!g && !rp) { aviso('Esse perfil ainda não foi lido neste aparelho'); return; }
  ARQ.nome = String(nome).toLowerCase(); ARQ.sel.clear(); ARQ.filtro = 'todos';
  ARQ.perfil = (g && g.perfil) || { nome: ARQ.nome, titulo: (rp && rp.titulo) || ARQ.nome };
  ARQ.videos = g ? g.videos.map((v) => ({ ...v })) : Object.entries(registro.posts).filter(([, x]) => x.p === ARQ.nome).map(([c]) => ({ codigo: c, ...(memoria[c] || {}) }));
  ARQ.tam = (g && g.tam) || [ARQ.videos.length];
  ARQ.lotes = AN.dividirLotes(ARQ.videos, ARQ.tam).map((l) => Object.assign(l, AN.agruparLote(l.itens)));
  E.voltarArquivo = voltarPara || telaAtual || 'biblioteca';
  fecharFolhas();
  pintarArquivo();
  ir('arquivo');
}
function pintarArquivo() {
  const p = ARQ.perfil, rp = registro.perfis[ARQ.nome];
  const est = new Map(ARQ.videos.map((v) => [v.codigo, estadoPost(v)]));
  const vs = ARQ.videos.slice().sort((a, b) => (b.data || 0) - (a.data || 0));
  const n = vs.length, nComp = vs.filter((v) => est.get(v.codigo).completo).length, nNada = vs.filter((v) => est.get(v.codigo).nada).length;
  const conta = (k) => { const alvo = vs.filter((v) => est.get(v.codigo)[k] !== 'na'); return { ok: alvo.filter((v) => ['ok', 'semfala'].includes(est.get(v.codigo)[k])).length, tot: alvo.length }; };
  const barra = (rot, c) => c.tot ? `<div class="etapa ${c.ok === c.tot ? 'ok' : ''}"><div class="et-linha"><span>${rot}</span><b>${c.ok}/${c.tot}</b></div><div class="barra"><i style="width:${Math.round((c.ok / c.tot) * 100)}%"></i></div></div>` : '';
  $('#arq-cab').innerHTML = `<b>@${esc(p.nome)}</b><small>${n} posts lidos${rp && rp.lidoEm ? ` · lido em ${dataHora(rp.lidoEm)}` : ''}</small>`;
  $('#arq-resumo').innerHTML = `<div class="arq-nums">
      <div><b>${nComp}</b><small>completos</small></div><div><b>${n - nComp - nNada}</b><small>pela metade</small></div><div><b>${nNada}</b><small>nunca baixados</small></div><div><b>${rp ? rp.downloads.length : 0}</b><small>downloads</small></div></div>
    <div class="etapas">${barra('Transcrições', conta('fala'))}${barra('Capas e headlines', conta('capa'))}${barra('Prints', conta('prints'))}</div>
    <p class="nota">"Completo" segue as opções marcadas no tecladinho: ${Object.keys(OPS_CURTAS).filter((k) => pref.saida[k]).map((k) => OPS_CURTAS[k]).join(', ') || 'nenhuma'}.</p>
    ${rp && rp.downloads.length ? `<button type="button" class="link" id="arq-dls">Ver os ${rp.downloads.length} downloads (datas e pastas) →</button>` : ''}`;
  $$('#arq-filtros button').forEach((b) => {
    const f = b.dataset.f;
    const q = f === 'todos' ? n : f === 'falta' ? n - nComp : f === 'completos' ? nComp : f === 'nunca' ? nNada : 0;
    b.textContent = `${{ todos: 'Todos', falta: 'Faltando', completos: 'Completos', nunca: 'Nunca baixados' }[f]} ${q}`;
    b.classList.toggle('sel', f === ARQ.filtro);
  });
  const lista = vs.filter((v) => { const e = est.get(v.codigo); return ARQ.filtro === 'todos' || (ARQ.filtro === 'falta' && !e.completo) || (ARQ.filtro === 'completos' && e.completo) || (ARQ.filtro === 'nunca' && e.nada); });
  const sinal = (e, rot) => (e === 'na' ? '' : `<span class="et-${e === 'ok' ? 'ok' : e === 'semfala' ? 'ok' : 'falta'}">${rot} ${e === 'ok' ? '✓' : e === 'semfala' ? '∅' : '✕'}</span>`);
  $('#arq-lista').innerHTML = lista.map((v) => {
    const e = est.get(v.codigo);
    const tit = hlDe(memoria[v.codigo]) || (v.descricao || '').split('\n').find((x) => x.trim()) || (v.tipo === 'carrossel' ? 'Carrossel' : 'Vídeo');
    const g = v.grupo && v.grupo !== 'normal' && AN.GRUPOS[v.grupo] ? AN.GRUPOS[v.grupo].rotulo.split(' ')[0] : '';
    return `<button type="button" class="arq-post ${e.completo ? 'completo' : ''} ${ARQ.sel.has(v.codigo) ? 'sel' : ''}" data-c="${esc(v.codigo)}">
      <span class="arq-thumb">${v.thumb ? `<img loading="lazy" src="${cdn(v.thumb)}" alt="" onerror="this.remove()">` : ''}</span>
      <div><b>${g ? g + ' ' : ''}${esc(String(tit).slice(0, 90))}</b>
      <small>${v.data ? new Date(v.data * 1000).toLocaleDateString('pt-BR') : ''}${v.duracao ? ' · ' + fmtDur(v.duracao) : ''}${v.desemp ? ' · ' + fmtX(v.desemp.x) : ''}${e.reg ? ` · <span class="bx">⬇ ${dataCurta(e.reg.em)}</span>` : ''}</small>
      <div class="et-post">${sinal(e.fala, 'Fala')}${sinal(e.capa, v.tipo === 'carrossel' ? 'Páginas' : 'Capa')}${sinal(e.prints, 'Prints')}</div></div>
      <i class="arq-check"></i></button>`;
  }).join('') || '<p class="nota" style="padding:20px 4px">Nada aqui com esse filtro.</p>';
  $$('#arq-lista .arq-post').forEach((b) => (b.onclick = () => { const c = b.dataset.c; ARQ.sel.has(c) ? ARQ.sel.delete(c) : ARQ.sel.add(c); b.classList.toggle('sel'); A.toque(); pintarBotaoArquivo(est); }));
  const dl = $('#arq-dls'); if (dl) dl.onclick = () => { A.toque(); abrirHistPerfil(ARQ.nome); };
  ARQ.faltando = vs.filter((v) => !est.get(v.codigo).completo);
  pintarBotaoArquivo(est);
}
function pintarBotaoArquivo() {
  const b = $('#btn-arq-continuar');
  const k = ARQ.sel.size;
  b.disabled = !(k || ARQ.faltando.length);
  b.innerHTML = `<span>${k ? `Baixar os ${k} marcados` : ARQ.faltando.length ? `Continuar: baixar o que falta (${ARQ.faltando.length})` : 'Tudo completo ✓'}</span>`;
  $('#btn-arq-limpar').classList.toggle('oculto', !k);
}
$$('#arq-filtros button').forEach((b) => b.addEventListener('click', () => { ARQ.filtro = b.dataset.f; A.toque(); pintarArquivo(); }));
$('#btn-arq-limpar').addEventListener('click', () => { ARQ.sel.clear(); A.toque(); pintarArquivo(); });
$('#btn-arq-continuar').addEventListener('click', () => {
  const cods = ARQ.sel.size ? ARQ.sel : new Set(ARQ.faltando.map((v) => v.codigo));
  const ordem = ARQ.lotes.flatMap((l) => AN.ORDEM_GRUPOS.flatMap((g) => l.grupos[g]));
  const itens = ordem.filter((v) => cods.has(v.codigo));
  if (!itens.length) return;
  A.toque();
  const d = { perfil: ARQ.perfil, ficha: null, itens, saida: { ...pref.saida }, lote: `continuação (${itens.length} posts)`, medianas: ARQ.lotes[0] ? ARQ.lotes[0].medianas : null, rotulo: `${itens.length} posts de @${ARQ.nome} (o que faltava)` };
  if (rodando().length >= MAX_SESSOES) { enfileirarSessao(d); return; }
  iniciarSessao(d, true);
});
function pintarPerfisBib() {
  const lista = Object.values(registro.perfis).filter((p) => p.lidoEm || p.downloads.length).sort((a, b) => Math.max(b.lidoEm || 0, (b.downloads[0] || {}).em || 0) - Math.max(a.lidoEm || 0, (a.downloads[0] || {}).em || 0));
  $('#bloco-perfis').classList.toggle('oculto', !lista.length);
  $('#perfis-tit').textContent = `Perfis · ${lista.length}`;
  $('#lista-perfis').innerHTML = lista.map((p) => {
    const nPosts = Object.values(registro.posts).filter((x) => x.p === p.nome).length;
    const ult = p.downloads[0];
    return `<button type="button" class="perfil-hist" data-p="${esc(p.nome)}"><span class="av">${esc(p.nome[0].toUpperCase())}</span>
      <div><b>@${esc(p.nome)}</b><small>${p.nLidos ? `${p.nLidos} lidos · ` : ''}${nPosts ? `<span class="bx">⬇ ${nPosts} baixados</span>` : 'nada baixado ainda'}</small>
      <small>${ult ? `último download ${dataHora(ult.em)}` : p.lidoEm ? `lido em ${dataHora(p.lidoEm)}` : ''}</small></div>
      <svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button>`;
  }).join('');
  $$('#lista-perfis .perfil-hist').forEach((b) => (b.onclick = () => { A.toque(); abrirArquivo(b.dataset.p, 'biblioteca'); }));
}
async function abrirHistPerfil(nome) {
  const p = registro.perfis[String(nome).toLowerCase()];
  if (!p) return;
  const nPosts = Object.values(registro.posts).filter((x) => x.p === p.nome).length;
  const temCache = !!(await perfilGuardado(p.nome));
  const hist = ler('historico', []);
  $('#hist-perfil').innerHTML = `<h2>@${esc(p.nome)}</h2>
    <div class="nums pv-nums"><span><b>${p.nLidos || 0}</b> posts lidos</span><span><b>${nPosts}</b> baixados</span><span><b>${p.downloads.length}</b> download${p.downloads.length === 1 ? '' : 's'}</span></div>
    <p class="nota">${p.primeiraVez ? `Primeira vez em ${dataHora(p.primeiraVez)}` : ''}${p.lidoEm ? ` · lido por último em ${dataHora(p.lidoEm)}` : ''}</p>
    <div class="pv-bts">${temCache ? '<button type="button" class="secundario" id="hp-abrir">Abrir posts</button>' : ''}<button type="button" class="primario" id="hp-ler"><span>Ler de novo</span></button></div>
    <div class="rotulo">Downloads</div>
    ${p.downloads.length ? p.downloads.map((d) => {
      const temSessao = hist.some((x) => x.id === d.sessao);
      const modo = { tudo: 'Tudo', textos: 'Textos primeiro (sem imagens)', brutos: 'Só textos brutos', csv: 'Só tabela', capas: 'Só capas', relatorio: 'Só relatório da IA', antigo: 'Transcrição' }[d.modo] || d.modo;
      return `<div class="dl"><div><b>${dataHora(d.em)} · ${d.n} post${d.n === 1 ? '' : 's'}</b>
        <small>${esc(modo)}${d.lote ? ` · lote ${esc(d.lote)}` : ''}${d.ops && d.ops.length && d.modo === 'tudo' ? ` · ${d.ops.map((k) => OPS_CURTAS[k] || k).join(', ')}` : ''}</small>
        ${d.pasta ? `<small class="dl-pasta">Downloads › Transcritor › ${esc(d.pasta)}</small>` : ''}
        ${d.arquivos && d.arquivos.length ? `<small>${esc(d.arquivos.join(' · '))}</small>` : ''}</div>
        ${temSessao ? `<button type="button" class="mini-bt" data-sessao-h="${d.sessao}">Ver</button>` : ''}</div>`;
    }).join('') : '<p class="nota">Nenhum download ainda.</p>'}`;
  const ab = $('#hp-abrir'); if (ab) ab.onclick = () => { fecharFolhas(); abrirPerfilPronto(p.nome); };
  $('#hp-ler').onclick = () => { fecharFolhas(); buscar(p.nome); };
  $$('#hist-perfil [data-sessao-h]').forEach((b) => (b.onclick = () => {
    const x = ler('historico', []).find((y) => String(y.id) === b.dataset.sessaoH);
    if (!x) return;
    fecharFolhas(); E.sessao = { ...x, doHistorico: true }; pintarResultado(); ir('resultado');
  }));
  abrirFolha('f-hist-perfil');
}
function pintarBiblioteca() {
  pintarAcomp(); pintarRecentes(); pintarPerfisBib();
  const nBanco = Object.keys(banco).length, perfisBanco = new Set(Object.values(banco).map((x) => x.perfil)).size;
  const nAcomp = Object.keys(acomp).length, nHist = ler('historico', []).length, nAcum = acumulado().length;
  $('#bib-resumo').innerHTML = `
    <div class="bib-nums">
      <button type="button" data-ir="headlines"><b>${nBanco}</b><small>headlines de ${perfisBanco} perfil${perfisBanco === 1 ? '' : 's'}</small></button>
      <button type="button" data-ir="acomp"><b>${nAcomp}</b><small>perfis acompanhados</small></button>
      <button type="button" data-ir="baixados"><b>${Object.keys(memoria).length}</b><small>posts baixados de ${Object.keys(registro.perfis).length} perfis</small></button>
    </div>
    <button type="button" class="link" id="bib-ir-baixados">Ver tudo o que já foi baixado, de todos os perfis →</button>`;
  $('#bib-ir-baixados').onclick = () => { A.toque(); abrirBaixados(); };
  $$('#bib-resumo [data-ir]').forEach((b) => (b.onclick = () => {
    A.toque();
    if (b.dataset.ir === 'headlines') return $('#btn-headlines').click();
    if (b.dataset.ir === 'baixados') return abrirBaixados();
    const alvo = $(b.dataset.ir === 'acomp' ? '#bloco-acomp' : b.dataset.ir === 'perfis' ? '#bloco-perfis' : '#bloco-recentes');
    if (alvo && !alvo.classList.contains('oculto')) alvo.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  $('#bib-vazio').classList.toggle('oculto', !!(nBanco || nAcomp || nHist || nAcum || Object.keys(registro.perfis).length));
}
$('#btn-biblioteca').addEventListener('click', () => { A.toque(); pintarBiblioteca(); ir('biblioteca'); });

// ---------- modo investigação: lê o feed inteiro e ranqueia ----------
let investigando = false, pararInvestigacao = false;
$('#btn-investigar').addEventListener('click', async () => {
  const b = $('#btn-investigar');
  if (!E.perfil) return;
  if (investigando) { pararInvestigacao = true; b.innerHTML = '<span>Parando…</span>'; return; }
  investigando = true; pararInvestigacao = false; A.toque();
  A.manterTelaLigada(true);
  const antes = E.videos.length;
  b.classList.add('ativo');
  b.innerHTML = '<span>🔎 Investigando… toque para parar</span>';
  try {
    const r = await capturarPerfil(E.perfil.nome, 600, true, {
      tempo: 10 * 60000, paciencia: 14,
      parar: () => pararInvestigacao,
      aoProgresso: (n) => { b.innerHTML = `<span>🔎 ${n} posts lidos · toque para parar</span>`; },
    });
    const conhecidos = new Map(E.videos.map((v) => [v.codigo, v]));
    E.videos = r.videos.map((v) => Object.assign(conhecidos.get(v.codigo) || {}, v));
    marcarNovos(true);
    filtro = 'tudo';
    pintarVideos(false, r.fim);
    if (E.ficha && E.ficha.foraDaCurva) filtro = 'curva';
    else if (E.videos.filter((v) => v.desemp).length >= 12) filtro = 'top';
    pintarVideos(false, r.fim);
    $('.rolagem', $('#v-videos')).scrollTop = 0;
    aviso(`${E.videos.length} posts lidos (+${E.videos.length - antes}) · ${E.ficha ? E.ficha.foraDaCurva : 0} fora da curva`);
  } catch (e) {
    if (e instanceof ErroLimite) aviso('O Instagram pediu uma pausa. O que já foi lido continua aqui.');
    else if (e instanceof ErroLogin) { depoisDoLogin = null; abrirFolha('f-login'); }
    else aviso('A investigação parou: ' + ((e && e.message) || 'erro'));
  } finally {
    investigando = false; A.manterTelaLigada(false);
    b.classList.remove('ativo');
    b.innerHTML = '<span>🔎 Investigar o feed inteiro</span>';
  }
});

// ---------- acompanhamento semanal de perfis ----------
let acomp = ler('acomp', {});
const DIA = 86400000;
const diasDesde = (ts) => Math.floor((Date.now() - ts) / DIA);
const txtDias = (d) => (d <= 0 ? 'hoje' : d === 1 ? 'ontem' : `há ${d} dias`);
function marcarNovos(semAviso) {
  const p = E.perfil;
  E.novidade = '';
  if (!p) return;
  const a = acomp[p.nome.toLowerCase()];
  if (!a) { E.videos.forEach((v) => { v.novo = false; }); return; }
  calcularDesempenho(E.videos);
  if (!a.codigos || !a.codigos.length) {
    // primeira visita depois de marcar para acompanhar: vira a base de comparação
    E.videos.forEach((v) => { v.novo = false; });
    if (!semAviso) E.novidade = '<b>Acompanhando este perfil.</b> A partir de agora eu marco aqui o que for novo a cada visita.';
    atualizarAcomp();
    return;
  }
  const conhecidos = new Set(a.codigos || []);
  const maisAntigoConhecido = Math.min(...E.videos.filter((v) => conhecidos.has(v.codigo) && v.data).map((v) => v.data), Infinity);
  const novos = E.videos.filter((v) => !conhecidos.has(v.codigo) && (!v.data || maisAntigoConhecido === Infinity || v.data > maisAntigoConhecido));
  E.videos.forEach((v) => { v.novo = novos.includes(v); });
  if (!semAviso) {
    const fogo = novos.filter((v) => v.desemp && v.desemp.x >= 2).length;
    E.novidade = novos.length
      ? `<b>Desde a última visita (${txtDias(diasDesde(a.visto))}):</b> ${novos.length} post${novos.length > 1 ? 's' : ''} novo${novos.length > 1 ? 's' : ''}${fogo ? ` · ${fogo} 🔥 fora da curva` : ''}. Use o filtro "Novos".`
      : `<b>Nada novo</b> desde a última visita (${txtDias(diasDesde(a.visto))}).`;
  }
  atualizarAcomp();
}
function atualizarAcomp() {
  const p = E.perfil;
  if (!p) return;
  const k = p.nome.toLowerCase(), a = acomp[k];
  if (!a) return;
  const cod = new Set(a.codigos || []);
  E.videos.forEach((v) => cod.add(v.codigo));
  a.codigos = [...cod].slice(-800);
  a.visto = Date.now();
  a.titulo = p.titulo || p.nome; a.foto = p.foto || '';
  const f = fichaPerfil(p, E.videos);
  a.ficha = { seguidores: f.seguidores, medianaViews: f.medianaViews, em: Date.now() };
  gravar('acomp', acomp); pintarAcomp();
}
function alternarAcomp() {
  const p = E.perfil; if (!p) return;
  const k = p.nome.toLowerCase();
  if (acomp[k]) { delete acomp[k]; aviso(`Parou de acompanhar @${p.nome}`); }
  else { acomp[k] = { desde: Date.now(), visto: Date.now(), codigos: E.videos.map((v) => v.codigo) }; aviso(`Acompanhando @${p.nome}. Volte em 7 dias para ver as novidades.`); }
  gravar('acomp', acomp); A.toque(); pintarFicha(); pintarAcomp();
}
function pintarAcomp() {
  const ks = Object.keys(acomp).sort((x, y) => acomp[x].visto - acomp[y].visto);
  $('#bloco-acomp').classList.toggle('oculto', !ks.length);
  $('#lista-acomp').innerHTML = ks.map((k) => {
    const a = acomp[k], d = diasDesde(a.visto);
    return `<button type="button" class="recente ${d >= 7 ? 'vencido' : ''}" data-ac="${esc(k)}"><span class="av">${esc(k[0].toUpperCase())}</span>
      <div><b>@${esc(k)}</b><small>${d >= 7 ? '⏰ hora de atualizar · ' : ''}visto ${txtDias(d)}${a.ficha && a.ficha.seguidores ? ' · ' + fmtNum(a.ficha.seguidores) + ' seguidores' : ''}</small></div>
      <svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button>`;
  }).join('');
  $$('#lista-acomp [data-ac]').forEach((b) => b.addEventListener('click', () => { $('#in-perfil').value = b.dataset.ac; buscar(b.dataset.ac); }));
  const vencidos = ks.filter((k) => diasDesde(acomp[k].visto) >= 7).length;
  $('#acomp-tit').textContent = vencidos ? `Acompanhando · ${vencidos} para atualizar` : 'Acompanhando';
}

// ---------- sessão de transcrição ----------
$('#btn-transcrever').addEventListener('click', () => iniciarDownload());
function iniciarDownload() {
  // ordem do arquivo: a do ranking de cada lote (melhores primeiro), lote por lote
  const ordem = (E.lotes || []).flatMap((l) => AN.ORDEM_GRUPOS.flatMap((g) => l.grupos[g]));
  const base = ordem.length ? ordem : E.videos;
  const itens = base.filter((v) => E.sel.has(v.codigo)).map((v) => ({ ...v, paginas: v.paginas ? v.paginas.map((p) => ({ ...p })) : null, estado: 'fila', transcricao: '' }));
  if (!itens.length) return;
  const l = loteAtual();
  const d = { perfil: E.perfil, ficha: E.ficha || null, itens, saida: { ...pref.saida }, lote: l ? `${l.n} (posts ${l.ini}–${l.fim})` : '', medianas: l ? l.medianas : null, rotulo: `${itens.length} posts de @${E.perfil.nome}` };
  if (rodando().length >= MAX_SESSOES || FILA_PROC.some((x) => x.estado === 'fila')) { enfileirarSessao(d); return; }
  iniciarSessao(d, true);
}

const rotuloSessao = (s) => (s.perfil.arquivo ? 'arquivos do celular' : '@' + s.perfil.nome);
function tituloDe(v, i) {
  if (nomeArq(v)) return nomeArq(v);
  const l = (v.descricao || '').split('\n').map((s) => s.trim()).find(Boolean)
    || (v.capaTexto || '').replace(/\s+/g, ' ').trim()
    || (v.paginas && v.paginas[0] && (v.paginas[0].texto || '').replace(/\s+/g, ' ').trim()) || '';
  return l ? (l.length > 90 ? l.slice(0, 90) + '…' : l) : `${v.tipo === 'carrossel' ? 'Carrossel' : 'Vídeo'} ${i + 1}`;
}
const ESTADOS = {
  fila: ['', 'Na fila'], baixando: ['ativo', 'Baixando áudio'], ouvindo: ['ativo', 'Transcrevendo'],
  prints: ['ativo', 'Salvando capa e prints'], lendo: ['ativo', 'Baixando as páginas'],
  pronto: ['ok', 'Pronto'], erro: ['erro', 'Falhou'], cancelado: ['', 'Cancelado'],
};
const linkPost = (v) => `https://www.instagram.com/${ehCarr(v) ? 'p' : 'reel'}/${v.codigo}/`;
const precisaMidia = (v) => !v.arquivo && !(v.imgs && v.imgs.length);
const IC_COPIA = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>';

function pintarResultado() {
  const s = E.sessao;
  const arq = !!s.perfil.arquivo;
  const nc = s.itens.filter(ehCarr).length, nv = s.itens.length - nc;
  const contagem = arq ? `${s.itens.length} ${s.itens.length > 1 ? 'arquivos' : 'arquivo'}`
    : [nv ? `${nv} vídeo${nv > 1 ? 's' : ''}` : '', nc ? `${nc} carrosse${nc > 1 ? 'is' : 'l'}` : ''].filter(Boolean).join(' · ');
  $('#res-cab').innerHTML = `${avatar(s.perfil)}<div><b>${esc(s.perfil.titulo || s.perfil.nome)}</b><small>${arq ? '' : '@' + esc(s.perfil.nome) + ' · '}${contagem}</small></div>`;
  const icArq = '<span class="sem-img arq"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9.5v5l4-2.5z"/></svg></span>';
  $('#lista-res').innerHTML = s.itens.map((v, i) => {
    const c = ehCarr(v);
    const sub = c
      ? [fmtData(v.data), v.nPaginas || (v.paginas && v.paginas.length) ? `${v.nPaginas || v.paginas.length} páginas` : 'Carrossel'].filter(Boolean).join(' · ')
      : [fmtData(v.data), fmtDur(v.duracao), v.views ? fmtNum(v.views) + ' views' : ''].filter(Boolean).join(' · ');
    return `
    <article class="res" id="r-${i}" style="animation-delay:${Math.min(i, 12) * 35}ms">
      <button type="button" class="res-cab">
        ${v.arquivo ? icArq : v.thumb && !s.doHistorico ? `<img src="${cdn(v.thumb)}" alt="">` : '<span class="sem-img"></span>'}
        <div><b>${esc(tituloDe(v, i))}</b>
          <small>${sub}</small>
          <span class="pilula" data-p></span></div>
        <svg class="seta" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>
      </button>
      <div class="res-corpo">
        ${v.arquivo ? '' : `<div class="metricas">${[metricasTxt(v) ? `<span>${esc(metricasTxt(v))}</span>` : '', v.desemp ? `<span class="${v.desemp.x >= 2 ? 'alta' : ''}">${esc(desempTxt(v.desemp))}</span>` : '', v.audio ? `<span>♪ ${esc(v.audio)}</span>` : ''].filter(Boolean).join('')}</div>`}
        <div class="miniaturas oculto" data-imgs></div>
        ${v.arquivo ? '' : '<div class="bloco oculto" data-gancho><div class="bloco-cab"><span>Gancho</span><button type="button" data-copiar="g">Copiar</button></div><p data-gt></p></div>'}
        <div class="bloco"><div class="bloco-cab"><span>${c ? 'Texto das páginas' : 'Transcrição do áudio'}</span><button type="button" data-copiar="t">Copiar</button></div><p data-t></p></div>
        ${v.arquivo ? '' : `<div class="bloco"><div class="bloco-cab"><span>Legenda do post</span><button type="button" data-copiar="d">Copiar</button></div><p class="${v.descricao ? '' : 'vazio'}">${esc(v.descricao || 'Sem legenda')}</p></div>`}
        ${c || v.arquivo ? '' : '<div class="bloco oculto" data-capa><div class="bloco-cab"><span>Texto da capa</span><button type="button" data-copiar="c">Copiar</button></div><p data-ct></p></div>'}
        ${v.arquivo
    ? (A.salvarAudio && v.arquivo.uri ? '<button type="button" class="abrir-ig" data-audio><svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5M5 20h14"/></svg>Salvar só o áudio (.m4a)</button>' : '')
    : '<button type="button" class="abrir-ig" data-abrir><svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>Abrir no Instagram</button>'}
      </div>
    </article>`;
  }).join('');
  s.itens.forEach((v, i) => {
    const el = $('#r-' + i);
    $('.res-cab', el).onclick = () => { el.classList.toggle('aberto'); A.toque(); };
    $('[data-copiar="t"]', el).onclick = () => {
      const t = ehCarr(v) ? textoPaginas(v) : v.transcricao;
      if (t) { A.copiar(t); aviso(ehCarr(v) ? 'Texto das páginas copiado' : 'Transcrição copiada'); }
    };
    const bd = $('[data-copiar="d"]', el); if (bd) bd.onclick = () => { A.copiar(v.descricao || ''); aviso('Legenda copiada'); };
    const bg = $('[data-copiar="g"]', el); if (bg) bg.onclick = () => { A.copiar($('[data-gt]', el).textContent); aviso('Gancho copiado'); };
    const bc = $('[data-copiar="c"]', el); if (bc) bc.onclick = () => { if (v.capaTexto) { A.copiar(v.capaTexto); aviso('Texto da capa copiado'); } };
    const ba = $('[data-abrir]', el); if (ba) ba.onclick = () => A.abrirLink(linkPost(v));
    const bs = $('[data-audio]', el); if (bs) bs.onclick = () => { aviso('Extraindo o áudio…'); A.salvarAudio(v.arquivo.uri, v.arquivo.nome); };
    pintarItem(i);
  });
  pintarPainel();
}
function tentarDeNovo() {
  const s = E.sessao;
  if (!s || (SESSOES.includes(s) && !s.fim)) return;
  s.itens.forEach((v, i) => {
    if (v.et) ['texto', 'capa', 'prints'].forEach((k) => { if (v.et[k] === 'erro') v.et[k] = 'fila'; });
    if (v.estado === 'erro' || v.estado === 'cancelado') { v.estado = 'fila'; v.erro = ''; }
    pintarItem(i);
  });
  s.fim = null; s.autoBaixar = true; s.textosEntregues = false; rodar(s);
}
// miniaturas da capa, prints e páginas (vêm do armazenamento do app)
const urlsMini = new Map();
async function encherMiniaturas(i) {
  const s = E.sessao, v = s.itens[i], el = $('#r-' + i);
  if (!el || !v || el.dataset.mini === String(v.imgs ? v.imgs.length : 0)) return;
  el.dataset.mini = String(v.imgs ? v.imgs.length : 0);
  const caixa = $('[data-imgs]', el);
  const reg = await IDB.pegar(v.codigo);
  if (E.sessao !== s || !reg || !reg.arquivos || !reg.arquivos.length) { caixa.classList.add('oculto'); return; }
  (urlsMini.get(i) || []).forEach((u) => URL.revokeObjectURL(u));
  const urls = reg.arquivos.map((a) => URL.createObjectURL(a.blob));
  urlsMini.set(i, urls);
  caixa.innerHTML = reg.arquivos.map((a, k) => `<figure><img src="${urls[k]}" alt=""><figcaption>${esc(a.nome.replace(/\.\w+$/, '').replace('pag-', 'pág. ').replace('print-', 'print '))}</figcaption></figure>`).join('');
  caixa.classList.remove('oculto');
}
function pintarItem(i) {
  const v = E.sessao && E.sessao.itens[i], el = $('#r-' + i);
  if (!el || !v) return;
  const c = ehCarr(v);
  const [cls, txt] = ESTADOS[v.estado] || ESTADOS.fila;
  const p = $('[data-p]', el);
  p.className = 'pilula ' + cls;
  p.textContent = v.estado === 'erro' ? 'Falhou · toque para tentar de novo'
    : v.estado === 'baixando' && v.arquivo ? 'Lendo o arquivo'
      : v.estado === 'baixando' && v.reuso ? 'Baixando o vídeo para os prints'
        : (v.estado === 'pronto' && v.reuso ? (c ? 'Já lido antes' : 'Já transcrito antes') : txt);
  p.onclick = v.estado === 'erro' ? (ev) => { ev.stopPropagation(); tentarDeNovo(); } : null;
  const t = $('[data-t]', el);
  const texto = c ? (v.paginas && v.paginas.some((x) => x.texto) ? textoPaginas(v) : '') : v.transcricao;
  t.textContent = texto || (v.estado === 'pronto'
    ? (c ? (pref.lerTexto ? 'Não achei texto nas páginas' : 'Leitura de texto desligada em Ajustes') : 'Sem fala no vídeo (provavelmente só música)')
    : 'Aguardando…');
  t.className = texto ? '' : 'vazio';
  const bgc = $('[data-gancho]', el);
  if (bgc) {
    const head = headlineDe(v), fala = v.estado === 'pronto' ? falaInicial(v) : '';
    const linhas = [head ? `Headline: ${head}` : '', fala ? `Fala inicial: ${fala}` : ''].filter(Boolean);
    bgc.classList.toggle('oculto', !linhas.length);
    $('[data-gt]', el).textContent = linhas.join('\n');
  }
  if (!c && v.trechos && v.trechos.length && v.trechos[0].ini != null) t.textContent = transcricaoComTempo(v);
  const bc = $('[data-capa]', el);
  if (bc) { bc.classList.toggle('oculto', !v.capaTexto); $('[data-ct]', el).textContent = v.capaTexto || ''; }
  if (v.et) {
    const sinal = (k, r) => { const e = v.et[k]; return !e || e === 'pulado' ? '' : `<span class="et-${e}">${r} ${e === 'ok' ? '✓' : e === 'erro' ? '✕' : e === 'rodando' ? '…' : '·'}</span>`; };
    let bx = $('[data-et]', el);
    if (!bx) { bx = document.createElement('div'); bx.className = 'et-post'; bx.dataset.et = ''; p.after(bx); }
    bx.innerHTML = [sinal('texto', 'Fala'), sinal('capa', ehCarr(v) ? 'Páginas' : 'Capa'), sinal('prints', 'Prints')].join('');
  }
  if ((v.estado === 'pronto' || (v.et && v.et.capa === 'ok')) && v.imgs && v.imgs.length) encherMiniaturas(i);
}
function pintarPainel() {
  const s = E.sessao, tot = s.itens.length;
  const feitos = s.itens.filter((v) => ['pronto', 'erro', 'cancelado'].includes(v.estado)).length;
  const prontos = s.itens.filter((v) => v.estado === 'pronto').length;
  const soVideos = !s.itens.some(ehCarr);
  $('#pp-barra').style.width = (tot ? (feitos / tot) * 100 : 0) + '%';
  const terminado = feitos === tot;
  $('#painel').classList.toggle('feito', terminado && prontos > 0);
  if (terminado) {
    const nome = soVideos ? (tot === 1 ? 'transcrição pronta' : 'transcrições prontas') : (tot === 1 ? 'post pronto' : 'posts prontos');
    $('#pp-titulo').textContent = prontos === tot ? `${tot} ${nome} ✓` : `${prontos} de ${tot} prontos`;
    $('#pp-eta').textContent = s.fim ? `em ${Math.max(1, Math.round((s.fim - s.inicio) / 60000))} min` : '';
    if (!s.doHistorico) $('#pp-sub').textContent = s.perfil.arquivo ? 'Toque no arquivo para ver o texto ou salvar só o áudio.' : 'Toque num post para ver o texto e as imagens.';
    else $('#pp-sub').textContent = `Salvo em ${new Date(s.id).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`;
  } else {
    $('#pp-titulo').textContent = `${soVideos ? 'Baixando' : 'Processando'} · ${feitos} de ${tot} prontos`;
    const tempos = s.itens.filter((v) => v.ms).map((v) => v.ms);
    if (tempos.length) {
      const med = tempos.reduce((a, b) => a + b, 0) / tempos.length;
      const rest = Math.round((med * (tot - feitos)) / 1000);
      $('#pp-eta').textContent = rest > 90 ? `~${Math.round(rest / 60)} min` : `~${rest} s`;
    } else $('#pp-eta').textContent = '';
  }
  pintarEtapas(s);
  const temPronto = prontos > 0 || s.itens.some((v) => v.et && v.et.texto === 'ok');
  $('#acoes-sessao').classList.toggle('oculto', !temPronto || !!s.perfil.arquivo);
  $('#btn-pacote').disabled = !temPronto;
  $('#btn-motor').disabled = !temPronto;
  $('#btn-enviar').disabled = !acumulado().length;
  $('#btn-copiar-tudo').disabled = !acumulado().length;
  $('#btn-enviar span').textContent = `Enviar .md (${acumulado().length})`;
}

// ================= motor em etapas paralelas =================
// Cada post tem até 3 etapas independentes: texto (baixar + transcrever), capa (imagem + texto da capa;
// nos carrosséis, as páginas) e prints (cenas do vídeo). As etapas andam ao mesmo tempo, com limites
// globais divididos entre todos os perfis que estão rodando.
const NUCLEOS = navigator.hardwareConcurrency || 4;
// PC forte faz mais coisas ao mesmo tempo; celular fica leve para não esquentar
const LIM = (() => { const mk = (n) => ({ n, ativos: 0, fila: [] }); return { video: mk(EH_PC ? (NUCLEOS >= 8 ? 4 : 3) : 2), transc: mk(1), local: mk(1), rede: mk(EH_PC ? 6 : 4), prints: mk(EH_PC ? (NUCLEOS >= 12 ? 4 : NUCLEOS >= 8 ? 3 : 2) : 1) }; })();
async function comLimite(l, fn) {
  while (l.ativos >= l.n) await new Promise((ok) => l.fila.push(ok));
  l.ativos++;
  try { return await fn(); } finally { l.ativos--; const p = l.fila.shift(); if (p) p(); }
}
const blobCache = new Map();
function guardarBlob(codigo, blob) {
  if (!blob) return;
  blobCache.set(codigo, blob);
  while (blobCache.size > 6) blobCache.delete(blobCache.keys().next().value);
}
// junta as imagens novas com as que já estavam guardadas do post (as etapas salvam separadas)
async function juntarMidia(codigo, novos, trechos) {
  const velho = (await IDB.pegar(codigo).catch(() => null)) || {};
  const mapa = new Map(((velho.arquivos) || []).map((a) => [a.nome, a]));
  (novos || []).forEach((a) => mapa.set(a.nome, a));
  await guardarMidia(codigo, [...mapa.values()], trechos || velho.trechos || null);
  return [...mapa.keys()];
}
const SESSOES = [];
const MAX_SESSOES = EH_PC ? 3 : 2;
const rodando = () => SESSOES.filter((x) => !x.fim);
function atualizarRodando() { E.rodando = rodando().length > 0; if (!E.rodando) E.cancelar = false; }
const ETAPAS = [['texto', 'Transcrições'], ['capa', 'Capas e headlines'], ['prints', 'Prints']];
function contaEtapa(s, k) {
  let tot = 0, ok = 0, erro = 0, rod = 0;
  s.itens.forEach((v) => { const e = v.et && v.et[k]; if (!e || e === 'pulado') return; tot++; if (e === 'ok') ok++; else if (e === 'erro') erro++; else if (e === 'rodando') rod++; });
  return { tot, ok, erro, rod, feitos: ok + erro };
}
function estadoDoItem(v) {
  const et = v.et || {};
  const vals = ['texto', 'capa', 'prints'].map((k) => et[k]);
  if (vals.some((x) => x === 'fila' || x === 'rodando')) {
    if (et.texto === 'rodando') return v.ouvindo ? 'ouvindo' : 'baixando';
    if (et.prints === 'rodando') return 'prints';
    if (et.capa === 'rodando') return ehCarr(v) ? 'lendo' : 'prints';
    return et.texto === 'ok' ? 'prints' : 'fila';
  }
  return et.texto === 'erro' || (ehCarr(v) && et.capa === 'erro') ? 'erro' : 'pronto';
}
async function etapaTexto(s, v) {
  let audio;
  if (v.arquivo) audio = await audioDoArquivo(v);
  else {
    const blob = await comLimite(LIM.video, () => blobDoVideo(v));
    if (v.et.prints === 'fila') guardarBlob(v.codigo, blob);
    audio = await decodificar(await blob.arrayBuffer(), 'Vídeo sem áudio');
  }
  v.ouvindo = true; s.pinta(v);
  LIM.transc.n = turboLigado() && groqLivre() ? 3 : gemTranscLigado() ? 2 : 1;
  const tr = await comLimite(LIM.transc, () => transcreverMelhor(audio));
  v.ouvindo = false;
  v.transcricao = tr.texto;
  v.trechos = (tr.trechos || []).length > 1 || (tr.trechos || []).some((x) => x.ini != null) ? tr.trechos : null;
  v.pulouFala = false;
  if (v.trechos && !v.arquivo) await juntarMidia(v.codigo, [], v.trechos);
}
async function etapaCapa(s, v) {
  // "Só imagens": baixa as páginas e não lê o texto delas (mais rápido e leve)
  if (ehCarr(v)) { await comLimite(LIM.rede, () => processarCarrossel(v, null, !s.saida || s.saida.headline !== false)); return; }
  let capa = null;
  await comLimite(LIM.rede, async () => {
    try { capa = await baixarImagem(v.capa || v.thumb); }
    catch (e) { await atualizarUrls(v); capa = await baixarImagem(v.capa || v.thumb); }
  });
  const nome = 'capa.' + extDe(capa);
  if (!v.capaTexto) v.capaTexto = await lerTexto(capa);
  v.imgs = await juntarMidia(v.codigo, [{ nome, blob: capa }]);
}
async function etapaPrints(s, v) {
  let blob = blobCache.get(v.codigo);
  if (!blob) blob = await comLimite(LIM.video, () => blobDoVideo(v));
  blobCache.delete(v.codigo);
  const q = await comLimite(LIM.prints, () => quadrosDoVideo(blob, s.nPrints, v.duracao));
  v.prints = q.prints.map((p, k) => ({ nome: `print-${k + 1}.jpg`, t: p.t }));
  if (q.cortes && q.d) { v.cortes = q.cortes; v.cortesMin = Math.round((q.cortes.length / (q.d / 60)) * 10) / 10; }
  if (!v.capaTexto && q.prints[0] && v.et.capa !== 'ok') v.capaTexto = await lerTexto(q.prints[0].blob);
  v.imgs = await juntarMidia(v.codigo, q.prints.map((p, k) => ({ nome: `print-${k + 1}.jpg`, blob: p.blob })));
}
async function rodar(s) {
  s = s || E.sessao;
  if (!s || SESSOES.includes(s) && !s.fim) return;
  if (!SESSOES.includes(s)) SESSOES.push(s);
  s.fim = null; s.cancelar = false; s.inicio = s.inicio || Date.now();
  atualizarRodando();
  A.manterTelaLigada(true);
  // o que outro aparelho já baixou vem do Drive antes (não baixa de novo)
  if (typeof nvAntesDeBaixar === 'function' && typeof nvTem === 'function' && nvTem()) { if (E.sessao === s) $('#pp-sub').textContent = 'Procurando no Drive o que já foi baixado…'; await nvAntesDeBaixar(s); }
  if (E.sessao === s) $('#pp-sub').textContent = turboLigado() ? 'Modo turbo ⚡' : (modeloPronto ? '' : 'Ligando o motor de transcrição…');
  const saida = s.saida || { transcricao: true, prints: !!pref.prints, headline: true };
  s.nPrints = s.saida ? (saida.prints ? (pref.prints || 3) : 0) : pref.prints;
  const querCapa = saida.headline !== false || saida.prints || saida.insights;
  // o que já foi feito antes: aproveita o texto e só faz as etapas que faltam
  s.itens.forEach((v) => {
    if (v.estado === 'pronto' && v.et) return;
    const m = jaFeito(v.codigo) ? memoria[v.codigo] : null;
    if (m && !v.et) {
      v.transcricao = m.transcricao || '';
      if (m.capaTexto && !v.capaTexto) v.capaTexto = m.capaTexto;
      if (m.paginas && m.paginas.length) {
        if (!v.paginas || !v.paginas.length) v.paginas = m.paginas.map((x) => ({ ...x }));
        else m.paginas.forEach((x, k) => { if (v.paginas[k] && !v.paginas[k].texto) v.paginas[k].texto = x.texto; });
      }
      if (m.imgs && !v.imgs) v.imgs = m.imgs;
      if (m.pulouFala) v.pulouFala = true;
      v.reuso = true;
    }
    const imgs = v.imgs || [];
    const et = v.et || {};
    const carr = ehCarr(v);
    const feito = (k) => et[k] === 'ok';
    v.et = {
      texto: carr ? 'pulado' : feito('texto') || (v.reuso && !v.pulouFala) ? 'ok' : saida.transcricao || v.arquivo ? 'fila' : 'pulado',
      capa: v.arquivo ? 'pulado' : feito('capa') || imgs.some((n) => /^(capa|pag-)/.test(n)) ? 'ok' : (querCapa || carr) ? 'fila' : 'pulado',
      prints: carr || v.arquivo || !s.nPrints ? 'pulado' : feito('prints') || imgs.some((n) => /^print-/.test(n)) ? 'ok' : 'fila',
    };
    if (v.et.texto === 'pulado' && !carr && !v.reuso) { v.pulouFala = true; v.transcricao = v.transcricao || ''; }
    v.estado = estadoDoItem(v);
  });
  s.pinta = (v) => {
    const novo = estadoDoItem(v);
    v.estado = novo;
    if (E.sessao === s) { const i = s.itens.indexOf(v); if (i >= 0) pintarItem(i); pintarPainel(); }
    pintarEtapas(s);
  };
  if (E.sessao === s) { s.itens.forEach((v, i) => pintarItem(i)); pintarPainel(); }
  notifGeral(true); pintarTarefas();
  guardarSessao();
  let guardou = Date.now();
  const proximo = (k) => s.itens.find((v) => v.et[k] === 'fila');
  const imagem = (k) => k !== 'texto';
  const trilha = async (k) => {
    for (;;) {
      if (s.cancelar || E.cancelar) return;
      if (imagem(k) && s.pausarImagens) { await dormir(800); if (!s.itens.some((v) => v.et.texto === 'fila' || v.et.texto === 'rodando') && s.pausarImagens) { textosProntos(s); } continue; }
      const v = proximo(k);
      if (!v) return;
      v.et[k] = 'rodando'; v.erro = ''; s.pinta(v);
      const t0 = Date.now();
      try {
        if (k === 'texto') await etapaTexto(s, v);
        else if (k === 'capa') await etapaCapa(s, v);
        else await etapaPrints(s, v);
        v.et[k] = 'ok';
      } catch (e) {
        v.et[k] = s.cancelar || E.cancelar ? 'fila' : 'erro';
        if (k === 'texto' || ehCarr(v)) v.erro = ((e && e.message) || 'erro').slice(0, 60);
        if (k === 'texto' && e instanceof ErroChave) { /* transcreverMelhor já avisou */ }
      }
      v.ms = (v.ms || 0) + (Date.now() - t0);
      v.ouvindo = false;
      s.pinta(v);
      if (v.estado === 'pronto') lembrar(v, s.perfil.nome);
      if (Date.now() - guardou > 3000) { guardou = Date.now(); guardarSessao(); }
      notifGeral(); pintarTarefas(true);
      if (k === 'texto' && !s.itens.some((x) => x.et.texto === 'fila' || x.et.texto === 'rodando')) textosProntos(s);
      if (E.sessao === s && s.itens[0] === v && v.estado === 'pronto') { const el = $('#r-0'); if (el) el.classList.add('aberto'); }
    }
  };
  const trilhas = [];
  for (let n = 0; n < 3; n++) trilhas.push(trilha('texto'));
  for (let n = 0; n < 4; n++) trilhas.push(trilha('capa'));
  for (let n = 0; n < LIM.prints.n; n++) trilhas.push(trilha('prints'));
  await Promise.all(trilhas);
  // uma segunda tentativa automática para o que falhou (com o link do vídeo renovado)
  const falhas = s.itens.filter((v) => ['texto', 'capa', 'prints'].some((k) => v.et[k] === 'erro'));
  if (falhas.length && !s.retentou && !s.cancelar && !E.cancelar) {
    s.retentou = true;
    if (E.sessao === s) $('#pp-sub').textContent = `Tentando de novo ${falhas.length} que falharam…`;
    for (const v of falhas) {
      ['texto', 'capa', 'prints'].forEach((k) => { if (v.et[k] === 'erro') v.et[k] = 'fila'; });
      if (!v.arquivo && temCaptura()) { try { await atualizarUrls(v); } catch (e) {} }
      s.pinta(v);
    }
    const de2 = [];
    for (let n = 0; n < 2; n++) de2.push(trilha('texto'));
    for (let n = 0; n < 2; n++) de2.push(trilha('capa'));
    de2.push(trilha('prints'));
    await Promise.all(de2);
  }
  s.itens.forEach((v) => { ['texto', 'capa', 'prints'].forEach((k) => { if (v.et[k] === 'rodando' || v.et[k] === 'fila') v.et[k] = s.cancelar || E.cancelar ? 'fila' : 'erro'; }); v.estado = s.cancelar || E.cancelar ? (estadoDoItem(v) === 'pronto' ? 'pronto' : 'cancelado') : estadoDoItem(v); if (v.estado === 'pronto') lembrar(v, s.perfil.nome); });
  s.fim = Date.now();
  if (E.sessao === s) { s.itens.forEach((v, i) => pintarItem(i)); pintarPainel(); }
  guardarHistorico(s);
  guardarSessao();
  const ok = s.itens.filter((x) => x.estado === 'pronto').length;
  if (s.autoBaixar && ok) { s.autoBaixar = false; s.exportando = true; setTimeout(() => { s.exportando = false; exportarPacote('tudo', s); }, 300); }
  if (ok) avisarPronto(`${ok} ${s.itens.some(ehCarr) ? 'posts prontos' : 'transcrições prontas'} ✓`, `${s.rotuloFila || rotuloSessao(s)} · arquivos salvos em Downloads › Transcritor · toque para ver`, 'sessao:' + s.id);
  const i = SESSOES.indexOf(s); if (i >= 0) SESSOES.splice(i, 1);
  atualizarRodando();
  if (!E.rodando) A.manterTelaLigada(false);
  notifGeral(true); pintarTarefas(); pintarEtapas(s);
}
// todas as transcrições prontas: entrega os textos na hora, sem esperar capas e prints
function textosProntos(s) {
  if (s.textosEntregues || !s.autoBaixar) return;
  const faltaImg = s.itens.some((v) => v.et && (v.et.capa === 'fila' || v.et.capa === 'rodando' || v.et.prints === 'fila' || v.et.prints === 'rodando'));
  if (!faltaImg) return;
  if (!s.itens.some((v) => v.et && v.et.texto === 'ok')) return;
  s.textosEntregues = true;
  exportarPacote('textos', s);
  avisarPronto(`Textos prontos ✓ · @${s.perfil.nome}`, `Transcrições e legendas já salvas. ${s.pausarImagens ? 'Capas e prints pausados: toque para continuar quando quiser.' : 'Capas e prints continuam baixando.'}`, 'tarefas');
}
// barras por etapa (na tela do resultado e na folha de tarefas)
function htmlEtapas(s) {
  const linhas = ETAPAS.map(([k, nome]) => {
    const c = contaEtapa(s, k);
    if (!c.tot) return '';
    const pct = Math.round((c.feitos / c.tot) * 100);
    const pausada = k !== 'texto' && s.pausarImagens && !s.fim && c.feitos < c.tot;
    return `<div class="etapa ${c.feitos === c.tot ? 'ok' : ''} ${pausada ? 'pausada' : ''}"><div class="et-linha"><span>${nome}</span><b>${c.ok}/${c.tot}${c.erro ? ` · ${c.erro} falharam` : ''}${pausada ? ' · pausado' : c.rod ? ' · ' + c.rod + ' agora' : ''}</b></div><div class="barra"><i style="width:${pct}%"></i></div></div>`;
  }).join('');
  const temImg = ['capa', 'prints'].some((k) => { const c = contaEtapa(s, k); return c.tot && c.feitos < c.tot; });
  const ate = (o) => { const t = Math.min(...Object.values(o).filter((x) => x > Date.now())); return isFinite(t) ? new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''; };
  const motor = s.fim || !contaEtapa(s, 'texto').tot ? '' : turboLigado() && groqLivre() ? 'Transcrevendo com: Groq ⚡' : gemTranscLigado() && Object.keys(gemBloqueio).length < (modelosGemini || [1]).length ? `Transcrevendo com: Gemini${turboLigado() ? ` (Groq no limite até ${ate(groqBloqueio)})` : ''}` : `Transcrevendo com: modelo do aparelho (sem limite, mais lento)${turboLigado() ? ` · Groq volta às ${ate(groqBloqueio)}` : ''}${!pref.gemini ? ' · coloque a chave do Gemini em Ajustes para ir mais rápido' : ''}`;
  const bts = (motor ? `<p class="et-motor">${motor}</p>` : '') + (s.fim ? '' : `<div class="et-bts">${temImg ? `<button type="button" class="mini-bt" data-pausar="${s.id}">${s.pausarImagens ? '▶ Continuar capas e prints' : '⏸ Capas e prints depois'}</button>` : ''}<button type="button" class="mini-bt" data-parar-s="${s.id}">Parar</button></div>`);
  return linhas + bts;
}
function ligarEtapas(raiz) {
  $$('[data-pausar]', raiz).forEach((b) => (b.onclick = (ev) => { ev.stopPropagation(); const s = SESSOES.find((x) => String(x.id) === b.dataset.pausar); if (!s) return; s.pausarImagens = !s.pausarImagens; A.toque(); aviso(s.pausarImagens ? 'Capas e prints pausados: as transcrições seguem e saem primeiro' : 'Continuando capas e prints'); pintarEtapas(s); pintarTarefas(); }));
  $$('[data-parar-s]', raiz).forEach((b) => (b.onclick = (ev) => { ev.stopPropagation(); const s = SESSOES.find((x) => String(x.id) === b.dataset.pararS); if (s) { s.cancelar = true; A.toque(); aviso('Parando…'); } }));
}
function pintarEtapas(s) {
  if (E.sessao === s) { const el = $('#pp-etapas'); if (el) { el.innerHTML = s.itens.some((v) => v.et) ? htmlEtapas(s) : ''; ligarEtapas(el); } }
}

// ---------- sessão atual (volta para ela se o Android fechar o app) ----------
function guardarSessao() {
  const s = E.sessao;
  if (!s || s.doHistorico) return;
  gravar('sessaoAtual', { ...s, salvoEm: Date.now() });
}
function esquecerSessao() { try { localStorage.removeItem('sessaoAtual'); } catch (e) {} }
function restaurarSessao() {
  const s = ler('sessaoAtual', null);
  if (!s || !s.itens || !s.perfil) return;
  const ativos = ['fila', 'baixando', 'ouvindo', 'prints', 'lendo'];
  const pend = s.itens.some((v) => ativos.includes(v.estado));
  if (Date.now() - (s.salvoEm || 0) > 6 * 3600 * 1000) { esquecerSessao(); return; }
  if (!pend && Date.now() - (s.fim || 0) > 30 * 60 * 1000) return;
  s.itens.forEach((v) => { if (ativos.includes(v.estado)) v.estado = 'fila'; });
  E.sessao = s; E.perfil = s.perfil;
  pintarResultado();
  ir('resultado');
  if (pend) { s.fim = null; aviso('Continuando de onde parou…'); rodar(s); }
}

// ---------- markdown e dados ----------
const fmtT = (t) => { const x = Math.max(0, Math.floor(t || 0)); return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`; };
const umaLinha = (t) => String(t || '').replace(/\s+/g, ' ').trim();
const hashtagsDe = (t) => [...new Set((String(t || '').match(/#[\p{L}\p{N}_]+/gu) || []))];
const mencoesDe = (t) => [...new Set((String(t || '').match(/@[\w.]+/g) || []).map((x) => x.replace(/\.$/, '')))];
// primeiros ~3 segundos da fala (ou as primeiras palavras, se não houver tempo)
function falaInicial(v) {
  if (ehCarr(v) || !v.transcricao) return '';
  if (v.trechos && v.trechos.length && v.trechos[0].ini != null) {
    const t = v.trechos.filter((x) => (x.ini ?? 0) < 3.5).map((x) => x.texto).join(' ');
    if (t) return umaLinha(t);
  }
  const p = v.transcricao.split(/\s+/);
  return p.slice(0, 14).join(' ') + (p.length > 14 ? '…' : '');
}
const headlineDe = (v) => umaLinha(ehCarr(v) ? (v.paginas && v.paginas[0] && v.paginas[0].texto) : v.capaTexto);
function metricasTxt(v) {
  return [v.views ? `${v.views.toLocaleString('pt-BR')} views` : '', v.curtidas != null ? `${v.curtidas.toLocaleString('pt-BR')} curtidas` : '',
    v.comentarios != null ? `${v.comentarios.toLocaleString('pt-BR')} comentários` : '', v.compartilhamentos ? `${v.compartilhamentos.toLocaleString('pt-BR')} compartilhamentos` : ''].filter(Boolean).join(' · ');
}
const desempTxt = (d) => (d ? `${fmtX(d.x)} a mediana de ${d.base} do perfil${d.x >= 2 ? ' — 🔥 fora da curva' : d.x < 0.6 ? ' — abaixo da média' : ''}` : '');
function transcricaoComTempo(v) {
  if (v.trechos && v.trechos.length && v.trechos[0].ini != null) return v.trechos.map((x) => `[${fmtT(x.ini)}] ${x.texto}`).join('\n');
  return v.transcricao || '_(sem fala detectada)_';
}

// imgs: { 'capa.jpg': 'imagens/01-capa.jpg', ... } (só quando o .md vai junto com as imagens)
function blocoMd(v, i, imgs, perfil) {
  const c = ehCarr(v);
  const img = (nome, alt) => (imgs && imgs[nome] ? `![${alt}](${imgs[nome]})` : '');
  const info = [v.data ? 'Publicado: ' + new Date(v.data * 1000).toLocaleDateString('pt-BR') : '', !c && v.duracao ? 'Duração: ' + fmtDur(v.duracao) : ''].filter(Boolean).join(' · ');
  const l = [`## ${i + 1}. ${tituloDe(v, i)}`];
  if (v.arquivo) {
    l.push(`Arquivo do celular: ${nomeArq(v)}  `, info, '', '### Transcrição do áudio', transcricaoComTempo(v), '', '---', '');
    return l;
  }
  const nPag = v.nPaginas || (v.paginas && v.paginas.length) || 0;
  l.push(`Tipo: ${c ? `Carrossel${nPag ? ` · ${nPag} páginas` : ''}` : 'Vídeo'}  `);
  if (perfil) l.push(`Perfil: @${perfil}  `);
  l.push(`Link: ${linkPost(v)}  `);
  if (info) l.push(info + '  ');
  const met = metricasTxt(v);
  if (met) l.push(`Métricas: ${met}  `);
  if (v.desemp) l.push(`Desempenho: ${desempTxt(v.desemp)}  `);
  const cortesN = v.cortes ? v.cortes.length : v.cortesN;
  if (!c && cortesN != null) l.push(`Edição: ${cortesN} cortes${v.cortesMin != null ? ` (${String(v.cortesMin).replace('.', ',')} por minuto)` : ''}  `);
  if (v.audio) l.push(`Áudio: ${v.audio}  `);
  if (v.coautores) l.push(`Coautores: ${v.coautores}  `);
  const tags = hashtagsDe(v.descricao), mens = mencoesDe(v.descricao);
  if (tags.length) l.push(`Hashtags: ${tags.join(' ')}  `);
  if (mens.length) l.push(`Menções: ${mens.join(' ')}  `);
  l.push('');
  const nomes = Object.keys(imgs || {});
  const capa = nomes.find((n) => /^capa\./.test(n));
  if (capa) l.push(img(capa, 'Capa'), '');
  const head = headlineDe(v), fala = v.falaInicio || falaInicial(v);
  if (head || fala) {
    l.push('### Gancho');
    if (head) l.push(`- Headline${c ? ' (página 1)' : ' da capa'}: ${head}`);
    if (fala) l.push(`- Fala inicial (0:00–0:03): ${fala}`);
    l.push('');
  }
  if (c) {
    l.push('### Descrição do post', v.descricao || '_(sem legenda)_', '', '### Texto das páginas');
    (v.paginas || []).forEach((p, k) => {
      const nome = nomes.find((n) => n.startsWith(`pag-${pad2(k + 1)}.`));
      l.push(`#### Página ${k + 1}`);
      if (nome) l.push(img(nome, `Página ${k + 1}`));
      l.push(p.texto || '_(sem texto)_', '');
    });
    if (!(v.paginas || []).length) l.push('_(páginas não encontradas)_', '');
  } else {
    l.push('### Transcrição do áudio', transcricaoComTempo(v), '',
      '### Descrição do post', v.descricao || '_(sem legenda)_', '');
    if (v.capaTexto) l.push('### Texto da capa', v.capaTexto, '');
    const prints = nomes.filter((n) => /^print-/.test(n)).sort((a, b) => parseInt(a.slice(6), 10) - parseInt(b.slice(6), 10));
    if (prints.length) {
      const tempo = (n) => { const p = (v.prints || []).find((x) => x.nome === n); return p ? ` · ${fmtT(p.t)}` : ''; };
      l.push('### Prints do vídeo', prints.map((n, k) => img(n, `Print ${k + 1}${tempo(n)}`)).join(' '), '');
    }
  }
  l.push('---', '');
  return l;
}
function fichaMd(f, etqs) {
  if (!f) return [];
  const n = (x) => (x == null ? '' : x.toLocaleString('pt-BR'));
  const l = ['## Ficha do perfil'];
  const linha = [f.seguidores != null ? `Seguidores: ${n(f.seguidores)}` : '', f.seguindo != null ? `Seguindo: ${n(f.seguindo)}` : '', f.totalPosts != null ? `Posts no perfil: ${n(f.totalPosts)}` : ''].filter(Boolean).join(' · ');
  if (linha) l.push(linha + '  ');
  if (f.categoria) l.push(`Categoria: ${f.categoria}  `);
  if (f.bio) l.push(`Bio: ${umaLinha(f.bio)}  `);
  if (f.site) l.push(`Site: ${f.site}  `);
  l.push(`Analisados: ${f.analisados} posts (${f.videos} vídeo${f.videos === 1 ? '' : 's'} · ${f.carrosseis} carrosse${f.carrosseis === 1 ? 'l' : 'is'})${f.postsPorSemana != null ? ` · ${String(f.postsPorSemana).replace('.', ',')} posts por semana` : ''}  `);
  const med = [f.medianaViews ? `${n(f.medianaViews)} views por vídeo` : '', f.medianaCurtidasVideo ? `${n(f.medianaCurtidasVideo)} curtidas por vídeo` : '', f.medianaCurtidasCarrossel ? `${n(f.medianaCurtidasCarrossel)} curtidas por carrossel` : ''].filter(Boolean).join(' · ');
  if (med) l.push(`Mediana: ${med}  `);
  if (f.engajamento != null) l.push(`Engajamento mediano: ${String(f.engajamento).replace('.', ',')}% (curtidas + comentários ÷ seguidores)  `);
  if (f.foraDaCurva) l.push(`Fora da curva (2× a mediana ou mais): ${f.foraDaCurva} post${f.foraDaCurva === 1 ? '' : 's'}  `);
  if (etqs && etqs.length) l.push(`Etiquetas: ${etqs.join(', ')}  `);
  l.push('', '---', '');
  return l;
}
function gerarMd(s, opts) {
  const o = opts || {};
  const agora = new Date(s.fim || Date.now());
  const p = s.perfil;
  const prontos = s.itens.filter((v) => v.estado === 'pronto');
  const nc = prontos.filter(ehCarr).length, nv = prontos.length - nc;
  const linhas = [
    `# Transcrições · @${p.nome}`,
    `Perfil: https://www.instagram.com/${p.nome}/  `,
    `Coletado em ${agora.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} · ${[`${nv} vídeo${nv === 1 ? '' : 's'}`, nc ? `${nc} carrosse${nc === 1 ? 'l' : 'is'}` : ''].filter(Boolean).join(' · ')}`,
    '', '---', '',
  ];
  if (!p.arquivo) linhas.push(...fichaMd(s.ficha, etiquetasDe(p.nome)));
  s.itens.forEach((v, i) => {
    if (v.estado !== 'pronto') return;
    linhas.push(...blocoMd(v, i, o.imagens ? o.imagens[v.codigo] : null, null));
  });
  return linhas.join('\n');
}
function nomeArquivo(s) {
  const d = new Date(s.fim || Date.now()), z = (n) => String(n).padStart(2, '0');
  return `${s.perfil.nome}-${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}.md`;
}
function gerarMdAcumulado() {
  const lista = acumulado();
  const perfis = [...new Set(lista.map((m) => (m.arquivo ? 'arquivos do celular' : '@' + m.perfil)))];
  const l = [`# Referências · acumulado (${perfis.join(', ')})`,
    `Atualizado em ${new Date().toLocaleDateString('pt-BR')} · ${lista.length} posts (os ${pref.limite} mais recentes)`, '', GUIA_IA.replace(' As imagens em imagens/ são mosaicos: capa + um quadro por cena (tempo no canto) ou as páginas do carrossel (p.1, p.2…).', ''), ''];
  lista.forEach((m, i) => l.push(...blocoIA(m, i, null, m.arquivo ? null : m.perfil)));
  return l.join('\n');
}
$('#btn-enviar').addEventListener('click', () => { A.toque(); A.compartilhar('Transcricoes-acumulado.md', gerarMdAcumulado()); });
$('#btn-copiar-tudo').addEventListener('click', () => { A.copiar(gerarMdAcumulado()); aviso(`Arquivo acumulado copiado (${acumulado().length} vídeos)`); });

// ---------- histórico ----------
function guardarHistorico(s) {
  if (!s.itens.some((v) => v.estado === 'pronto')) return;
  const h = ler('historico', []).filter((x) => x.id !== s.id);
  const p = s.perfil;
  h.unshift({ id: s.id, inicio: s.inicio, fim: s.fim, perfil: { nome: p.nome, titulo: p.titulo, arquivo: !!p.arquivo },
    ficha: s.ficha || undefined,
    itens: s.itens.map(({ codigo, descricao, data, duracao, views, estado, transcricao, arquivo, tipo, capaTexto, nPaginas, paginas, imgs, curtidas, comentarios, compartilhamentos, audio, coautores, local, desemp, prints, cortes, cortesMin }) => ({
      codigo, descricao, data, duracao, views, estado, transcricao, arquivo: arquivo ? { uri: arquivo.uri || '', nome: arquivo.nome, tamanho: arquivo.tamanho } : undefined,
      tipo, capaTexto, nPaginas, paginas: paginas ? paginas.map((x) => ({ texto: x.texto || '' })) : undefined, imgs,
      curtidas, comentarios, compartilhamentos, audio, coautores, local, desemp, prints, cortes, cortesMin,
    })) });
  gravar('historico', h.slice(0, 25));
  pintarRecentes();
}
function pintarRecentes() {
  const h = ler('historico', []);
  $('#bloco-recentes').classList.toggle('oculto', !h.length);
  $('#lista-recentes').innerHTML = h.slice(0, 8).map((x) => {
    const n = x.itens.filter((v) => v.estado === 'pronto').length;
    const d = new Date(x.id).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '');
    return `<button type="button" class="recente" data-h="${x.id}"><span class="av">${esc(x.perfil.nome[0].toUpperCase())}</span>
      <div><b>${x.perfil.arquivo ? esc(x.itens.length === 1 ? nomeArq(x.itens[0]) : 'Arquivos do celular') : '@' + esc(x.perfil.nome)}</b><small>${n} ${x.itens.some((v) => v.tipo === 'carrossel') ? (n === 1 ? 'post' : 'posts') : (n === 1 ? 'transcrição' : 'transcrições')} · ${d}</small></div>
      <svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button>`;
  }).join('');
  $$('#lista-recentes .recente').forEach((b) => b.addEventListener('click', () => {
    const x = ler('historico', []).find((y) => String(y.id) === b.dataset.h);
    if (!x) return;
    E.sessao = { ...x, doHistorico: true };
    pintarResultado(); ir('resultado');
  }));
}

// ---------- início ----------
// ---------- extrator de áudio (só o áudio, sem transcrever) ----------
const EX_QUAL = { leve: { taxa: 16000, canais: 1, bitrate: 24000 } };
let exQual = ler('exQual', 'leve');
const exFila = [];
let exRodando = false, exSeq = 0;
const exPend = new Map();
const fmtTam = (b) => (b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB').replace('.', ',');
const exDormir = (ms) => new Promise((r) => setTimeout(r, ms));
function pintarExQual() { $$('#ex-qual button').forEach((b) => b.classList.toggle('sel', b.dataset.q === exQual)); }
$$('#ex-qual button').forEach((b) => b.addEventListener('click', () => { exQual = b.dataset.q; gravar('exQual', exQual); pintarExQual(); A.toque(); }));
$('#btn-extrator').addEventListener('click', () => { A.toque(); pintarExQual(); ir('extrator'); });
$('#ex-escolher').addEventListener('click', () => {
  A.toque();
  if (A.escolherArquivo) { modoArquivos = 'extrair'; A.escolherArquivo(); }
  else $('#ex-input').click();
});
$('#ex-input').addEventListener('change', (e) => {
  const fs = [...e.target.files]; e.target.value = '';
  exAdicionar(fs.map((f) => ({ arquivoWeb: f, nome: f.name, tamanho: f.size })));
});
window.aoExtraido = (id, ok, msg, tam) => { const p = exPend.get(id); if (p) { exPend.delete(id); p({ ok, msg, tam }); } };

function exAdicionar(lista) {
  for (const a of lista) {
    if (!a || !(a.uri || a.arquivoWeb)) continue;
    const t = { id: ++exSeq, a, q: exQual, el: document.createElement('div') };
    t.el.className = 'ex-item';
    t.el.innerHTML = `<div class="ex-cab"><span class="dica-ic"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9.5v5l4-2.5z"/></svg></span>
      <div><b>${esc(a.nome || 'arquivo')}</b><small>${a.tamanho ? fmtTam(a.tamanho) : ''}</small></div><span class="pilula" data-e>Na fila</span></div>
      <div class="barra"><i></i></div><div data-corpo></div>`;
    $('#ex-lista').prepend(t.el);
    exFila.push(t);
  }
  ir('extrator');
  exProcessar();
}
async function exProcessar() {
  if (exRodando) return;
  exRodando = true;
  A.manterTelaLigada(true);
  while (exFila.length) {
    const t = exFila.shift();
    try { await exExtrair(t); } catch (e) { exFalhou(t, e); }
  }
  A.manterTelaLigada(false);
  exRodando = false;
}
function exEstado(t, txt, cls) { const e = $('[data-e]', t.el); e.textContent = txt; e.className = 'pilula ' + (cls || ''); }
function exBarra(t, p) {
  const b = $('.barra', t.el);
  if (p == null) b.classList.add('indef'); else { b.classList.remove('indef'); b.firstElementChild.style.width = Math.round(p * 100) + '%'; }
}
function exFalhou(t, e) {
  exEstado(t, 'Falhou', 'erro'); $('.barra', t.el).hidden = true;
  $('[data-corpo]', t.el).innerHTML = `<p class="msg">${esc((e && e.message) || 'Algo deu errado.')}</p>`;
}
const exBase = (nome) => String(nome || 'audio').replace(/\.[^.]+$/, '');

async function exExtrair(t) {
  const podeLeve = typeof AudioEncoder !== 'undefined' && typeof WebMMuxer !== 'undefined';
  if (t.q === 'leve' && podeLeve) {
    try { return await exLeve(t); }
    catch (e) { if (!t.a.uri || !A.extrairPara) throw e; }
  }
  if (t.a.uri && A.extrairPara) return exOriginal(t, t.q === 'leve' ? 'Este celular não gera o áudio leve; salvei o original.' : '');
  if (podeLeve) return exLeve(t);
  throw new Error('Não consegui gerar o áudio neste aparelho.');
}

async function exOriginal(t, nota) {
  exEstado(t, 'Extraindo', 'ativo'); exBarra(t, null);
  const r = await new Promise((ok) => { exPend.set(t.id, ok); A.extrairPara(t.id, t.a.uri, t.a.nome || 'audio'); });
  if (!r.ok) throw new Error(r.msg);
  exBarra(t, 1); exEstado(t, 'Pronto', 'ok');
  $('small', t.el).textContent = `${t.a.tamanho ? fmtTam(t.a.tamanho) + ' → ' : ''}${r.tam ? fmtTam(r.tam) : 'áudio original'} · .m4a`;
  $('[data-corpo]', t.el).innerHTML = `<audio controls preload="metadata" src="/arquivo?u=${encodeURIComponent(t.a.uri)}"></audio>
    <p class="ex-ok">Salvo em Downloads › Transcritor${nota ? '. ' + esc(nota) : ''}</p>`;
  A.toque();
}

async function exLeve(t) {
  const cfg = EX_QUAL.leve;
  exEstado(t, 'Lendo o áudio', 'ativo'); exBarra(t, null);
  let buf;
  if (t.a.arquivoWeb) buf = await t.a.arquivoWeb.arrayBuffer();
  else {
    const r = await fetch('/arquivo?u=' + encodeURIComponent(t.a.uri)).catch(() => ({ ok: false, status: 0 }));
    if (!r.ok) throw new Error('Não consegui abrir o arquivo (' + r.status + ')');
    buf = await r.arrayBuffer();
  }
  const ctx = new OfflineAudioContext(cfg.canais, 1, cfg.taxa);
  let ab;
  try { ab = await ctx.decodeAudioData(buf); } catch (e) { throw new Error('Não achei áudio nesse arquivo.'); }
  buf = null;
  const canais = Math.min(cfg.canais, ab.numberOfChannels) || 1;
  const n = ab.length;
  if (!n) throw new Error('Esse vídeo não tem som.');
  exEstado(t, 'Gerando o áudio', 'ativo'); exBarra(t, 0);
  const conf = { codec: 'opus', sampleRate: cfg.taxa, numberOfChannels: canais, bitrate: cfg.bitrate };
  const sup = await AudioEncoder.isConfigSupported(conf).catch(() => ({ supported: false }));
  if (!sup.supported) throw new Error('Este celular não gera áudio Opus.');
  const muxer = new WebMMuxer.Muxer({ target: new WebMMuxer.ArrayBufferTarget(), audio: { codec: 'A_OPUS', sampleRate: cfg.taxa, numberOfChannels: canais } });
  let erroEnc = null;
  const enc = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: (e) => { erroEnc = e; } });
  enc.configure(conf);
  const dados = [];
  for (let c = 0; c < canais; c++) dados.push(ab.getChannelData(c));
  const BLOCO = cfg.taxa;
  for (let i = 0; i < n; i += BLOCO) {
    if (erroEnc) throw erroEnc;
    const k = Math.min(BLOCO, n - i);
    const planar = new Float32Array(k * canais);
    for (let c = 0; c < canais; c++) planar.set(dados[c].subarray(i, i + k), c * k);
    const ad = new AudioData({ format: 'f32-planar', sampleRate: cfg.taxa, numberOfFrames: k, numberOfChannels: canais, timestamp: Math.round((i / cfg.taxa) * 1e6), data: planar });
    enc.encode(ad); ad.close();
    if (enc.encodeQueueSize > 8 || (i / BLOCO) % 20 === 0) { exBarra(t, i / n); while (enc.encodeQueueSize > 8) await exDormir(5); await exDormir(0); }
  }
  await enc.flush(); enc.close();
  if (erroEnc) throw erroEnc;
  muxer.finalize();
  const blob = new Blob([muxer.target.buffer], { type: 'audio/webm' });
  const nome = exBase(t.a.nome) + ' (audio).webm';
  let salvo = false;
  if (A.salvarBinario) {
    const b64 = await new Promise((ok, falha) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1] || ''); fr.onerror = falha; fr.readAsDataURL(blob); });
    salvo = !!A.salvarBinario(nome, 'audio/webm', b64);
  }
  exBarra(t, 1); exEstado(t, 'Pronto', 'ok');
  $('small', t.el).textContent = `${fmtDur(ab.duration)} · ${t.a.tamanho ? fmtTam(t.a.tamanho) + ' → ' : ''}${fmtTam(blob.size)} · .webm`;
  const url = URL.createObjectURL(blob);
  $('[data-corpo]', t.el).innerHTML = `<audio controls preload="metadata" src="${url}"></audio>` +
    (salvo ? '<p class="ex-ok">Salvo em Downloads › Transcritor</p>'
      : `<div class="ex-acoes"><button type="button" data-baixar>Baixar áudio</button></div>`);
  const bb = $('[data-baixar]', t.el);
  if (bb) bb.onclick = () => { const a = document.createElement('a'); a.href = url; a.download = nome; a.click(); };
  A.toque();
}

// ---------- atualização automática pelo GitHub ----------
const REPO_API = 'https://api.github.com/repos/danielsoaresbarboza-debug/transcritor/releases/latest';
let novaVersao = null;
function versaoMaior(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const x = pa[i] || 0, y = pb[i] || 0; if (x !== y) return x > y; }
  return false;
}
// no PC a consulta passa pelo processo principal; se não houver a ponte, pela página (com tempo-limite)
let pvSeq = 0; const pvPend = new Map();
window.aoProcurarVersao = (id, st, txt) => { const f = pvPend.get(id); if (f) { pvPend.delete(id); f({ st, txt }); } };
async function lerPublicacoes(url) {
  if (EH_PC && A.procurarVersao) {
    const r = await new Promise((ok) => { const id = ++pvSeq; pvPend.set(id, ok); A.procurarVersao(id); setTimeout(() => { if (pvPend.has(id)) { pvPend.delete(id); ok({ st: 0, txt: 'tempo esgotado' }); } }, 25000); });
    if (r.st === 200) return JSON.parse(r.txt);
    throw new Error(r.st === 403 ? 'o GitHub limitou as consultas; tente daqui a 1 hora' : 'GitHub ' + (r.st || r.txt));
  }
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(url, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store', signal: ctl.signal });
    if (!r.ok) throw new Error(r.status === 403 ? 'o GitHub limitou as consultas; tente daqui a 1 hora' : 'GitHub ' + r.status);
    return await r.json();
  } catch (e) { throw new Error(e.name === 'AbortError' ? 'sem resposta do GitHub' : e.message); } finally { clearTimeout(t); }
}
function avisoVersao(t, botao) {
  const el = $('#versao-aviso');
  if (el) { el.innerHTML = t; el.classList.remove('oculto'); }
  const b = $('#btn-atualizar-aqui');
  if (b) b.classList.toggle('oculto', !botao);
}
async function checarAtualizacao(manual) {
  const atual = (A.versao && A.versao()) || '';
  if (manual) { $('#btn-checar').textContent = 'Procurando…'; avisoVersao('Procurando versão nova…', false); }
  try { await checarAtualizacao2(manual, atual); } finally { if (manual) $('#btn-checar').textContent = 'Procurar atualização'; }
}
async function checarAtualizacao2(manual, atual) {
  if (!/^\d+\.\d+/.test(atual)) { if (manual) aviso('Atualização só funciona no app instalado'); return; }
  if (!manual && Date.now() - ler('checouAtualizacao', 0) < 3 * 3600 * 1000 && !ler('novaVersao', null)) return;
  gravar('checouAtualizacao', Date.now());
  try {
    // no PC a versão vem das publicações "pc-1.0.N"; no celular, da última publicação (v1.0.N)
    let j = await lerPublicacoes(EH_PC ? REPO_API.replace('/latest', '?per_page=20') : REPO_API);
    if (EH_PC) j = (j || []).filter((x) => /^pc-/.test(x.tag_name)).sort((a, b) => (versaoMaior(a.tag_name.slice(3), b.tag_name.slice(3)) ? -1 : 1))[0] || {};
    const tag = String(j.tag_name || '').replace(/^(v|pc-)/, '');
    const arqMac = () => (j.assets || []).find((x) => /\.dmg$/i.test(x.name) && (SIS.arch === 'arm64' ? /arm64/i.test(x.name) : !/arm64/i.test(x.name)));
    const apk = EH_MAC ? arqMac() : (j.assets || []).find((x) => (EH_PC ? /(Instalar|Setup).*\.exe$/i.test(x.name) : /\.apk$/i.test(x.name))) || (EH_PC ? (j.assets || []).find((x) => /\.exe$/i.test(x.name) && !/port/i.test(x.name)) : null);
    if (apk && versaoMaior(tag, atual)) {
      novaVersao = { tag, url: apk.browser_download_url };
      gravar('novaVersao', novaVersao);
      $('#at-titulo').textContent = `Nova versão ${tag} disponível`;
      $('#at-sub').textContent = `Você está na ${atual}. Toque para atualizar.`;
      $('#at-btn').disabled = false; $('#at-btn').textContent = 'Atualizar';
      $('#atualiza').classList.remove('oculto');
      if (manual) avisoVersao(`<b>Versão ${tag} disponível</b> (você está na ${atual})`, true);
    } else {
      gravar('novaVersao', null);
      $('#atualiza').classList.add('oculto');
      if (manual) { aviso(`Você já está na versão mais nova (${atual}) ✓`); avisoVersao(`Você já está na versão mais nova (${atual}) ✓`, false); }
    }
  } catch (e) { if (manual) { aviso('Não consegui ver se tem versão nova: ' + e.message); avisoVersao('Não consegui ver se tem versão nova: ' + esc(e.message), false); } }
}
$('#at-btn').addEventListener('click', () => {
  if (!novaVersao || !A.atualizar) return;
  A.toque();
  $('#at-btn').disabled = true; $('#at-btn').textContent = 'Baixando…';
  A.atualizar(novaVersao.url, novaVersao.tag);
});
window.aoAtualizacao = (estado, pct, msg) => {
  const sub = $('#at-sub'), btn = $('#at-btn');
  if (estado === 'baixando') { sub.textContent = `Baixando a versão nova… ${pct >= 0 ? pct + '%' : ''}`; }
  else if (estado === 'permissao') { sub.textContent = 'Permita “Instalar apps desconhecidos” para o Transcriptex, volte e toque em Atualizar de novo.'; btn.disabled = false; btn.textContent = 'Atualizar'; }
  else if (estado === 'instalando' && EH_PC) { sub.textContent = 'Abrindo o instalador… o Transcriptex fecha e volta atualizado, com seus dados.'; }
  else if (estado === 'instalando') { sub.textContent = 'Confirme a instalação na tela do Android.'; btn.disabled = false; btn.textContent = 'Instalar'; }
  else if (estado === 'erro') { sub.textContent = 'Não deu para baixar: ' + (msg || 'erro') + '. Tente de novo.'; btn.disabled = false; btn.textContent = 'Tentar de novo'; }
};
$('#btn-checar').addEventListener('click', () => { A.toque(); checarAtualizacao(true); });
$('#btn-atualizar-aqui').addEventListener('click', () => { A.toque(); fecharFolhas && fecharFolhas(); $('#at-btn').click(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) checarAtualizacao(false); });

if (EH_PC) {
  $$('.secao-titulo').forEach((el) => { if (/Arquivos do celular/.test(el.textContent)) el.textContent = 'Arquivos do computador'; });
  $$('small').forEach((el) => { if (el.textContent === 'Da galeria ou dos arquivos') el.textContent = 'Escolha vídeos ou áudios do computador'; });
}
pintarQtd(); pintarAjustes(); pintarPerfisInicio(); pintarResumoColeta(); atualizarConta(); pintarRecentes(); pintarAcomp(); pintarAbas(telaAtual);
setTimeout(() => checarAtualizacao(false), 1500);
restaurarSessao();


// ================= ver o Instagram por dentro do app =================
// Usa a mesma página do Instagram que o app usa para ler os perfis; por isso espera a leitura terminar.
function abrirInstagram() {
  if (!A.igMostrar) { aviso('Atualize o app para ver o Instagram aqui'); return; }
  if (FILA.some((t) => t.estado === 'lendo')) { aviso('Espere a leitura do perfil terminar para navegar no Instagram'); return; }
  A.toque();
  A.igMostrar(true);
}
window.coletarDoIg = (nome) => {
  if (!nome) return;
  ir('inicio');
  $('#in-perfil').value = nome;
  aviso(`Coletando @${nome}…`);
  setTimeout(() => $('#form-busca').requestSubmit(), 150);
};
$('#btn-instagram').addEventListener('click', abrirInstagram);
$('#btn-ver-instagram').addEventListener('click', abrirInstagram);


// ================= link do Instagram copiado: oferece coletar ao voltar para o app =================
let ultimoLinkVisto = ler('ultimoLinkCopiado', '');
async function conferirLinkCopiado() {
  let t = '';
  try { t = A.colar ? A.colar() : ''; } catch (e) {}
  t = String(t || '').trim();
  if (!t || t === ultimoLinkVisto || !/instagram\.com\//i.test(t)) return;
  ultimoLinkVisto = t; gravar('ultimoLinkCopiado', t);
  const post = /instagram\.com\/(?:[A-Za-z0-9_.]+\/)?(?:reel|reels|p|tv)\//i.test(t);
  const nome = post ? '' : limparPerfil(t);
  if (!post && !/^[a-z0-9._]{2,30}$/.test(nome)) return;
  const el = $('#link-copiado');
  $('#lc-texto').textContent = post ? 'Você copiou um link de post do Instagram' : `Você copiou o perfil @${nome}`;
  $('#lc-coletar').textContent = post ? 'Coletar o autor' : `Coletar @${nome}`;
  $('#lc-coletar').onclick = () => { el.classList.add('oculto'); A.toque(); fecharFolhas(); ir('inicio'); receberTexto(t, true); };
  el.classList.remove('oculto');
  clearTimeout(conferirLinkCopiado.t);
  conferirLinkCopiado.t = setTimeout(() => el.classList.add('oculto'), 20000);
}
$('#lc-fechar').addEventListener('click', () => $('#link-copiado').classList.add('oculto'));
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(conferirLinkCopiado, 500); });
addEventListener('focus', () => setTimeout(conferirLinkCopiado, 300));
window.aoVoltarAoApp = () => setTimeout(conferirLinkCopiado, 300);


// ================= tema do D27 (cor de destaque) =================
// Vem do link (?tema=ciano, quando o D27 Studio abre o app) ou dos Ajustes.
function aplicarTema(t) {
  const ok = ['ciano', 'jade', 'violeta', 'coral', 'prata'];
  if (ok.includes(t)) document.documentElement.dataset.tema = t; else delete document.documentElement.dataset.tema;
  $$('#temas button').forEach((b) => b.classList.toggle('sel', b.dataset.t === (ok.includes(t) ? t : 'ambar')));
}
(() => {
  const daUrl = new URLSearchParams(location.search).get('tema');
  if (daUrl) { pref.tema = daUrl; salvarPref(); }
  aplicarTema(pref.tema || 'ambar');
})();
$$('#temas button').forEach((b) => b.addEventListener('click', () => { A.toque(); pref.tema = b.dataset.t; salvarPref(); aplicarTema(b.dataset.t); }));
