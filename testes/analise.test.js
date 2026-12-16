'use strict';
// Testes das funções de análise. Rodar: node --test testes/
const test = require('node:test');
const assert = require('node:assert');
const AN = require('../app/src/main/assets/web/analise.js');

const W = 1080, H = 1920;
const linha = (texto, y, h, x = 100, conf = 0.95) => ({ texto, x, y, w: 800, h, conf });

test('Kathy: separa a headline do "clica aqui pra assistir em 2x"', () => {
  const ocr = { largura: W, altura: H, linhas: [
    linha('clica aqui pra', 760, 26, 780), linha('assistir em 2x', 790, 26, 780),
    linha('12 gestos "bobinhos" de', 1240, 62), linha('gente RICA que eu copiei', 1310, 62),
    linha('antes de ter dinheiro', 1380, 62), linha('(spoiler: deu certo)', 1450, 62),
  ] };
  const r = AN.classificarTextoCapa(ocr, 'ocr_capa');
  assert.strictEqual(r.headline.clean, '12 gestos "bobinhos" de gente RICA que eu copiei antes de ter dinheiro (spoiler: deu certo)');
  assert.strictEqual(r.headline.status, 'completa');
  assert.ok(r.secundario.some((s) => /clica aqui/.test(s.texto)));
  assert.ok(!/clica/.test(r.headline.clean));
});

test('Kathy: capa em lista fica só com o título (letra maior)', () => {
  const ocr = { largura: W, altura: H, linhas: [
    linha('Aos 30 anos você já', 300, 70), linha('deveria saber disso', 380, 70),
    linha('1. Nunca coma o último pedaço', 560, 38), linha('2. Nunca cumprimente alguém sentado.', 610, 38),
    linha('3. Sorria. Sempre.', 660, 38),
  ] };
  const r = AN.classificarTextoCapa(ocr, 'ocr_capa');
  assert.strictEqual(r.headline.clean, 'Aos 30 anos você já deveria saber disso');
  assert.strictEqual(r.secundario.length, 3);
});

test('Elias: fragmento terminado em conectivo vira parcial, nunca completa', () => {
  const ocr = { largura: W, altura: H, linhas: [linha('O Neymar não', 1080, 52)] };
  const r = AN.classificarTextoCapa(ocr, 'ocr_capa');
  assert.notStrictEqual(r.headline.status, 'completa');
  assert.strictEqual(r.headline.raw, 'O Neymar não');
});

test('Elias: o mesmo estilo de texto curto em muitas capas vira "provável legenda da fala"', () => {
  const frases = ['Esse vídeo é um alerta', 'O Braint Rot italiano', 'O sistema quer te ver pobre,', 'e o que aconteceu', 'Todo jovem nascido', 'O Rodrigo Pantera', 'O Ashton Hall', 'o Tigrinho', 'Os cientistas', 'encontrou uma brecha'];
  const regs = frases.map((f, i) => {
    const c = AN.classificarTextoCapa({ largura: W, altura: H, linhas: [linha(f, 1000 + (i % 3) * 10, 54)] }, 'ocr_capa');
    return { perfil: 'elias.maman', codigo: 'c' + i, headline: c.headline };
  });
  // uma capa desenhada de verdade (texto grande, 3 linhas) não deve ser marcada
  const real = AN.classificarTextoCapa({ largura: W, altura: H, linhas: [linha('ESSAS MENTIRAS', 1300, 80), linha('ESTÃO INFECTANDO', 1390, 80), linha('A MENTE DA GERAÇÃO Z', 1480, 80)] }, 'ocr_capa');
  regs.push({ perfil: 'elias.maman', codigo: 'real', headline: real.headline });
  const n = AN.reclassificarPorPerfil(regs);
  assert.ok(n >= 9, 'marcou ' + n);
  assert.ok(regs.filter((r) => r.codigo !== 'real').every((r) => r.headline.provavelLegendaFala));
  assert.ok(!regs.find((r) => r.codigo === 'real').headline.provavelLegendaFala);
  assert.strictEqual(regs[0].headline.raw, 'Esse vídeo é um alerta', 'o texto original é preservado');
});

test('OCR sem texto: ausente (não inventa) e falha de OCR é registrada como falha', () => {
  assert.strictEqual(AN.classificarTextoCapa({ largura: W, altura: H, linhas: [] }).headline.status, 'ausente');
  assert.strictEqual(AN.classificarTextoCapa({ erro: 'timeout' }).headline.status, 'falhou');
  assert.strictEqual(AN.classificarTextoCapa(null).headline.status, 'falhou');
});

test('OCR com erro de caractere: preserva o original, sem corrigir palavras', () => {
  const r = AN.classificarTextoCapa({ largura: W, altura: H, linhas: [linha('a NetfliXentendeu', 1000, 50, 100, 0.42)] });
  assert.strictEqual(r.headline.raw, 'a NetfliXentendeu');
  assert.strictEqual(r.headline.status, 'revisao');
  assert.strictEqual(r.headline.confianca, 0.42);
});

test('Desempenho: fórmula documentada, ausentes não viram zero', () => {
  const l = [
    { tipo: 'video', views: 1000, curtidas: 10 }, { tipo: 'video', views: 2000, curtidas: 20 },
    { tipo: 'video', views: 3000, curtidas: 30 }, { tipo: 'video', views: null, curtidas: 5 },
  ];
  AN.calcularDesempenho(l);
  assert.deepStrictEqual([l[0].desemp.x, l[1].desemp.x, l[2].desemp.x], [0.5, 1, 1.5]);
  assert.strictEqual(l[0].desemp.base, 'views');
  assert.strictEqual(l[0].desemp.mediana, 2000);
  assert.strictEqual(l[0].desemp.n, 3);
  assert.strictEqual(l[3].desemp, null);
});

test('Desempenho: sem views suficientes usa curtidas e diz isso', () => {
  const l = [{ tipo: 'video', curtidas: 100 }, { tipo: 'video', curtidas: 300 }, { tipo: 'video', curtidas: 200 }];
  AN.calcularDesempenho(l);
  assert.strictEqual(l[1].desemp.base, 'curtidas');
  assert.strictEqual(l[1].desemp.x, 1.5);
});

test('Legenda integral: CSV e Markdown não cortam o texto', () => {
  const longa = 'Linha 1 com "aspas", vírgula; e emoji 🥂\nLinha 2 #hashtag @menção ' + 'x'.repeat(2000);
  const reg = AN.migrarRegistro({ codigo: 'ABC', perfil: 'p', tipo: 'video', headline: 'Teste de headline aqui', legenda: longa, views: null, curtidas: 10 });
  const csv = AN.csvDe([reg]);
  assert.ok(csv.includes(longa.replace(/"/g, '""')), 'CSV preserva a legenda inteira com escape');
  const q = AN.relatorioQualidade([reg]);
  const md = AN.mdResumo([reg], q);
  assert.ok(md.includes(longa), 'Markdown preserva a legenda inteira');
});

test('Migração: registro antigo vira v2 marcado para revisão, sem perder dados', () => {
  const r = AN.migrarRegistro({ codigo: 'X', perfil: 'p', headline: 'clica aqui 10 hábitos', legenda: 'abc', views: 5, curtidas: 2, em: 1765000000000 });
  assert.strictEqual(r.v, 2);
  assert.strictEqual(r.headline.raw, 'clica aqui 10 hábitos');
  assert.strictEqual(r.headline.status, 'revisao');
  assert.strictEqual(r.legenda.texto, 'abc');
  assert.strictEqual(r.metricas.views, 5);
  assert.strictEqual(AN.migrarRegistro(r), r);
});

test('Relatório de qualidade: conta capas faltando por motivo e duplicados', () => {
  const regs = [
    { codigo: 'a', perfil: 'p', link: 'l', headline: { status: 'completa', clean: 'um dois três' }, legenda: { status: 'completa' }, capa: { status: 'ok' }, metricas: { views: 1 } },
    { codigo: 'b', perfil: 'p', link: 'l', headline: { status: 'falhou' }, legenda: { status: 'vazia' }, capa: { status: 'falhou', erro: 'imagem 403' }, metricas: {} },
    { codigo: 'b', perfil: 'p', link: 'l', headline: { status: 'ausente' }, legenda: { status: 'completa' }, capa: { status: 'ok' }, metricas: {} },
  ];
  const q = AN.relatorioQualidade(regs);
  assert.strictEqual(q.indicadores.capas_faltando, 1);
  assert.strictEqual(q.motivos_capa_faltando['imagem 403'], 1);
  assert.strictEqual(q.indicadores.duplicados, 1);
  assert.strictEqual(q.completo, false);
});

test('Categorias por regras ficam separadas do texto original', () => {
  const c = AN.categoriasHeadline('10 hábitos "TÓXICOS" que te deixam MAIS ATRAENTE');
  assert.strictEqual(c.fonte, 'regras_v1');
  assert.ok(c.lista.includes('lista_numerada'));
  assert.ok(c.tracos.temNumero);
  assert.ok(AN.categoriasHeadline('Por que a Geração Z é a primeira com QI menor?').lista.includes('pergunta'));
});
