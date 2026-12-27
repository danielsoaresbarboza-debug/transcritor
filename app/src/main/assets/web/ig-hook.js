// Roda dentro da página escondida do Instagram.
// Captura os dados que o próprio site carrega (sem fazer pedidos extras).
(function () {
  if (window.__tc) return;
  window.__tc = 1;

  // imagem em tamanho cheio (a maior que o Instagram oferece)
  function maior(o) {
    var cand = o && o.image_versions2 && o.image_versions2.candidates;
    if (cand && cand.length) {
      var b = cand[0];
      for (var i = 1; i < cand.length; i++) if ((cand[i].width || 0) > (b.width || 0)) b = cand[i];
      return b.url;
    }
    if (o && o.display_resources && o.display_resources.length) return o.display_resources[o.display_resources.length - 1].src;
    return (o && (o.display_url || o.display_uri || o.thumbnail_src)) || null;
  }

  function norm(o, c) {
    var cap = (o.caption && o.caption.text) || '';
    if (!cap && o.edge_media_to_caption && o.edge_media_to_caption.edges && o.edge_media_to_caption.edges[0])
      cap = o.edge_media_to_caption.edges[0].node.text || '';
    var vv = (o.video_versions && o.video_versions[0] && o.video_versions[0].url) || o.video_url || null;
    var cand = o.image_versions2 && o.image_versions2.candidates;
    var iv = (cand && cand.length && cand[cand.length > 2 ? 1 : 0].url) || o.display_uri || o.thumbnail_src || o.display_url || null;
    var filhos = o.carousel_media ||
      (o.edge_sidecar_to_children && o.edge_sidecar_to_children.edges && o.edge_sidecar_to_children.edges.map(function (e) { return e.node; }));
    var paginas = null;
    if (filhos && filhos.length) {
      paginas = filhos.map(function (f) {
        return { img: maior(f), video: (f.video_versions && f.video_versions[0] && f.video_versions[0].url) || f.video_url || null };
      });
    }
    var carrossel = o.media_type === 8 || o.__typename === 'GraphSidecar' || o.__typename === 'XDTGraphSidecar' || !!(paginas && paginas.length);
    return {
      codigo: c,
      video: carrossel ? null : vv,
      thumb: iv,
      capa: maior(o) || iv,
      descricao: cap,
      data: o.taken_at || o.taken_at_timestamp || null,
      duracao: o.video_duration || null,
      views: o.play_count || o.ig_play_count || o.view_count || o.video_view_count || null,
      ehCarrossel: carrossel,
      nPaginas: o.carousel_media_count || (paginas && paginas.length) || null,
      paginas: paginas,
      ehVideo: !carrossel && (o.media_type === 2 || !!vv || o.is_video === true || o.product_type === 'clips'),
      dono: (o.user && o.user.username) || (o.owner && o.owner.username) || null,
      curtidas: num(o.like_count, o.edge_liked_by && o.edge_liked_by.count, o.edge_media_preview_like && o.edge_media_preview_like.count),
      comentarios: num(o.comment_count, o.edge_media_to_comment && o.edge_media_to_comment.count, o.edge_media_preview_comment && o.edge_media_preview_comment.count),
      compartilhamentos: num(o.reshare_count, o.share_count),
      audio: audioDe(o),
      coautores: (o.coauthor_producers || []).map(function (u) { return u && u.username; }).filter(Boolean).join(', ') || null,
      local: (o.location && o.location.name) || null,
      formato: o.product_type || o.__typename || null,
      fixado: !!(o.timeline_pinned_user_ids && o.timeline_pinned_user_ids.length) || !!o.is_pinned || null,
    };
  }
  function num() {
    for (var i = 0; i < arguments.length; i++) {
      var v = arguments[i];
      if (typeof v === 'number' && v >= 0) return v;
    }
    return null;
  }
  function audioDe(o) {
    var cm = o.clips_metadata || o.clips_music_attribution_info;
    if (!cm) return null;
    if (cm.song_name) return cm.song_name + (cm.artist_name ? ' · ' + cm.artist_name : '');
    var mi = cm.music_info && cm.music_info.music_asset_info;
    if (mi && mi.title) return mi.title + (mi.display_artist ? ' · ' + mi.display_artist : '');
    var os = cm.original_sound_info;
    if (os) return (os.original_audio_title || 'Áudio original') + (os.ig_artist && os.ig_artist.username ? ' · @' + os.ig_artist.username : '');
    return null;
  }

  function varre(o, out, d, filho) {
    if (!o || typeof o !== 'object' || d > 45) return;
    if (Array.isArray(o)) {
      for (var i = 0; i < o.length; i++) varre(o[i], out, d + 1, filho);
      return;
    }
    var c = o.code || o.shortcode;
    if (!filho && typeof c === 'string' && c.length > 5 &&
        (o.media_type !== undefined || o.video_versions || o.is_video !== undefined || o.image_versions2 || o.display_url)) {
      out.m.push(norm(o, c));
    }
    if (typeof o.username === 'string' && (o.profile_pic_url || o.profile_pic_url_hd || o.hd_profile_pic_url_info)) {
      out.u.push({
        username: o.username,
        full_name: o.full_name || '',
        foto: o.profile_pic_url_hd || (o.hd_profile_pic_url_info && o.hd_profile_pic_url_info.url) || o.profile_pic_url,
        privado: !!o.is_private,
        seguidores: num(o.follower_count, o.edge_followed_by && o.edge_followed_by.count),
        seguindo: num(o.following_count, o.edge_follow && o.edge_follow.count),
        totalPosts: num(o.media_count, o.edge_owner_to_timeline_media && o.edge_owner_to_timeline_media.count),
        bio: o.biography || '',
        categoria: o.category_name || o.category || '',
        site: o.external_url || '',
        verificado: o.is_verified === true ? true : null,
      });
    }
    for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k))
      varre(o[k], out, d + 1, filho || k === 'carousel_media' || k === 'edge_sidecar_to_children');
  }

  function envia(texto) {
    if (!texto || texto.length < 20) return;
    if (texto.indexOf('"code"') < 0 && texto.indexOf('shortcode') < 0 && texto.indexOf('profile_pic_url') < 0) return;
    texto = texto.replace(/^for \(;;\);/, '');
    var partes = [];
    try { partes.push(JSON.parse(texto)); } catch (e) {
      texto.split('\n').forEach(function (l) { try { partes.push(JSON.parse(l)); } catch (e2) {} });
    }
    var out = { m: [], u: [] };
    partes.forEach(function (p) { varre(p, out, 0); });
    if (out.m.length || out.u.length) {
      try { IGPonte.dados(JSON.stringify(out)); } catch (e) {}
    }
  }

  var interessa = /graphql|\/api\/v1\//;
  var XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) {
    this.__tcu = String(u || '');
    return XO.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    var x = this;
    if (interessa.test(x.__tcu || '')) {
      x.addEventListener('load', function () {
        try { if (x.responseType === '' || x.responseType === 'text') envia(x.responseText); } catch (e) {}
      });
    }
    return XS.apply(this, arguments);
  };
  var F = window.fetch;
  if (F) {
    window.fetch = function () {
      return F.apply(this, arguments).then(function (r) {
        try { if (interessa.test(r.url || '')) r.clone().text().then(envia, function () {}); } catch (e) {}
        return r;
      });
    };
  }

  window.__tcVarre = function () {
    var s = document.querySelectorAll('script[type="application/json"]');
    for (var i = 0; i < s.length; i++) {
      if (s[i].__tcLido) continue;
      s[i].__tcLido = 1;
      envia(s[i].textContent || '');
    }
    varreDom();
  };
  // reserva: lê os posts direto da grade da página (quando os dados não chegam pelas respostas)
  function varreDom() {
    try {
      var dono = (location.pathname.match(/^\/([A-Za-z0-9._]+)\/?(?:reels\/?)?$/) || [])[1];
      if (!dono || /^(explore|accounts|direct|p|reel|reels|stories)$/.test(dono)) return;
      var as = document.querySelectorAll('main a[href*="/p/"], main a[href*="/reel/"]');
      var m = [];
      for (var i = 0; i < as.length; i++) {
        var a = as[i];
        if (a.__tcDom) continue;
        var h = a.getAttribute('href') || '';
        var mm = h.match(/\/(p|reel)\/([A-Za-z0-9_-]{5,})/);
        if (!mm) continue;
        a.__tcDom = 1;
        var img = a.querySelector('img');
        var rot = (a.innerHTML.match(/aria-label="([^"]+)"/g) || []).join(' ');
        var carr = /carross|carousel|sidecar/i.test(rot);
        var vid = !carr && (mm[1] === 'reel' || /clip|reel|v[ií]deo|video/i.test(rot));
        m.push({ codigo: mm[2], thumb: img ? img.currentSrc || img.src : null, capa: null, ehVideo: vid, ehCarrossel: carr, dono: dono.toLowerCase(), descricao: '', dom: true });
      }
      if (m.length) IGPonte.dados(JSON.stringify({ m: m, u: [] }));
    } catch (e) {}
  }
  window.__tcEstado = function () {
    try {
      IGPonte.estado(JSON.stringify({
        path: location.pathname,
        texto: ((document.body && document.body.innerText) || '').slice(0, 1500),
      }));
    } catch (e) {}
  };
})();

// ---------- navegar no Instagram por dentro do app: barra no topo ----------
(function () {
  var RES = /^(explore|reels|reel|p|tv|stories|direct|accounts|about|legal|developer|challenge|emails|web|sessions|privacy|terms|session|login|signup|oauth|nametag|lite|ar|create|your_activity|notifications)$/i;
  function visivel() { try { return sessionStorage.getItem('tcVisivel') === '1'; } catch (e) { return false; } }
  function perfilDaUrl() {
    var m = location.pathname.match(/^\/([A-Za-z0-9._]{2,30})\/?(reels\/?|tagged\/?|saved\/?)?$/);
    return m && !RES.test(m[1]) ? m[1].toLowerCase() : '';
  }
  function acao(t) { try { if (window.IGPonte && IGPonte.acao) IGPonte.acao(t); } catch (e) {} }
  function montar() {
    var b = document.getElementById('tc-barra');
    if (!visivel()) { if (b) b.style.display = 'none'; return; }
    if (!document.body) return;
    if (!b) {
      b = document.createElement('div');
      b.id = 'tc-barra';
      b.setAttribute('style', 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:2147483647;display:flex;gap:8px;font:600 14px 'Segoe UI',system-ui,sans-serif;');
      var est = 'border:0;border-radius:999px;padding:11px 16px;cursor:pointer;box-shadow:0 6px 24px rgba(0,0,0,.35);font:inherit;';
      var v = document.createElement('button'); v.id = 'tc-voltar'; v.textContent = '← Transcritor';
      v.setAttribute('style', est + 'background:#101926;color:#EEF3F8;border:1px solid #5E7590;');
      v.onclick = function (e) { e.preventDefault(); e.stopPropagation(); acao('voltar'); };
      var c = document.createElement('button'); c.id = 'tc-coletar';
      c.setAttribute('style', est + 'background:#FFBF00;color:#161002;');
      c.onclick = function (e) { e.preventDefault(); e.stopPropagation(); var n = perfilDaUrl(); if (n) acao('coletar:' + n); };
      b.appendChild(v); b.appendChild(c);
      document.body.appendChild(b);
    }
    b.style.display = 'flex';
    var n = perfilDaUrl(), c2 = document.getElementById('tc-coletar');
    if (c2) { c2.style.display = n ? '' : 'none'; c2.textContent = '⬇ Coletar @' + n; }
  }
  window.__tcBarra = function (sim) { try { sessionStorage.setItem('tcVisivel', sim ? '1' : '0'); } catch (e) {} montar(); };
  setInterval(montar, 700);
})();
