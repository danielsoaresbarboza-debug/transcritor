'use strict';
// ============================================================
// Transcritor · análise (funções puras, testáveis fora do app)
// - separa a headline da capa de outros textos (OCR com posição e tamanho)
// - desempenho relativo com fórmula documentada
// - categorias de headline por regras (camada analítica, separada do dado original)
// - relatório de qualidade e exportações (JSON, CSV, Markdown)
// ============================================================
(function (raiz) {
  const umaLinha = (t) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
  const palavras = (t) => umaLinha(t).split(' ').filter((w) => /[\p{L}\p{N}]/u.test(w));
  const mediana = (xs) => {
    const a = xs.filter((x) => typeof x === 'number' && x > 0).sort((p, q) => p - q);
    if (!a.length) return null;
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  };
  // palavras que, no fim de um texto, indicam frase cortada (fragmento)
  const CONECTIVOS = new Set(['a', 'o', 'as', 'os', 'de', 'da', 'do', 'das', 'dos', 'e', 'que', 'não', 'nao', 'em', 'no', 'na', 'um', 'uma', 'com', 'pra', 'para', 'por', 'se', 'mas', 'quando', 'como', 'é', 'the', 'to', 'of', 'and', 'a', 'an', 'is', 'in', 'for', 'with', 'that', 'your', 'you', 'my', 'le', 'la', 'les', 'des', 'du', 'et', 'der', 'die', 'das', 'und', 'el', 'los', 'y']);

  // ---------- 1. separar a headline dos outros textos da capa ----------
  // ocr: { largura, altura, linhas: [{ texto, x, y, w, h, conf, bloco }] }
  // fonte: 'ocr_capa' | 'ocr_pagina1' | 'ocr_frame'
  function classificarTextoCapa(ocr, fonte) {
    const vazio = (status, motivo) => ({
      headline: { raw: null, clean: null, fonte: fonte || null, confianca: null, status, motivo, timestamp: null },
      secundario: [], linhasOcr: [],
    });
    if (!ocr || ocr.erro) return vazio('falhou', ocr && ocr.erro ? 'erro no OCR: ' + ocr.erro : 'OCR indisponível');
    const H = ocr.altura || 0, W = ocr.largura || 0;
    const linhas = (ocr.linhas || [])
      .map((l) => ({ ...l, texto: umaLinha(l.texto) }))
      .filter((l) => l.texto.replace(/[^\p{L}\p{N}]/gu, '').length >= 2);
    if (!linhas.length) return vazio('ausente', 'nenhum texto legível na imagem');
    const temGeo = H > 0 && linhas.every((l) => typeof l.h === 'number' && l.h > 0 && typeof l.y === 'number');
    const ehId = (t) => /^@[\w.]+$/.test(t) || /^(www\.|https?:)/i.test(t) || /\.(com|br|io)\b/i.test(t);
    const linhasOcr = linhas.map((l) => ({ texto: l.texto, x: l.x, y: l.y, w: l.w, h: l.h, conf: l.conf ?? null }));
    if (!temGeo) {
      const raw = linhas.map((l) => l.texto).join('\n');
      return {
        headline: { raw, clean: umaLinha(raw), fonte: fonte || null, confianca: confMedia(linhas), status: 'revisao', motivo: 'OCR sem posição/tamanho do texto: não dá para separar headline de outros textos', timestamp: null },
        secundario: [], linhasOcr,
      };
    }
    const cand = linhas.filter((l) => !ehId(l.texto));
    const secundario = linhas.filter((l) => ehId(l.texto)).map((l) => ({ texto: l.texto, tipo: 'identificacao', conf: l.conf ?? null }));
    if (!cand.length) return { ...vazio('ausente', 'só há @ ou links na imagem'), secundario, linhasOcr };
    // grupo principal: as linhas de letra maior, vizinhas da maior de todas
    const hmax = Math.max(...cand.map((l) => l.h));
    const grandes = cand.filter((l) => l.h >= hmax * 0.72).sort((a, b) => a.y - b.y);
    const ref = grandes.find((l) => l.h === hmax);
    const grupo = [ref];
    const vizinha = (a, b) => Math.abs((b.y) - (a.y + a.h)) <= hmax * 1.6 || Math.abs(a.y - (b.y + b.h)) <= hmax * 1.6;
    let mudou = true;
    while (mudou) {
      mudou = false;
      for (const l of grandes) if (!grupo.includes(l) && grupo.some((g) => vizinha(g, l))) { grupo.push(l); mudou = true; }
    }
    grupo.sort((a, b) => a.y - b.y || a.x - b.x);
    const outros = cand.filter((l) => !grupo.includes(l));
    const raw = grupo.map((l) => l.texto).join('\n');
    const clean = limparHeadline(raw);
    const nPal = palavras(clean).length;
    const rel = hmax / H;
    const cy = (Math.min(...grupo.map((l) => l.y)) + Math.max(...grupo.map((l) => l.y + l.h))) / 2 / H;
    const conf = confMedia(grupo);
    const ultima = (palavras(clean).pop() || '').toLowerCase().replace(/[^\p{L}]/gu, '');
    // texto pequeno, curto e na parte de baixo, sem nada maior: parece legenda da fala (subtítulo), não headline
    const pareceLegendaFala = rel < 0.038 && nPal <= 8 && cy > 0.55 && grupo.length <= 2;
    const fragmento = CONECTIVOS.has(ultima) && !/[.!?:…]$/.test(clean);
    let status, motivo = null;
    if (pareceLegendaFala) { status = 'revisao'; motivo = 'texto pequeno na parte de baixo: pode ser legenda da fala, não headline'; }
    else if (conf != null && conf < 0.5) { status = 'revisao'; motivo = 'confiança baixa do OCR'; }
    else if (nPal < 3) { status = 'parcial'; motivo = 'headline muito curta (menos de 3 palavras)'; }
    else if (fragmento) { status = 'parcial'; motivo = `termina em "${ultima}": parece frase cortada`; }
    else if (conf != null && conf < 0.75) { status = 'parcial'; motivo = 'confiança média do OCR'; }
    else status = 'completa';
    for (const l of outros) {
      const lrel = l.h / H, lcy = (l.y + l.h / 2) / H;
      const tipo = lrel < 0.038 && lcy > 0.55 && palavras(l.texto).length <= 10 ? 'legenda_fala_provavel' : 'texto_secundario';
      secundario.push({ texto: l.texto, tipo, conf: l.conf ?? null });
    }
    return {
      headline: { raw, clean, fonte: fonte || null, confianca: conf == null ? null : Math.round(conf * 100) / 100, status, motivo, timestamp: null, nLinhas: grupo.length, tamanhoRelativo: Math.round(rel * 1000) / 1000, posicaoVertical: Math.round(cy * 100) / 100, largura: W, altura: H },
      secundario, linhasOcr,
    };
  }
  function confMedia(ls) {
    const cs = ls.map((l) => l.conf).filter((c) => typeof c === 'number');
    return cs.length ? cs.reduce((a, b) => a + b, 0) / cs.length : null;
  }
  // normaliza espaços e quebras sem "corrigir" palavras (a versão original fica em raw)
  function limparHeadline(raw) {
    return umaLinha(String(raw || '').replace(/\s*\n\s*/g, ' '))
      .replace(/\s+([,.!?;:…])/g, '$1')
      .replace(/([(“])\s+/g, '$1');
  }

  // ---------- 1b. ajuste pelo perfil: o mesmo estilo de texto curto em muitas capas é legenda da fala ----------
  // (ex.: capas que são quadros do vídeo com a legenda amarela da fala sempre no mesmo lugar)
  function reclassificarPorPerfil(regs) {
    const porPerfil = {};
    regs.forEach((r) => { (porPerfil[r.perfil] = porPerfil[r.perfil] || []).push(r); });
    let marcados = 0;
    for (const lista of Object.values(porPerfil)) {
      const comGeo = lista.filter((r) => r.headline && r.headline.raw && r.headline.tamanhoRelativo && r.headline.posicaoVertical != null);
      if (comGeo.length < 8) continue;
      const curtos = comGeo.filter((r) => (r.headline.nLinhas || 1) <= 2 && palavras(r.headline.clean).length <= 8);
      if (curtos.length / comGeo.length < 0.5) continue;
      const mRel = mediana(curtos.map((r) => r.headline.tamanhoRelativo));
      const mCy = mediana(curtos.map((r) => r.headline.posicaoVertical));
      const pct = Math.round((curtos.length / comGeo.length) * 100);
      for (const r of curtos) {
        const h = r.headline;
        if (Math.abs(h.tamanhoRelativo - mRel) <= mRel * 0.35 && Math.abs(h.posicaoVertical - mCy) <= 0.15) {
          h.provavelLegendaFala = true;
          if (h.status !== 'ausente' && h.status !== 'falhou') {
            h.status = 'revisao';
            h.motivo = `provável legenda da fala: ${pct}% das capas deste perfil têm texto curto no mesmo tamanho e posição (quadro do vídeo, não headline desenhada)`;
            marcados++;
          }
        }
      }
    }
    return marcados;
  }

  // ---------- 2. desempenho relativo (fórmula documentada) ----------
  const FORMULA = 'desempenho = métrica do post ÷ mediana dessa métrica entre os posts do mesmo perfil e do mesmo grupo coletados juntos (vídeos: views se ao menos 3 vídeos têm views, senão curtidas; carrosséis: curtidas dos carrosséis se houver ao menos 3, senão curtidas de todos os posts). Posts sem a métrica ficam sem desempenho (não contam como zero) e não entram na mediana.';
  function calcularDesempenho(lista) {
    const ehC = (v) => v.tipo === 'carrossel';
    const vids = lista.filter((v) => !ehC(v)), carrs = lista.filter(ehC);
    const comViews = vids.filter((v) => v.views > 0);
    const usarViews = comViews.length >= 3;
    const baseV = usarViews ? 'views' : 'curtidas';
    const medV = mediana(vids.map((v) => (usarViews ? v.views : v.curtidas)));
    const nV = vids.filter((v) => (usarViews ? v.views : v.curtidas) > 0).length;
    const carrComCurt = carrs.filter((v) => v.curtidas > 0);
    const medC = carrComCurt.length >= 3 ? mediana(carrs.map((v) => v.curtidas)) : mediana(lista.map((v) => v.curtidas));
    const nC = carrComCurt.length >= 3 ? carrComCurt.length : lista.filter((v) => v.curtidas > 0).length;
    const grupoC = carrComCurt.length >= 3 ? 'carrosséis do perfil' : 'todos os posts do perfil';
    for (const v of lista) {
      let val = null, med = null, base = null, n = null, grupo = null;
      if (!ehC(v)) { val = usarViews ? v.views : v.curtidas; med = medV; base = baseV; n = nV; grupo = 'vídeos do perfil'; }
      else { val = v.curtidas; med = medC; base = 'curtidas'; n = nC; grupo = grupoC; }
      v.desemp = val > 0 && med ? { x: Math.round((val / med) * 10) / 10, base, valor: val, mediana: Math.round(med * 10) / 10, n, grupo, calculadoEm: new Date().toISOString() } : null;
    }
    return { medViews: usarViews ? medV : null, medCurtV: usarViews ? mediana(vids.map((v) => v.curtidas)) : medV, medCurtC: medC, formula: FORMULA };
  }

  // ---------- 3. categorias de headline (regras; não é o dado original) ----------
  const REGRAS = [
    ['lista_numerada', /^\s*(top\s*)?\d+\s+[\p{L}]/iu],
    ['curiosidade', /\b(ningu[ée]m|segredo|voc[êe] n[ãa]o sabia|por tr[áa]s|o que acontece|nobody|secret|you didn'?t know|what happens)\b/iu],
    ['alerta', /\b(pare de|cuidado|nunca|evite|n[ãa]o fa[çc]a|aten[çc][ãa]o|perigo|stop|never|avoid|warning|don'?t)\b/iu],
    ['contraste', /(\bvs\.?\b|\bversus\b|\bmas\b|\benquanto\b|\bem vez de\b|\bao inv[ée]s\b|\bbut\b|\binstead\b|\bwhile\b)/iu],
    ['historia', /(\b(19|20)\d{2}\b|\bhist[óo]ria\b|\baconteceu\b|\bquando (ele|ela|eu)\b|\bthe day\b|\bstory\b)/iu],
    ['erro_comum', /\b(erro|erros|errado|erram|errando|mistake|mistakes|wrong)\b/iu],
    ['descoberta', /\b(descobri|descobriu|percebi|entendi|entendeu|aprendi|found out|realized|discovered|learned)\b/iu],
    ['pergunta', /(\?|^\s*(por que|porque|como|o que|qual|quem|quanto|why|how|what|who|which)\b)/iu],
    ['mecanismo', /\b(como funciona|o motivo|a raz[ãa]o|por que (isso|o|a)|explica|how .* works|the reason)\b/iu],
    ['comportamento', /\b(pessoas que|quem |gente que|psicologia|comportamento|people who|psychology)\b/iu],
    ['opiniao', /\b(eu acho|minha opini[ãa]o|opini[ãa]o impopular|sendo sincer|unpopular opinion|i think|honestly)\b/iu],
    ['comparacao', /(\bvs\.?\b|\bversus\b|\bmelhor que\b|\bpior que\b|\bbetter than\b|\bworse than\b|\bcompared\b)/iu],
    ['antes_depois', /\b(antes|depois|before|after)\b/iu],
    ['promessa_aprendizado', /\b(aprenda|como fazer|passo a passo|guia|tutorial|dica|dicas|how to|learn|tips)\b/iu],
    ['quebra_expectativa', /\b(na verdade|ao contr[áa]rio|n[ãa]o [ée] o que|parece|actually|not what|turns out)\b/iu],
  ];
  function categoriasHeadline(texto) {
    const t = umaLinha(texto);
    if (!t) return null;
    const lista = REGRAS.filter(([, re]) => re.test(t)).map(([nome]) => nome);
    const ps = palavras(t);
    const caps = ps.filter((w) => w.length >= 3 && w === w.toUpperCase() && /\p{Lu}/u.test(w));
    return {
      fonte: 'regras_v1',
      lista,
      tracos: {
        palavras: ps.length, caracteres: t.length,
        temNumero: /\d/.test(t), pergunta: /\?/.test(t),
        enfaseMaiusculas: caps.length > 0 && caps.length < ps.length ? caps : [],
        tudoMaiusculo: ps.length > 0 && caps.length === ps.length,
        nomeProprio: /(?:^|\s)\S+\s+([A-ZÁÉÍÓÚÂÊÔÃÕ][a-záéíóúâêôãõç]{2,})/.test(t),
      },
    };
  }

  // ---------- 4. registro v2 e migração dos dados antigos ----------
  function migrarRegistro(r) {
    if (!r || r.v === 2) return r;
    const h = r.headline || '';
    return {
      v: 2, codigo: r.codigo, perfil: r.perfil, tipo: r.tipo || 'video',
      link: `https://www.instagram.com/${r.tipo === 'carrossel' ? 'p' : 'reel'}/${r.codigo}/`,
      publicado: r.data ? new Date(r.data * 1000).toISOString() : null,
      coletadoEm: r.em ? new Date(r.em).toISOString() : null, duracao: r.duracao || null,
      headline: { raw: h || null, clean: h || null, fonte: 'ocr_capa_v1', confianca: null, status: h ? 'revisao' : 'ausente', motivo: 'coletado na versão antiga, que juntava todos os textos da capa', timestamp: null },
      secundario: [],
      legenda: { texto: r.legenda || '', status: r.legenda ? 'completa' : 'vazia', fonte: 'dados_do_instagram' },
      capa: { status: 'desconhecido', origem: null, erro: null },
      metricas: { views: r.views ?? null, curtidas: r.curtidas ?? null, comentarios: r.comentarios ?? null, compartilhamentos: null, salvamentos: null },
      desemp: r.desemp || null,
      categorias: categoriasHeadline(h),
      avisos: ['migrado da versão antiga do banco'],
    };
  }

  // ---------- 5. qualidade ----------
  function relatorioQualidade(regs, extra) {
    const n = regs.length;
    const conta = (f) => regs.filter(f).length;
    const pct = (k) => (n ? Math.round((k / n) * 1000) / 10 : 0);
    const st = (s) => conta((r) => r.headline && r.headline.status === s);
    const codigos = regs.map((r) => r.codigo);
    const dup = codigos.filter((c, i) => codigos.indexOf(c) !== i);
    const ind = {
      posts_encontrados: (extra && extra.encontrados) ?? n,
      posts_processados: n,
      headlines_completas: st('completa'),
      headlines_parciais: st('parcial'),
      headlines_revisao: st('revisao'),
      headlines_ausentes: st('ausente'),
      headlines_falha_ocr: st('falhou'),
      headlines_curtas: conta((r) => r.headline && r.headline.clean && palavras(r.headline.clean).length < 3),
      legendas_completas: conta((r) => r.legenda && r.legenda.status === 'completa'),
      legendas_vazias_no_post: conta((r) => r.legenda && r.legenda.status === 'vazia'),
      legendas_indisponiveis: conta((r) => !r.legenda || r.legenda.status === 'indisponivel'),
      capas_disponiveis: conta((r) => r.capa && r.capa.status === 'ok'),
      capas_faltando: conta((r) => !r.capa || r.capa.status !== 'ok'),
      transcricoes_disponiveis: conta((r) => r.transcricao && r.transcricao.status === 'disponivel'),
      com_views: conta((r) => r.metricas && r.metricas.views > 0),
      com_curtidas: conta((r) => r.metricas && r.metricas.curtidas > 0),
      sem_desempenho: conta((r) => !r.desemp),
      sem_link: conta((r) => !r.link),
      duplicados: dup.length,
      posts_com_erros: conta((r) => (r.erros || []).length > 0),
    };
    const cobertura = {
      headline_completa_pct: pct(ind.headlines_completas), headline_qualquer_pct: pct(n - ind.headlines_ausentes - ind.headlines_falha_ocr),
      legenda_pct: pct(ind.legendas_completas), capa_pct: pct(ind.capas_disponiveis), views_pct: pct(ind.com_views), curtidas_pct: pct(ind.com_curtidas),
    };
    const motivosCapa = {};
    regs.forEach((r) => { if (r.capa && r.capa.status !== 'ok') { const m = r.capa.erro || r.capa.status || 'desconhecido'; motivosCapa[m] = (motivosCapa[m] || 0) + 1; } });
    const avisos = [];
    if (ind.capas_faltando) avisos.push(`${ind.capas_faltando} posts sem capa salva (motivos: ${Object.entries(motivosCapa).map(([k, v]) => `${k}: ${v}`).join('; ')})`);
    if (ind.headlines_revisao) avisos.push(`${ind.headlines_revisao} headlines precisam de revisão (podem ser legenda da fala ou OCR com baixa confiança)`);
    if (n && ind.com_views === 0) avisos.push('nenhum post com views: o desempenho usou curtidas');
    if (ind.duplicados) avisos.push(`${ind.duplicados} códigos duplicados`);
    return { gerado_em: new Date().toISOString(), indicadores: ind, cobertura, motivos_capa_faltando: motivosCapa, avisos, completo: avisos.length === 0 };
  }

  // ---------- 6. exportações ----------
  const csvCel = (v) => {
    if (v == null) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    const g = /^[=+\-@]/.test(s) ? "'" + s : s;
    return /[",\n\r;]/.test(g) ? '"' + g.replace(/"/g, '""') + '"' : g;
  };
  const COLUNAS = ['ordem', 'codigo', 'perfil', 'link', 'tipo', 'publicado', 'coletado_em', 'headline_raw', 'headline_clean', 'headline_status', 'headline_fonte', 'headline_confianca', 'headline_motivo', 'texto_secundario', 'legenda_status', 'legenda', 'views', 'curtidas', 'comentarios', 'compartilhamentos', 'desempenho_x', 'desempenho_base', 'desempenho_mediana', 'desempenho_n', 'capa_status', 'capa_origem', 'capa_arquivo', 'categorias', 'avisos'];
  function linhaCsv(r, i) {
    const d = r.desemp || {}, m = r.metricas || {}, h = r.headline || {};
    return [i + 1, r.codigo, r.perfil, r.link, r.tipo, r.publicado, r.coletadoEm, h.raw, h.clean, h.status, h.fonte, h.confianca, h.motivo,
      (r.secundario || []).map((s) => `[${s.tipo}] ${s.texto}`).join(' | '), r.legenda && r.legenda.status, r.legenda && r.legenda.texto,
      m.views, m.curtidas, m.comentarios, m.compartilhamentos, d.x, d.base, d.mediana, d.n,
      r.capa && r.capa.status, r.capa && r.capa.origem, r.capa && r.capa.arquivo,
      r.categorias ? r.categorias.lista.join(' ') : '', (r.avisos || []).join(' | ')].map(csvCel).join(';');
  }
  function csvDe(regs) { return '﻿' + COLUNAS.join(';') + '\n' + regs.map(linhaCsv).join('\n') + '\n'; }

  function mdResumo(regs, q, opc) {
    const o = opc || {};
    const perfis = [...new Set(regs.map((r) => '@' + r.perfil))];
    const ind = q.indicadores, cb = q.cobertura;
    const cel = (t) => umaLinha(t).replace(/\|/g, '/');
    const l = [
      `# Banco de headlines · ${perfis.join(', ')}`,
      `Coletado/exportado em ${new Date().toLocaleString('pt-BR')} · ${regs.length} posts · ordenados por ${o.ordem || 'desempenho relativo (maior primeiro)'}`, '',
      '> Para a IA: são referências de pesquisa, não textos para copiar. "Headline" é o texto escrito na capa (dado extraído por OCR, com status e confiança); "Categorias" vêm de regras automáticas (camada analítica, não é dado original). O desempenho é relativo ao próprio perfil e não prova que a headline causou o resultado. Ao sugerir ideias, crie headlines originais e mantenha separadas: dado original, classificação e sugestão.', '',
      '## Cobertura', '',
      '| Indicador | Resultado |', '|---|---|',
      `| Posts processados | ${ind.posts_processados} |`,
      `| Headlines completas | ${ind.headlines_completas} (${cb.headline_completa_pct}%) |`,
      `| Headlines parciais | ${ind.headlines_parciais} |`,
      `| Headlines para revisão | ${ind.headlines_revisao} |`,
      `| Headlines ausentes (capa sem texto) | ${ind.headlines_ausentes} |`,
      `| Falhas de OCR | ${ind.headlines_falha_ocr} |`,
      `| Legendas completas | ${ind.legendas_completas} (${cb.legenda_pct}%) |`,
      `| Posts sem legenda | ${ind.legendas_vazias_no_post} |`,
      `| Capas salvas | ${ind.capas_disponiveis} (${cb.capa_pct}%) |`,
      `| Posts com views | ${ind.com_views} (${cb.views_pct}%) |`,
      `| Posts com curtidas | ${ind.com_curtidas} (${cb.curtidas_pct}%) |`, '',
    ];
    if (q.avisos.length) l.push('**Avisos:**', ...q.avisos.map((a) => '- ' + a), '');
    l.push('## Como o desempenho foi calculado', FORMULA, '');
    l.push('## Tabela', '', '| # | Headline (capa) | Status | Desemp. | Views | Curtidas | Tipo | Perfil | Capa |', '|---|---|---|---|---|---|---|---|---|');
    regs.forEach((r, i) => {
      const h = r.headline || {}, d = r.desemp, m = r.metricas || {};
      l.push(`| ${i + 1} | ${cel(h.clean) || '—'} | ${h.status || '—'} | ${d ? `${d.x >= 2 ? '🔥 ' : ''}${String(d.x).replace('.', ',')}× ${d.base}` : '—'} | ${m.views ?? '—'} | ${m.curtidas ?? '—'} | ${r.tipo === 'carrossel' ? 'carr.' : 'vídeo'} | @${cel(r.perfil)} | ${r.capa && r.capa.arquivo ? r.capa.arquivo : '—'} |`);
    });
    if (o.mosaicos && o.mosaicos.length) l.push('', `Mosaicos (numerados como na tabela): ${o.mosaicos.join(', ')}`);
    if (o.legendas !== false) {
      l.push('', '## Legendas e textos por post', '');
      regs.forEach((r, i) => {
        const h = r.headline || {};
        l.push(`### ${i + 1}. ${cel(h.clean) || '(sem headline)'} · @${r.perfil}`, r.link || '');
        if (h.raw && h.raw !== h.clean) l.push(`Headline original (OCR): ${cel(h.raw.replace(/\n/g, ' / '))}`);
        if (h.motivo) l.push(`Status da headline: ${h.status} — ${h.motivo}`);
        if ((r.secundario || []).length) l.push('Outros textos na capa: ' + r.secundario.map((s) => `[${s.tipo === 'legenda_fala_provavel' ? 'legenda da fala?' : s.tipo === 'identificacao' ? '@/link' : 'secundário'}] ${cel(s.texto)}`).join(' · '));
        l.push(`Legenda (${r.legenda ? r.legenda.status : 'indisponível'}):`, '', r.legenda && r.legenda.texto ? r.legenda.texto : '_(sem legenda)_', '');
        if (r.transcricao && r.transcricao.texto) l.push('Transcrição do áudio (coletada antes neste app):', '', r.transcricao.texto, '');
      });
    }
    return l.join('\n');
  }


  // ---------- 5b. headline legível a partir do texto bruto do OCR ----------
  // O OCR do fundo do vídeo gera lixo ("E / ' / 4 WN by"). Fica só a maior sequência de palavras de verdade;
  // chamadas tipo "clica aqui pra assistir" saem. O texto bruto continua guardado à parte (texto da capa).
  const CURTAS = new Set(['a', 'e', 'o', 'é', 'à', 'ó', 'y', 'i', 'u', 'de', 'da', 'do', 'em', 'no', 'na', 'os', 'as', 'um', 'se', 'eu', 'tu', 'ou', 'me', 'te', 'já', 'só', 'é', 'pra', 'por', 'que', 'não', 'com', 'mas', 'sem', 'to', 'of', 'in', 'on', 'is', 'it', 'my', 'we', 'he', 'no', 'or', 'be', 'do', 'up', 'so', 'at', 'an', 'if', 'us', 'el', 'la', 'lo', 'en', 'es', 'un', 'tu', 'mi']);
  const ehPalavra = (t) => {
    const w = t.replace(/^[“"'(«]+|[”"')»:;,.!?…]+$/g, '');
    if (!w) return false;
    if (/^\d+([.,]\d+)?(x|%|k|mil)?$/i.test(w)) return true;
    if (!/^[A-Za-zÀ-ÿ'’-]+$/.test(w)) return false;
    const n = w.toLowerCase();
    if (n.length <= 2) return CURTAS.has(n);
    if (!/[aeiouyáéíóúâêôãõàü]/i.test(n)) return false;
    if (/^(.)\1+$/.test(n)) return false;
    const mai = (w.match(/[A-ZÀ-Ý]/g) || []).length;
    return !(mai > 1 && mai < w.length && /[a-zà-ÿ]/.test(w) && !/^[A-ZÀ-Ý][a-zà-ÿ'’-]+$/.test(w));
  };
  function headlineLimpa(raw) {
    if (!raw) return '';
    const linhas = [String(raw).replace(/\s*\n+\s*/g, ' ').trim()].filter(Boolean);
    const runs = [];
    for (const l of linhas) {
      let atual = [];
      const fecha = () => { const pal = atual.filter((t) => ehPalavra(t)); if (pal.length >= 2 && pal.filter((t) => t.replace(/[^A-Za-zÀ-ÿ]/g, '').length >= 3).length >= 2) runs.push(atual.join(' ')); atual = []; };
      for (const t of l.split(/\s+/)) {
        if (ehPalavra(t)) atual.push(t);
        else if (/^[-–—:=|]$/.test(t) && atual.length) { if (/^[-–—:]$/.test(t)) atual.push(t); }
        else fecha();
      }
      fecha();
    }
    const CTA_TRECHO = /\b(segura\w*|clica|clique|toca|toque)\b[^.!?]*?\b(assist\w*|aqui)\b(\s+(em|no)\s+2x\.?)?|\b(pra|para)\b(\s+\S{1,2})?\s+assi\w*(\s+em\s+2x\.?)?|\b(click|tap)\s+here\b(\s+to\s+watch)?|\blink na bio\b|\blink in bio\b/gi;
    return runs.map((r) => r.replace(CTA_TRECHO, ' ').replace(/^[\s\-–—:.]+|[\s\-–—:]+$/g, '').replace(/^(([^\d\s]{1,2})\s+){2,}/, '').replace(/^(e|a|o)\s+(?=\d)/i, '').trim()).filter((r) => r.split(/\s+/).filter((w) => /\p{L}{3,}/u.test(w)).length >= 2).join(' ').replace(/\s+/g, ' ').trim();
  }

  // ---------- 6. lotes: classificação dentro de cada grupamento de posts ----------
  // grupos: top (20 melhores), fora (≥2× fora do top), normal, abaixo (≤0,5×),
  // recente (menos de N dias: ainda crescendo, fora do ranking), sem (sem métrica)
  const GRUPOS = {
    top: { rotulo: '🏆 Top 20', curto: 'Top' },
    fora: { rotulo: '🔥 Fora da curva', curto: 'Fora da curva' },
    normal: { rotulo: 'Normais', curto: 'Normal' },
    abaixo: { rotulo: '📉 Abaixo da curva', curto: 'Abaixo da curva' },
    recente: { rotulo: '⏳ Ainda crescendo', curto: 'Recente' },
    sem: { rotulo: 'Sem números', curto: 'Sem números' },
  };
  const ORDEM_GRUPOS = ['top', 'fora', 'normal', 'abaixo', 'recente', 'sem'];
  function agruparLote(lista, opc) {
    const o = Object.assign({ agora: Date.now() / 1000, dias: 7, top: 20, fora: 2, abaixo: 0.5 }, opc || {});
    const limite = o.agora - o.dias * 86400;
    const recentes = lista.filter((v) => v.data && v.data > limite);
    const antigos = lista.filter((v) => !(v.data && v.data > limite));
    // os recentes recebem o desempenho em relação ao lote todo, só para referência;
    // a mediana que vale para o ranking é a dos posts com 7 dias ou mais
    if (recentes.length) calcularDesempenho(lista);
    const med = calcularDesempenho(antigos.length ? antigos : lista);
    const comX = antigos.filter((v) => v.desemp).sort((a, b) => b.desemp.x - a.desemp.x || (b.data || 0) - (a.data || 0));
    const g = { top: [], fora: [], normal: [], abaixo: [], recente: [], sem: [] };
    comX.forEach((v, k) => {
      v.rank = k + 1;
      const x = v.desemp.x;
      v.grupo = k < o.top ? 'top' : x >= o.fora ? 'fora' : x <= o.abaixo ? 'abaixo' : 'normal';
      g[v.grupo].push(v);
    });
    antigos.filter((v) => !v.desemp).forEach((v) => { v.rank = null; v.grupo = 'sem'; g.sem.push(v); });
    recentes.sort((a, b) => b.data - a.data).forEach((v) => { v.rank = null; v.grupo = 'recente'; g.recente.push(v); });
    g.sem.sort((a, b) => (b.data || 0) - (a.data || 0));
    return { grupos: g, medianas: med, total: lista.length, rankeados: comX.length };
  }
  // posições 1..N do feed (mais recente primeiro) divididas pelos tamanhos dos lotes
  function dividirLotes(lista, tamanhos) {
    const ord = lista.slice().sort((a, b) => (b.data || 0) - (a.data || 0));
    const lotes = [];
    let i = 0;
    (tamanhos || []).forEach((t, k) => {
      if (i >= ord.length) return;
      const fatia = ord.slice(i, i + t);
      fatia.forEach((v) => { v.lote = k + 1; });
      lotes.push({ n: k + 1, ini: i + 1, fim: i + fatia.length, itens: fatia });
      i += fatia.length;
    });
    if (i < ord.length) {
      const resto = ord.slice(i);
      const n = lotes.length + 1;
      resto.forEach((v) => { v.lote = n; });
      lotes.push({ n, ini: i + 1, fim: ord.length, itens: resto });
    }
    return lotes;
  }

  // ---------- 7. arquivo bruto: nada é cortado, resumido, traduzido ou reescrito ----------
  const n0 = (x) => (x == null ? '' : Number(x).toLocaleString('pt-BR'));
  const tempo = (t) => { const x = Math.max(0, Math.floor(t || 0)); return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`; };
  const dataBR = (ts) => (ts ? new Date(ts * 1000).toLocaleDateString('pt-BR') : '');
  // bloco que preserva o texto exatamente (quebras de linha, espaços, emojis)
  function cru(t) {
    const txt = String(t == null ? '' : t);
    let cerca = '~~~~';
    while (txt.includes(cerca)) cerca += '~';
    return `${cerca}text\n${txt}\n${cerca}`;
  }
  const linkDe = (v) => (v.codigo ? `https://www.instagram.com/${v.tipo === 'carrossel' ? 'p' : 'reel'}/${v.codigo}/` : '');
  function falaBruta(v) {
    if (v.trechos && v.trechos.length && v.trechos[0].ini != null) return v.trechos.map((x) => `[${tempo(x.ini)}] ${x.texto}`).join('\n');
    return v.transcricao || '';
  }
  function mdBrutos(c) {
    const o = Object.assign({ headline: true, legenda: true, transcricao: true, metricas: true }, c.opcoes || {});
    const p = c.perfil || {};
    const itens = c.itens || [];
    const l = [
      `# Dados brutos · @${p.nome || ''}`,
      `Gerado em ${new Date(c.geradoEm || Date.now()).toLocaleString('pt-BR')} · ${itens.length} post${itens.length === 1 ? '' : 's'}${c.lote ? ` · lote ${c.lote}` : ''}`, '',
      '> Arquivo bruto: headlines, legendas e transcrições estão exatamente como foram coletadas, no idioma original. Nada foi resumido, traduzido, cortado ou reescrito. Interpretações da IA, quando pedidas, ficam em outro arquivo (relatorio-ia.md). As capas estão nos mosaicos capas/capas-NN.jpg (21 por arquivo, capa inteira), com o número #N de cada post embaixo da capa.', '',
    ];
    if (c.parcial) l.push('> Entrega parcial: transcrições, legendas e métricas. Os textos das capas, as capas e os prints vêm no pacote completo, quando terminarem.', '');
    if (o.metricas && c.medianas) {
      const m = c.medianas;
      l.push('## Base do desempenho', `Fórmula: ${FORMULA}`, '');
      const ms = [m.medViews ? `views dos vídeos: ${n0(Math.round(m.medViews))}` : '', m.medCurtV ? `curtidas dos vídeos: ${n0(Math.round(m.medCurtV))}` : '', m.medCurtC ? `curtidas dos carrosséis: ${n0(Math.round(m.medCurtC))}` : ''].filter(Boolean);
      if (ms.length) l.push('Medianas: ' + ms.join(' · '), '');
      l.push('Grupos: 🏆 Top 20 = 20 maiores desempenhos · 🔥 Fora da curva = 2× ou mais fora do Top 20 · Normais · 📉 Abaixo da curva = 0,5× ou menos · ⏳ Ainda crescendo = menos de 7 dias (fora do ranking).', '');
    }
    l.push('---', '');
    itens.forEach((v, i) => {
      const num = v.num || i + 1;
      const ehC = v.tipo === 'carrossel';
      const gr = v.grupo && GRUPOS[v.grupo] ? GRUPOS[v.grupo].rotulo : '';
      l.push(`## #${num}${gr ? ` · ${gr}` : ''}${v.rank ? ` · posição ${v.rank}` : ''}${v.desemp ? ` · ${String(v.desemp.x).replace('.', ',')}×` : ''}`);
      l.push(`Link: ${linkDe(v)}  `);
      l.push(`Tipo: ${ehC ? `carrossel${v.nPaginas ? ` · ${v.nPaginas} páginas` : ''}` : 'vídeo'}${v.data ? ` · publicado em ${dataBR(v.data)}` : ''}${!ehC && v.duracao ? ` · duração ${tempo(v.duracao)}` : ''}  `);
      if (o.metricas) {
        const met = [v.views != null ? `views ${n0(v.views)}` : ehC ? '' : 'views (não informado)', v.curtidas != null ? `curtidas ${n0(v.curtidas)}` : 'curtidas (não informado)', v.comentarios != null ? `comentários ${n0(v.comentarios)}` : '', v.compartilhamentos != null ? `compartilhamentos ${n0(v.compartilhamentos)}` : ''].filter(Boolean);
        l.push(`Métricas: ${met.join(' · ')}  `);
        if (v.desemp) l.push(`Desempenho: ${String(v.desemp.x).replace('.', ',')}× = ${n0(v.desemp.valor)} ${v.desemp.base} ÷ mediana ${n0(v.desemp.mediana)} (${v.desemp.grupo}, n=${v.desemp.n})  `);
        if (v.audio) l.push(`Áudio: ${v.audio}  `);
        if (v.coautores) l.push(`Coautores: ${v.coautores}  `);
      }
      l.push('');
      if (o.headline) {
        if (ehC) {
          l.push('### Texto das páginas (OCR, completo)');
          const pags = v.paginas || [];
          if (!pags.length) l.push('(páginas não coletadas)');
          pags.forEach((pg, k) => { l.push(`#### Página ${k + 1}`, pg.texto ? cru(pg.texto) : (v.semOcr ? '(texto não lido: modo só imagens; veja a imagem da página)' : '(sem texto lido nesta página)')); });
          l.push('');
        } else {
          const hl = v.headline || headlineLimpa(v.capaTexto);
          l.push(`### Headline: ${hl || '(não identificada)'}`, '');
          l.push('Texto da capa (OCR bruto, completo):', v.capaTexto ? cru(v.capaTexto) : (v.capaColetada === false ? '(capa não coletada)' : '(nenhum texto lido na capa)'), '');
        }
      }
      if (o.legenda) l.push('### Legenda (integral)', v.descricao ? cru(v.descricao) : '(post sem legenda)', '');
      if (o.transcricao && !ehC) {
        const f = falaBruta(v);
        l.push('### Transcrição (integral)', f ? cru(f) : (v.pulouFala ? '(transcrição não pedida neste download)' : '(nenhuma fala detectada)'), '');
      }
      if (v.imagens && v.imagens.length) l.push('### Imagens', v.imagens.map((a) => `- ${a}`).join('\n'), '');
      l.push('---', '');
    });
    return l.join('\n');
  }
  const celCsv = (x) => { let t = x == null ? '' : String(x); if (/^[=+\-@]/.test(t)) t = "'" + t; return /[",\n\r;]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const COL_POSTS = ['num', 'perfil', 'headline', 'codigo', 'link', 'tipo', 'grupo', 'posicao', 'lote', 'data', 'duracao_s', 'views', 'curtidas', 'comentarios', 'compartilhamentos', 'desempenho_x', 'desempenho_base', 'mediana', 'legenda', 'transcricao', 'texto_capa_ocr_bruto'];
  function csvPosts(itens, opc) {
    const o = Object.assign({ headline: true, legenda: true, transcricao: true }, opc || {});
    const linhas = itens.map((v, i) => [
      v.num || i + 1, v.perfil || '', o.headline ? (v.headline || headlineLimpa(v.tipo === 'carrossel' ? ((v.paginas || [])[0] || {}).texto : v.capaTexto)) : '', v.codigo, linkDe(v), v.tipo, v.grupo || '', v.rank || '', v.lote || '', v.data ? new Date(v.data * 1000).toISOString().slice(0, 10) : '', v.duracao ? Math.round(v.duracao) : '',
      v.views ?? '', v.curtidas ?? '', v.comentarios ?? '', v.compartilhamentos ?? '', v.desemp ? v.desemp.x : '', v.desemp ? v.desemp.base : '', v.desemp ? v.desemp.mediana : '',
      o.legenda ? v.descricao || '' : '', o.transcricao && v.tipo !== 'carrossel' ? falaBruta(v) : '',
      o.headline ? (v.tipo === 'carrossel' ? (v.paginas || []).map((p, k) => `[p.${k + 1}] ${p.texto || ''}`).join('\n') : v.capaTexto || '') : '',
    ].map(celCsv).join(';'));
    return '\uFEFF' + COL_POSTS.join(';') + '\n' + linhas.join('\n') + '\n';
  }

  // ---------- carrosséis: texto de cada página separado pelo tamanho da letra ----------
  // titulo = letra bem maior que a média da página · sub = um pouco maior · texto = corpo · pequeno = notas, créditos · id = @ e links
  // Nenhuma linha é descartada: todas as linhas do OCR vão para algum nível, na ordem em que aparecem.
  const NIVEIS = { titulo: 'Título', sub: 'Subtítulo', texto: 'Texto', pequeno: 'Letra pequena', id: '@ / link' };
  // linha que o OCR tirou de foto ou desenho: poucas palavras de verdade ("= | ) FE", "NN ——— ssS,"). Fica no texto bruto, sai da leitura organizada.
  function ehRuido(t) {
    const tk = String(t || '').split(/\s+/).filter(Boolean);
    if (!tk.length) return true;
    const boa = (w) => { const x = w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''); return /^\d+([.,:%x]\d*)?%?$/.test(x) || /^[aeoéàyiAEOÉÀYI]$/.test(x) || (/^[\p{L}]{2,}(-[\p{L}]{2,})*$/u.test(x) && /[aeiouáéíóúâêôãõàyAEIOUÁÉÍÓÚÂÊÔÃÕÀY]/.test(x) && (x.length > 2 || /^(é|e|o|a|os|as|um|de|da|do|em|no|na|se|eu|tu|ou|ai|aí|já|lá|só|me|te|nos|vc|ok|is|it|in|on|to|of|an|at|by|be|we|my|me|no|so|up|us|or|do)$/i.test(x)) && !/[a-z][A-Z]{2,}/.test(x)); };
    const n = tk.filter(boa).length, longas = tk.filter((w) => /[\p{L}]{3,}/u.test(w) && boa(w)).length;
    return n / tk.length < 0.6 || longas < 1;
  }
  function hierarquiaPagina(ocr) {
    const linhas = ((ocr && ocr.linhas) || []).map((l) => ({ ...l, texto: String(l.texto || '').replace(/\s+/g, ' ').trim() })).filter((l) => l.texto);
    if (!linhas.length) return { texto: '', estrutura: [] };
    const bruto = linhas.map((l) => l.texto).join('\n');
    const geo = linhas.every((l) => typeof l.h === 'number' && l.h > 0 && typeof l.y === 'number');
    if (!geo) return { texto: bruto, estrutura: [{ n: 'texto', t: bruto }] };
    const ord = linhas.slice().sort((a, b) => (Math.abs(a.y - b.y) < Math.min(a.h, b.h) * 0.5 ? (a.x || 0) - (b.x || 0) : a.y - b.y));
    // altura "normal" da página: mediana ponderada pela quantidade de letras
    const pesos = [];
    ord.forEach((l) => { const n = Math.max(1, l.texto.length); for (let i = 0; i < n; i++) pesos.push(l.h); });
    pesos.sort((a, b) => a - b);
    const hm = pesos[Math.floor(pesos.length / 2)] || 1;
    const ehId = (t) => /^@[\w.]+$/.test(t) || /^(www\.|https?:)/i.test(t) || /^[\w.-]+\.(com|br|io|co)(\/\S*)?$/i.test(t);
    const nivel = (l) => (ehId(l.texto) ? 'id' : l.h >= hm * 1.45 ? 'titulo' : l.h >= hm * 1.15 ? 'sub' : l.h <= hm * 0.72 ? 'pequeno' : 'texto');
    const est = [];
    let ant = null;
    for (const l of ord) {
      const n = ehRuido(l.texto) && !ehId(l.texto) ? 'ruido' : nivel(l);
      const ult = est[est.length - 1];
      const perto = ant && (l.y - (ant.y + ant.h)) < Math.max(l.h, ant.h) * 1.3;
      if (ult && ult.n === n && perto) ult.t += (n === 'titulo' || n === 'sub' ? ' ' : '\n') + l.texto;
      else est.push({ n, t: l.texto });
      ant = l;
    }
    return { texto: bruto, estrutura: est };
  }
  const tituloDaPagina = (p) => { const e = ((p && p.estrutura) || []).filter((x) => x.n !== 'ruido' && !ehRuido(x.t)); const t = e.find((x) => x.n === 'titulo') || e.find((x) => x.n === 'sub') || e.find((x) => x.n === 'texto'); return t ? t.t.replace(/\s+/g, ' ').trim() : String((p && p.texto) || '').split('\n')[0] || ''; };
  const nPal = (t) => (String(t || '').match(/[\p{L}\p{N}]+/gu) || []).length;

  // um .md com todos os carrosséis: ranking, padrões medidos (sem IA) e o texto de cada página
  const familia = (hex) => {
    const r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (l < 0.14) return 'preto'; if (l > 0.9) return 'branco'; if (d < 0.12) return l < 0.5 ? 'cinza escuro' : 'cinza claro';
    let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h = (h * 60 + 360) % 360;
    return h < 15 || h >= 345 ? 'vermelho' : h < 40 ? 'laranja' : h < 65 ? 'amarelo' : h < 160 ? 'verde' : h < 200 ? 'ciano' : h < 255 ? 'azul' : h < 290 ? 'roxo' : 'rosa';
  };
  const descVisual = (vi) => [
    vi.cores && vi.cores.length ? 'cores ' + vi.cores.map((c) => `${c.hex} (${familia(c.hex)}, ${c.pct}%)`).join(', ') : '',
    vi.brilho != null ? `brilho ${vi.brilho}/100` : '', vi.saturacao != null ? `saturação ${vi.saturacao}/100` : '',
    vi.textoArea != null ? `texto ocupa ${vi.textoArea}% da página` : '', vi.tituloPos ? `letra maior no ${vi.tituloPos}` : '',
  ].filter(Boolean).join(' · ');
  function mdCarrosseis(o) {
    const nome = (o.perfil && o.perfil.nome) || '';
    const its = (o.itens || []).filter((v) => v.tipo === 'carrossel');
    const L = [];
    const num = (x) => (x == null ? '-' : Number(x).toLocaleString('pt-BR'));
    const dia = (s) => (s ? new Date(s * 1000).toISOString().slice(0, 10) : '-');
    L.push(`# Carrosséis de @${nome}`, '', `${its.length} carrosséis · gerado em ${new Date(o.geradoEm || Date.now()).toLocaleString('pt-BR')}`, '');
    L.push('Como ler: o texto de cada página foi separado pelo **tamanho da letra** (Título > Subtítulo > Texto > Letra pequena). É só o OCR reorganizado: nenhuma linha foi cortada, resumida ou reescrita. Desempenho = curtidas ÷ mediana de curtidas dos carrosséis do perfil.', '');
    const com = its.filter((v) => v.curtidas != null);
    const med = (() => { const a = com.map((v) => v.curtidas).sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : null; })();
    const xDe = (v) => (v.desemp && v.desemp.x != null ? v.desemp.x : med && v.curtidas != null ? Math.round((v.curtidas / med) * 100) / 100 : null);
    const rank = its.slice().sort((a, b) => (xDe(b) ?? -1) - (xDe(a) ?? -1));
    // ---- ranking dos ganchos (página 1) ----
    L.push('## Ganchos (título da página 1), do melhor para o pior', '', '| # | Desempenho | Curtidas | Coment. | Págs | Data | Gancho |', '|---|---|---|---|---|---|---|');
    rank.forEach((v) => L.push(`| ${v.num || ''} | ${xDe(v) != null ? xDe(v) + 'x' : '-'} | ${num(v.curtidas)} | ${num(v.comentarios)} | ${v.nPaginas || (v.paginas || []).length || '-'} | ${dia(v.data)} | ${String(tituloDaPagina((v.paginas || [])[0]) || (v.semOcr ? '(texto não lido)' : '(sem texto)')).replace(/\|/g, '/').slice(0, 160)} |`));
    L.push('');
    // ---- padrões medidos ----
    const faixa = (n) => (n <= 3 ? '1–3' : n <= 6 ? '4–6' : n <= 9 ? '7–9' : '10+');
    const grupos = {};
    rank.forEach((v) => { const n = v.nPaginas || (v.paginas || []).length || 0; if (!n || xDe(v) == null) return; const k = faixa(n); (grupos[k] = grupos[k] || []).push(xDe(v)); });
    const mediana = (a) => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : null; };
    if (Object.keys(grupos).length) {
      L.push('## Padrões medidos (sem IA)', '', '**Quantidade de páginas × desempenho**', '', '| Páginas | Carrosséis | Desempenho mediano |', '|---|---|---|');
      ['1–3', '4–6', '7–9', '10+'].forEach((k) => { if (grupos[k]) L.push(`| ${k} | ${grupos[k].length} | ${mediana(grupos[k])}x |`); });
      L.push('');
      const pal = (v) => nPal(tituloDaPagina((v.paginas || [])[0]));
      const ok = rank.filter((v) => xDe(v) != null && pal(v));
      if (ok.length >= 6) {
        const t = Math.max(3, Math.floor(ok.length / 4));
        const top = ok.slice(0, t), fim = ok.slice(-t);
        const mp = (a) => Math.round((a.reduce((s, v) => s + pal(v), 0) / a.length) * 10) / 10;
        const mt = (a) => Math.round((a.reduce((s, v) => s + (v.paginas || []).reduce((q, p) => q + nPal(p.texto), 0) / Math.max(1, (v.paginas || []).length), 0) / a.length));
        const num1 = (a) => Math.round((a.filter((v) => /^\s*\d/.test(tituloDaPagina((v.paginas || [])[0]))).length / a.length) * 100);
        const perg = (a) => Math.round((a.filter((v) => /\?/.test(tituloDaPagina((v.paginas || [])[0]))).length / a.length) * 100);
        L.push(`**${t} melhores × ${t} piores**`, '', '| Medida | Melhores | Piores |', '|---|---|---|',
          `| Palavras no gancho | ${mp(top)} | ${mp(fim)} |`, `| Palavras por página | ${mt(top)} | ${mt(fim)} |`,
          `| Gancho começa com número | ${num1(top)}% | ${num1(fim)}% |`, `| Gancho é pergunta | ${perg(top)}% | ${perg(fim)}% |`,
          `| Páginas (mediana) | ${mediana(top.map((v) => v.nPaginas || (v.paginas || []).length))} | ${mediana(fim.map((v) => v.nPaginas || (v.paginas || []).length))} |`, '');
        // visual da capa (página 1), medido na imagem
        const vis = (v) => ((v.paginas || [])[0] || {}).visual;
        const mv = (a, k) => { const x = a.map(vis).filter((q) => q && q[k] != null).map((q) => q[k]); return x.length ? Math.round(x.reduce((p, q) => p + q, 0) / x.length) : '-'; };
        const freq = (a, f) => { const c = {}; a.map(vis).filter(Boolean).forEach((q) => { const k = f(q); if (k) c[k] = (c[k] || 0) + 1; }); return Object.entries(c).sort((x, y) => y[1] - x[1]).slice(0, 2).map(([k, n]) => `${k} (${n})`).join(', ') || '-'; };
        if (top.concat(fim).some(vis)) {
          L.push(`**Visual da capa: ${t} melhores × ${t} piores** (medido na imagem, sem IA)`, '', '| Medida | Melhores | Piores |', '|---|---|---|',
            `| Brilho médio (0–100) | ${mv(top, 'brilho')} | ${mv(fim, 'brilho')} |`, `| Saturação média (0–100) | ${mv(top, 'saturacao')} | ${mv(fim, 'saturacao')} |`,
            `| Área com texto | ${mv(top, 'textoArea')}% | ${mv(fim, 'textoArea')}% |`,
            `| Onde fica a letra maior | ${freq(top, (q) => q.tituloPos)} | ${freq(fim, (q) => q.tituloPos)} |`,
            `| Cor principal | ${freq(top, (q) => q.cores && q.cores[0] && familia(q.cores[0].hex))} | ${freq(fim, (q) => q.cores && q.cores[0] && familia(q.cores[0].hex))} |`, '');
        }
      }
    }
    // ---- cada carrossel, completo ----
    L.push('## Todos os carrosséis, página por página', '');
    rank.forEach((v) => {
      L.push(`### #${v.num || ''} · ${xDe(v) != null ? xDe(v) + 'x' : 's/ desempenho'} · ${num(v.curtidas)} curtidas · ${num(v.comentarios)} coment. · ${v.nPaginas || (v.paginas || []).length} págs · ${dia(v.data)}`);
      L.push(`Link: https://www.instagram.com/p/${v.codigo}/`);
      (v.imagens || []).forEach((t) => L.push(t));
      L.push('');
      if (v.descricao) L.push('**Legenda (completa):**', '~~~~text', String(v.descricao), '~~~~', '');
      (v.paginas || []).forEach((p, k) => {
        L.push(`**Página ${k + 1}**`);
        const est = (p.estrutura || []).filter((e) => e.n !== 'ruido' && !ehRuido(e.t));
        if (est.length) est.forEach((e) => L.push(`- *${NIVEIS[e.n] || e.n}:* ${e.t.replace(/\n/g, ' / ')}`));
        else if (p.texto && !(p.estrutura || []).length) L.push('~~~~text', p.texto, '~~~~');
        else L.push(v.semOcr ? '- (texto não lido: modo só imagens)' : '- (sem texto legível nesta página)');
        if (p.visual) L.push(`- *Visual (medido):* ${descVisual(p.visual)}`);
        L.push('');
      });
    });
    return L.join('\n');
  }

  // texto relido pela IA olhando as imagens das páginas: arquivo separado, é leitura da IA
  function mdCarrosseisIA(o) {
    const its = (o.itens || []).filter((v) => v.tipo === 'carrossel' && v.paginasIA);
    const num = (x) => (x == null ? '-' : Number(x).toLocaleString('pt-BR'));
    const L = [`# Carrosséis de @${(o.perfil && o.perfil.nome) || ''}: texto relido pela IA`, '', `${its.length} carrosséis · lidos por ${o.ia || 'IA'} olhando a imagem de cada página · gerado em ${new Date(o.geradoEm || Date.now()).toLocaleString('pt-BR')}`, '',
      'A IA transcreveu o texto que aparece em cada página, na ordem de leitura, sem corrigir nem traduzir, e separou pelo tamanho da letra. A descrição da imagem é dela. Confira na pasta paginas/ quando algo parecer estranho. O OCR original continua no carrosseis.md.', ''];
    its.slice().sort((a, b) => (b.curtidas || 0) - (a.curtidas || 0)).forEach((v) => {
      L.push(`## @${v.perfil || ''} · ${num(v.curtidas)} curtidas · ${num(v.comentarios)} coment. · ${v.paginasIA.length} págs · ${v.data ? new Date(v.data * 1000).toISOString().slice(0, 10) : '-'}`, `Link: https://www.instagram.com/p/${v.codigo}/`, '');
      if (v.visualIA) L.push(`**Capa (IA):** ${[v.visualIA.tipo, v.visualIA.composicao, v.visualIA.tipografia].filter(Boolean).join(' · ')}`, '');
      v.paginasIA.forEach((p, k) => {
        L.push(`**Página ${k + 1}**`);
        (p.niveis || []).forEach((e) => L.push(`- *${NIVEIS[e.n] || e.n}:* ${String(e.t || '').replace(/\n/g, ' / ')}`));
        if (!(p.niveis || []).length && p.texto) L.push('~~~~text', p.texto, '~~~~');
        if (!(p.niveis || []).length && !p.texto) L.push('- (sem texto na página)');
        if (p.imagem) L.push(`- *Imagem (IA):* ${p.imagem}`);
        L.push('');
      });
    });
    return L.join('\n');
  }

  function txtHeadlines(itens) {
    const l = ['HEADLINES — uma por linha (nº · perfil · views · desempenho · headline)', 'Sem headline legível = a capa não tem frase que o OCR conseguiu ler; o texto bruto fica no arquivo .md.', ''];
    itens.forEach((v, i) => {
      const h = v.headline || headlineLimpa(v.tipo === 'carrossel' ? ((v.paginas || [])[0] || {}).texto : v.capaTexto);
      l.push(`#${v.num || i + 1} · @${v.perfil || ''} · ${v.views != null ? v.views + ' views' : 's/ views'}${v.desemp && v.desemp.x != null ? ' · ' + v.desemp.x + 'x' : ''} · ${h || '(sem headline legível)'}`);
    });
    return '\uFEFF' + l.join('\r\n') + '\r\n';
  }

  // ---------- 8. relatório da IA (camada separada; cita os posts pelo número) ----------
  function pedidoRelatorio(itens, opc) {
    const comImg = opc && opc.imagens;
    const corta = (t, n) => { const u = umaLinha(t); return u.length > n ? u.slice(0, n) + '…' : u; };
    const linhas = itens.map((v, i) => {
      const num = v.num || i + 1;
      const head = v.tipo === 'carrossel' ? ((v.paginas || [])[0] || {}).texto : v.capaTexto;
      const fala = v.trechos && v.trechos.length && v.trechos[0].ini != null ? v.trechos.filter((x) => (x.ini || 0) < 6).map((x) => x.texto).join(' ') : String(v.transcricao || '').split(/\s+/).slice(0, 25).join(' ');
      return `#${num} | ${v.grupo || '-'} | ${v.desemp ? v.desemp.x + 'x' : '-'} | ${v.tipo}${v.duracao ? ' ' + Math.round(v.duracao) + 's' : ''} | capa: ${corta(head, 220) || '(sem texto)'} | fala inicial: ${corta(fala, 220) || '-'} | legenda: ${corta(v.descricao, 200) || '-'}`;
    });
    return `Posts de um perfil do Instagram (número | grupo de desempenho | vezes a mediana | formato | texto da capa | início da fala | começo da legenda). Os textos estão no idioma original.
Grupos: top = 20 melhores; fora = 2x ou mais; normal; abaixo = 0,5x ou menos; recente = menos de 7 dias (ainda crescendo, não compare); sem = sem números.

${linhas.join('\n')}

Tarefa (responda em português do Brasil, só JSON):
1. "traducoes": para cada post cujo texto da capa NÃO está em português, a tradução literal para o português. Não traduza os que já estão em português.
2. "modelos": agrupe as headlines em modelos (fórmulas), como "Lista numerada de X", "O erro que…", "Pare de…". Cada post deve entrar em exatamente um modelo; use "Outros" se não couber. Não deixe nenhum post de fora.
3. "top_vs_fracos": diferenças concretas entre os posts top/fora e os abaixo (tamanho e tipo da headline, gancho da fala, formato, duração). Cite os números dos posts.
4. "conclusoes": até 6 conclusões práticas, citando os números dos posts que as sustentam. Não invente dados que não estão acima.${comImg ? `
5. "visual": as imagens anexas são mosaicos das capas, com o #N de cada post embaixo (e uma comparação melhores × fracos). Descreva padrões visuais concretos (rosto ou não, cores, quantidade e tamanho do texto, posição da headline, fundo), comparando os melhores com os fracos e citando os números.` : ''}
Formato: {"traducoes":[{"n":1,"pt":"..."}],"modelos":[{"nome":"...","descricao":"até 20 palavras","posts":[1,2]}],"top_vs_fracos":["..."],"conclusoes":["..."]${comImg ? ',"visual":["..."]' : ''}}`;
  }
  function mdRelatorio(j, itens, c) {
    const ctx = c || {};
    const porNum = new Map(itens.map((v, i) => [v.num || i + 1, v]));
    const rot = (n) => { const v = porNum.get(n); return v ? `#${n}${v.grupo && GRUPOS[v.grupo] ? ' ' + GRUPOS[v.grupo].rotulo.split(' ')[0] : ''}` : `#${n}`; };
    const l = [`# Relatório da IA · @${(ctx.perfil || {}).nome || ''}`,
      `Gerado em ${new Date(ctx.geradoEm || Date.now()).toLocaleString('pt-BR')}${ctx.modelo ? ` · ${ctx.modelo}` : ''} · ${itens.length} posts`, '',
      '> Interpretação gerada por IA. Não é dado original: os textos completos estão em brutos.md, citados aqui pelo número do post (#N).', ''];
    const tr = (j && Array.isArray(j.traducoes) ? j.traducoes : []).filter((t) => porNum.has(Number(t.n)) && t.pt);
    if (tr.length) {
      l.push('## Tradução das headlines', '', '| # | Original | Tradução |', '|---|---|---|');
      tr.forEach((t) => { const v = porNum.get(Number(t.n)); const orig = v.tipo === 'carrossel' ? ((v.paginas || [])[0] || {}).texto : v.capaTexto; l.push(`| ${rot(Number(t.n))} | ${umaLinha(orig).replace(/\|/g, '/')} | ${umaLinha(t.pt).replace(/\|/g, '/')} |`); });
      l.push('');
    }
    const modelos = j && Array.isArray(j.modelos) ? j.modelos : [];
    const usados = new Set();
    if (modelos.length) {
      l.push('## Modelos de headline', '');
      modelos.forEach((m) => {
        const ps = (m.posts || []).map(Number).filter((n) => porNum.has(n));
        ps.forEach((n) => usados.add(n));
        const cont = {};
        ps.forEach((n) => { const g = porNum.get(n).grupo || 'sem'; cont[g] = (cont[g] || 0) + 1; });
        const resumo = ORDEM_GRUPOS.filter((g) => cont[g]).map((g) => `${GRUPOS[g].curto}: ${cont[g]}`).join(' · ');
        l.push(`### ${umaLinha(m.nome) || 'Modelo'} (${ps.length})`);
        if (m.descricao) l.push(umaLinha(m.descricao) + '  ');
        if (resumo) l.push(resumo + '  ');
        l.push('Posts: ' + (ps.map(rot).join(', ') || '—'), '');
      });
    }
    const faltam = [...porNum.keys()].filter((n) => !usados.has(n));
    if (faltam.length) l.push('### Sem modelo definido pela IA (' + faltam.length + ')', 'Posts: ' + faltam.map(rot).join(', '), '');
    const lista = (t, xs) => { if (Array.isArray(xs) && xs.length) { l.push(`## ${t}`, ...xs.map((x) => `- ${umaLinha(x)}`), ''); } };
    lista('Top × fracos', j && j.top_vs_fracos);
    lista('Visual das capas', j && j.visual);
    lista('Conclusões', j && j.conclusoes);
    return l.join('\n');
  }

  const AN = { umaLinha, palavras, mediana, classificarTextoCapa, reclassificarPorPerfil, limparHeadline, calcularDesempenho, FORMULA, categoriasHeadline, migrarRegistro, relatorioQualidade, csvDe, COLUNAS, mdResumo, headlineLimpa, GRUPOS, ORDEM_GRUPOS, agruparLote, dividirLotes, mdBrutos, csvPosts, txtHeadlines, hierarquiaPagina, mdCarrosseis, mdCarrosseisIA, tituloDaPagina, ehRuido, pedidoRelatorio, mdRelatorio, cru };
  if (typeof module !== 'undefined' && module.exports) module.exports = AN;
  raiz.AN = AN;
})(typeof window !== 'undefined' ? window : globalThis);
