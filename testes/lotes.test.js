const test = require('node:test');
const assert = require('node:assert');
const AN = require('../app/src/main/assets/web/analise.js');
const DIA = 86400, agora = 1_800_000_000;
function feed(n) {
  return Array.from({ length: n }, (_, i) => ({ codigo: 'C' + i, tipo: i % 5 === 4 ? 'carrossel' : 'video', data: agora - (i + 8) * DIA, views: i % 5 === 4 ? null : 1000 + ((i * 7919) % 50) * 1000, curtidas: 100 + ((i * 31) % 40) * 10 }));
}
test('lote: Top 20, fora, normais e abaixo, sem perder nenhum post', () => {
  const l = feed(120);
  l[3].data = agora - 2 * DIA; l[3].views = 999999; // recente com número alto
  l[10].views = null; l[10].curtidas = null; // sem métrica
  const r = AN.agruparLote(l, { agora });
  const g = r.grupos;
  const total = Object.values(g).reduce((a, x) => a + x.length, 0);
  assert.equal(total, 120);
  assert.equal(g.top.length, 20);
  assert.ok(g.recente.some((v) => v.codigo === 'C3'), 'recente fica fora do ranking');
  assert.ok(!g.top.some((v) => v.codigo === 'C3'));
  assert.ok(g.sem.some((v) => v.codigo === 'C10'));
  const xs = [...g.top, ...g.fora, ...g.normal, ...g.abaixo].map((v) => v.desemp.x);
  assert.deepStrictEqual(xs, xs.slice().sort((a, b) => b - a), 'ordem decrescente de desempenho');
  assert.ok(g.fora.every((v) => v.desemp.x >= 2) && g.abaixo.every((v) => v.desemp.x <= 0.5));
});
test('lotes por posição no feed (200 + 100)', () => {
  const l = feed(330);
  const lotes = AN.dividirLotes(l, [200, 100]);
  assert.deepStrictEqual(lotes.map((x) => [x.ini, x.fim]), [[1, 200], [201, 300], [301, 330]]);
  assert.equal(l.find((v) => v.codigo === 'C0').lote, 1);
  assert.equal(l.find((v) => v.codigo === 'C250').lote, 2);
});
test('arquivo bruto preserva legenda, capa e transcrição inteiras', () => {
  const legenda = 'Linha 1 com emoji 🔥\n\nLinha 3 muito longa ' + 'palavra '.repeat(400) + '\n#hashtag ~~~~ fim';
  const capa = 'HOW TO STOP\nOVERTHINKING\nclick here to watch';
  const trechos = Array.from({ length: 80 }, (_, k) => ({ ini: k * 3, texto: 'frase número ' + k }));
  const md = AN.mdBrutos({ perfil: { nome: 'teste' }, itens: [{ num: 1, codigo: 'X', tipo: 'video', descricao: legenda, capaTexto: capa, trechos, grupo: 'top', rank: 1, desemp: { x: 3.2, base: 'views', valor: 32000, mediana: 10000, n: 50, grupo: 'vídeos do perfil' } }] });
  assert.ok(md.includes(legenda), 'legenda integral');
  assert.ok(md.includes(capa), 'texto da capa integral, com quebras');
  for (const t of trechos) assert.ok(md.includes(t.texto));
  assert.ok(md.includes('[3:57] frase número 79'));
  const csv = AN.csvPosts([{ num: 1, codigo: 'X', tipo: 'video', descricao: legenda, capaTexto: capa, trechos }]);
  assert.ok(csv.includes(legenda.replace(/"/g, '""')));
});
test('opções desmarcadas não entram, e falta de dado é dita claramente', () => {
  const md = AN.mdBrutos({ perfil: { nome: 't' }, opcoes: { transcricao: false, legenda: true }, itens: [{ codigo: 'A', tipo: 'video', descricao: '', capaTexto: '' }] });
  assert.ok(!md.includes('### Transcrição'));
  assert.ok(md.includes('(post sem legenda)'));
});
test('relatório da IA nunca some com um post, mesmo se a IA esquecer', () => {
  const itens = [1, 2, 3, 4].map((n) => ({ num: n, codigo: 'P' + n, tipo: 'video', capaTexto: 'Headline ' + n, grupo: n === 1 ? 'top' : 'abaixo' }));
  const md = AN.mdRelatorio({ traducoes: [{ n: 1, pt: 'Título 1' }], modelos: [{ nome: 'Lista', posts: [1, 2] }], conclusoes: ['x'] }, itens, { perfil: { nome: 'p' } });
  assert.ok(md.includes('Sem modelo definido pela IA (2)'));
  assert.ok(md.includes('#3') && md.includes('#4'));
  assert.ok(md.includes('Interpretação gerada por IA'));
});
test('headline legível: tira o lixo do OCR e as chamadas, mantém a frase', () => {
  assert.equal(AN.headlineLimpa('A= = SS. —4 E? To . ai + { XxX je É J wr l clica = = Re assist] Descobri uma regra ESTRANHA - para ser respeitado'), 'Descobri uma regra ESTRANHA - para ser respeitado');
  assert.equal(AN.headlineLimpa('LN À l — \\ D / l À = segurapress assistir em 2x. e 15 hábitos CHIQUES e NADA = ÓBVIOS'), '15 hábitos CHIQUES e NADA ÓBVIOS');
  assert.equal(AN.headlineLimpa('HOW TO STOP\nOVERTHINKING\nclick here to watch'), 'HOW TO STOP OVERTHINKING');
  assert.equal(AN.headlineLimpa('O Neymar não\né mais o mesmo'), 'O Neymar não é mais o mesmo');
  assert.equal(AN.headlineLimpa("E / ' / 4 WN by 4 E. E l [ é - l EO Clica aqui pra À assi"), '');
});
test('carrossel: separa título, subtítulo, texto e letra pequena sem perder linhas', () => {
  const ocr = { linhas: [
    { texto: '@perfil', x: 40, y: 40, w: 200, h: 22 },
    { texto: 'COMO A NIKE', x: 80, y: 300, w: 900, h: 90 }, { texto: 'VIROU UM IMPÉRIO', x: 80, y: 400, w: 900, h: 90 },
    { texto: 'A história', x: 80, y: 520, w: 800, h: 52 },
    { texto: 'Em 1964 ele vendia tênis', x: 80, y: 640, w: 800, h: 36 }, { texto: 'no porta-malas.', x: 80, y: 682, w: 600, h: 36 },
    { texto: 'Fonte: livro', x: 80, y: 1250, w: 300, h: 20 }] };
  const h = AN.hierarquiaPagina(ocr);
  assert.deepEqual(h.estrutura.map((e) => e.n), ['id', 'titulo', 'sub', 'texto', 'pequeno']);
  assert.equal(h.estrutura[1].t, 'COMO A NIKE VIROU UM IMPÉRIO');
  assert.equal(h.texto.split('\n').length, 7);
  const md = AN.mdCarrosseis({ perfil: { nome: 'x' }, itens: [{ num: 1, codigo: 'A', tipo: 'carrossel', curtidas: 10, paginas: [h] }] });
  assert.match(md, /COMO A NIKE VIROU UM IMPÉRIO/);
  assert.match(md, /Fonte: livro/);
});
test('carrossel: ruído de foto sai da leitura organizada, mas fica no bruto', () => {
  assert.equal(AN.ehRuido('= | ) FE'), true);
  assert.equal(AN.ehRuido('NN ——— ssS,'), true);
  assert.equal(AN.ehRuido('O novo atleta hibrido'), false);
  const h = AN.hierarquiaPagina({ linhas: [{ texto: 'COMO A NIKE VENCEU', x: 0, y: 100, w: 900, h: 90 }, { texto: '= | ) FE', x: 0, y: 300, w: 200, h: 40 }, { texto: 'Em 1964 ele vendia tênis', x: 0, y: 400, w: 800, h: 40 }] });
  assert.equal(h.texto.split('\n').length, 3);
  const md = AN.mdCarrosseis({ perfil: { nome: 'x' }, itens: [{ num: 1, codigo: 'A', tipo: 'carrossel', curtidas: 1, paginas: [h] }] });
  assert.doesNotMatch(md, /= \| \) FE/);
  const ia = AN.mdCarrosseisIA({ perfil: { nome: 'x' }, itens: [{ codigo: 'A', tipo: 'carrossel', curtidas: 5, paginasIA: [{ niveis: [{ n: 'titulo', t: 'Como a Nike venceu' }], imagem: 'foto de um tênis' }] }] });
  assert.match(ia, /\*Título:\* Como a Nike venceu/);
  assert.match(ia, /Imagem \(IA\):\* foto de um tênis/);
});
