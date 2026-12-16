# Banco de headlines: como funciona (v2)

## Caminho dos dados
1. **Posts.** `capturarPerfil` abre o perfil numa página escondida do Instagram. O gancho (`ig-hook.js`) lê as respostas que o próprio site carrega (XHR/fetch e os scripts JSON da página). Quando nada chega por esse caminho, ele usa uma reserva que lê a grade da página (`varreDom`). Os itens da grade vêm marcados com `dom: true`, não trazem legenda e não sobrescrevem dados reais.
2. **Identificador.** É o `code` do post (por exemplo `DAbc123`). O link é montado como `instagram.com/reel/<code>/` ou `/p/<code>/`.
3. **Legenda.** Vem de `caption.text` (completa, como o Instagram envia). Ela não é cortada em nenhum ponto da coleta. A versão anterior cortava só na exportação (110 caracteres). Os status possíveis são:
   - `completa`;
   - `vazia` (o post não tem legenda);
   - `indisponivel` (o post veio da reserva da grade).
4. **Capa.** A ordem de tentativa é:
   1. `capa_da_fonte`, a maior imagem do `image_versions2`;
   2. `miniatura_da_fonte`;
   3. reabrir o post para renovar os links.

   Cada falha guarda o motivo em `capa.erro`. A capa fica salva em até 720 px de largura, sem distorcer.
5. **Headline.** O OCR da capa devolve cada linha com posição, altura e confiança (ML Kit no Android, Tesseract no PC). `AN.classificarTextoCapa` faz a separação:
   - **headline**: o grupo de linhas de letra maior, vizinhas da maior de todas;
   - **texto_secundario**: as demais linhas (por exemplo "clica aqui pra assistir em 2x" e os itens de uma lista);
   - **legenda_fala_provavel**: texto pequeno, curto e na parte de baixo;
   - **identificacao**: @ e links.

   Depois, `AN.reclassificarPorPerfil` compara as capas do mesmo perfil. Quando 50% ou mais delas têm texto curto no mesmo tamanho e na mesma posição, esses textos são marcados como **provável legenda da fala** (quadro do vídeo com a legenda amarela, como no @elias.maman) e vão para `revisao`.
6. **Status da headline.** O texto original fica sempre em `headline.raw`. O `clean` só normaliza espaços, nunca corrige palavras.
   - `completa`: 3 palavras ou mais, confiança de 0,75 ou mais, não é fragmento.
   - `parcial`: menos de 3 palavras, termina em conectivo ("não", "a", "de"…) ou confiança média.
   - `revisao`: confiança abaixo de 0,5, ou provável legenda da fala.
   - `ausente`: capa sem texto legível.
   - `falhou`: capa não baixou ou o OCR falhou. Isso não é a mesma coisa que "sem texto".
7. **Views.** A grade do perfil não traz reproduções. Quando menos da metade dos vídeos tem views, o app abre a aba **Reels** do perfil (`/<perfil>/reels/`), que traz `play_count`, e junta os números pelo código do post.
8. **Desempenho relativo** (`AN.calcularDesempenho`, texto completo em `AN.FORMULA`):
   - Vídeos: `views do post ÷ mediana de views dos vídeos do perfil coletados na mesma leitura`. Se menos de 3 vídeos têm views, usa curtidas.
   - Carrosséis: curtidas do post ÷ mediana das curtidas dos carrosséis. Se há menos de 3 carrosséis, usa a mediana de todos os posts.
   - Posts sem a métrica ficam com `desemp = null` e não entram na mediana.
   - Cada valor guarda `base`, `valor`, `mediana`, `n`, `grupo` e `calculadoEm`, para poder ser recalculado.
   - O desempenho não prova que a headline causou o resultado.
9. **Categorias.** Saem de `AN.categoriasHeadline` (regras `regras_v1`) e são uma camada analítica separada: nunca substituem o texto extraído.

## Pacote exportado (ZIP)
```
exportacao/
  manifest.json            arquivos, mosaicos → posts, fórmula, limitações
  posts.json               modelo v2 completo (com status de cada campo)
  headlines.csv            uma linha por post (UTF-8 com BOM, aspas escapadas)
  resumo.md                cobertura + tabela + legendas integrais por post
  relatorio_qualidade.json indicadores, cobertura %, motivos das capas faltando
  legendas/NNN-codigo.txt
  transcricoes/NNN-codigo.txt   só se o post já foi transcrito no app
  capas/NNN-codigo.jpg     todas as capas disponíveis
  mosaicos/mosaico-NN.jpg  todas as capas, grade 3×3, 4×4 ou 5×4, numeradas como na tabela
```

## Limitações conhecidas
- **Salvamentos:** não são públicos.
- **Compartilhamentos:** só aparecem quando o Instagram envia o número.
- **Headline:** ainda não é lida dos primeiros segundos do vídeo, só da capa. Para isso seria preciso baixar o vídeo, o que deixaria o banco lento.
- **OCR:** pode errar letras (por exemplo "ONeymnar"). O texto fica como foi lido e o item vai para "revisar" quando a confiança é baixa.
- **Cor do texto:** a separação da legenda da fala usa tamanho e posição, não a cor.

## Testes
`node --test testes/*.test.js` (casos montados a partir das exportações reais de @kathybartz e @elias.maman).
