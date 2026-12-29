package app.transcritor;

import android.app.Activity;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;
import com.google.android.gms.tasks.Tasks;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.media.MediaMuxer;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileInputStream;
import java.nio.ByteBuffer;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;

public class MainActivity extends Activity {

    static final String ORIGEM = "https://appassets.androidplatform.net";
    static String userAgent = "";

    private WebView web;
    private WebView ig;
    private boolean igPronto = false;
    private final List<String> igFila = new ArrayList<>();
    private String gancho = "";
    private boolean igVisivel = false;
    private String compartilhadoPendente = null;
    private boolean paginaPronta = false;
    private String arquivosPendentes = null;
    static final int PEDIR_ARQUIVO = 11;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebView.setWebContentsDebuggingEnabled(true);

        FrameLayout raiz = new FrameLayout(this);
        ig = new WebView(this);
        try { ig.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false); } catch (Throwable ignored) { }
        web = new WebView(this);
        web.setBackgroundColor(0xFF070C14);
        raiz.addView(ig, new FrameLayout.LayoutParams(-1, -1));
        raiz.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(raiz);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        userAgent = s.getUserAgentString().replace("; wv", "");
        s.setUserAgentString(userAgent);

        CookieManager.getInstance().setAcceptCookie(true);
        prepararIg();

        web.addJavascriptInterface(new Ponte(), "Android");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (!"appassets.androidplatform.net".equals(u.getHost())) return null;
                String path = u.getPath() == null ? "/" : u.getPath();
                try {
                    if (path.startsWith("/ig/")) {
                        String alvo = "https://www.instagram.com/" + path.substring(4)
                                + (u.getEncodedQuery() != null ? "?" + u.getEncodedQuery() : "");
                        return proxy(alvo, true);
                    }
                    if (path.equals("/arquivo")) {
                        String alvo = u.getQueryParameter("u");
                        if (alvo == null) return erro(400, "sem arquivo");
                        return arquivo(Uri.parse(alvo));
                    }
                    if (path.equals("/cdn")) {
                        String alvo = u.getQueryParameter("u");
                        if (alvo == null) return erro(400, "sem url");
                        String host = Uri.parse(alvo).getHost();
                        if (host == null || !(host.endsWith("cdninstagram.com") || host.endsWith("fbcdn.net")))
                            return erro(403, "host bloqueado");
                        return proxy(alvo, false);
                    }
                    return asset(path);
                } catch (Exception e) {
                    return erro(502, String.valueOf(e.getMessage()));
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                paginaPronta = true;
                entregarCompartilhado();
            }
        });

        tratarIntent(getIntent());
        web.loadUrl(ORIGEM + "/index.html");
    }

    // ---------- servidor local ----------

    private Map<String, String> cabecalhos() {
        Map<String, String> h = new HashMap<>();
        h.put("Access-Control-Allow-Origin", "*");
        h.put("Cross-Origin-Opener-Policy", "same-origin");
        h.put("Cross-Origin-Embedder-Policy", "credentialless");
        h.put("Cross-Origin-Resource-Policy", "cross-origin");
        h.put("Cache-Control", "no-cache");
        return h;
    }

    private WebResourceResponse asset(String path) throws Exception {
        if (path.equals("/") || path.isEmpty()) path = "/index.html";
        if (path.contains("..")) return erro(403, "proibido");
        String nome = "web" + path;
        String mime = "application/octet-stream";
        if (nome.endsWith(".html")) mime = "text/html";
        else if (nome.endsWith(".js") || nome.endsWith(".mjs")) mime = "text/javascript";
        else if (nome.endsWith(".css")) mime = "text/css";
        else if (nome.endsWith(".svg")) mime = "image/svg+xml";
        else if (nome.endsWith(".png")) mime = "image/png";
        else if (nome.endsWith(".json")) mime = "application/json";
        InputStream in;
        try {
            in = getAssets().open(nome);
        } catch (Exception e) {
            return erro(404, "não encontrado");
        }
        return new WebResourceResponse(mime, "utf-8", 200, "OK", cabecalhos(), in);
    }

    private WebResourceResponse proxy(String alvo, boolean instagram) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(alvo).openConnection();
        c.setInstanceFollowRedirects(true);
        c.setConnectTimeout(20000);
        c.setReadTimeout(60000);
        c.setRequestProperty("User-Agent", userAgent);
        c.setRequestProperty("Accept", "*/*");
        c.setRequestProperty("Accept-Language", "pt-BR,pt;q=0.9,en;q=0.8");
        c.setRequestProperty("Referer", "https://www.instagram.com/");
        if (instagram) {
            c.setRequestProperty("X-IG-App-ID", "936619743392459");
            c.setRequestProperty("X-Requested-With", "XMLHttpRequest");
            c.setRequestProperty("X-ASBD-ID", "129477");
            String cookies = CookieManager.getInstance().getCookie("https://www.instagram.com");
            if (cookies != null) {
                c.setRequestProperty("Cookie", cookies);
                for (String p : cookies.split(";")) {
                    p = p.trim();
                    if (p.startsWith("csrftoken=")) c.setRequestProperty("X-CSRFToken", p.substring(10));
                }
            }
        }
        int status = c.getResponseCode();
        String tipo = c.getContentType() == null ? "application/octet-stream" : c.getContentType();
        String mime = tipo.split(";")[0].trim();
        InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
        if (in == null) in = new ByteArrayInputStream(new byte[0]);
        String motivo = c.getResponseMessage();
        if (motivo == null || motivo.isEmpty()) motivo = "OK";
        if (status < 100 || status > 599) status = 502;
        if (status >= 300 && status < 400) status = 502;
        return new WebResourceResponse(mime, "utf-8", status, motivo, cabecalhos(), in);
    }

    private WebResourceResponse erro(int status, String msg) {
        return new WebResourceResponse("text/plain", "utf-8", status, "Erro", cabecalhos(),
                new ByteArrayInputStream(msg.getBytes(StandardCharsets.UTF_8)));
    }

    // ---------- arquivos do celular (extrai só o áudio do vídeo) ----------

    private WebResourceResponse arquivo(Uri uri) throws Exception {
        String[] tipo = new String[1];
        File f = null;
        try {
            f = extrairAudio(uri, tipo);
        } catch (Exception ignored) {
        }
        if (f != null) return new WebResourceResponse(tipo[0], null, 200, "OK", cabecalhos(), new FileInputStream(f));
        InputStream in = getContentResolver().openInputStream(uri);
        if (in == null) return erro(404, "arquivo sumiu");
        String mime = getContentResolver().getType(uri);
        return new WebResourceResponse(mime == null ? "application/octet-stream" : mime, null, 200, "OK", cabecalhos(), in);
    }

    /** Copia a faixa de áudio do vídeo para um .m4a (ou .webm) sem recodificar. Devolve null se não der. */
    private File extrairAudio(Uri uri, String[] tipoSaida) throws Exception {
        String chave = Integer.toHexString(uri.toString().hashCode());
        File m4a = new File(getCacheDir(), "audio-" + chave + ".m4a");
        File webm = new File(getCacheDir(), "audio-" + chave + ".webm");
        if (m4a.length() > 0) { tipoSaida[0] = "audio/mp4"; return m4a; }
        if (webm.length() > 0) { tipoSaida[0] = "audio/webm"; return webm; }
        MediaExtractor ex = new MediaExtractor();
        MediaMuxer mx = null;
        File saida = null;
        try {
            ex.setDataSource(this, uri, null);
            int faixa = -1;
            MediaFormat fmt = null;
            for (int i = 0; i < ex.getTrackCount(); i++) {
                MediaFormat f = ex.getTrackFormat(i);
                String m = f.getString(MediaFormat.KEY_MIME);
                if (m != null && m.startsWith("audio/")) { faixa = i; fmt = f; break; }
            }
            if (faixa < 0) throw new Exception("sem áudio");
            String mime = fmt.getString(MediaFormat.KEY_MIME);
            int formato;
            if ("audio/mp4a-latm".equals(mime)) { formato = MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4; saida = m4a; tipoSaida[0] = "audio/mp4"; }
            else if ("audio/opus".equals(mime) || "audio/vorbis".equals(mime)) { formato = MediaMuxer.OutputFormat.MUXER_OUTPUT_WEBM; saida = webm; tipoSaida[0] = "audio/webm"; }
            else return null;
            File tmp = new File(getCacheDir(), saida.getName() + ".tmp");
            mx = new MediaMuxer(tmp.getAbsolutePath(), formato);
            int t = mx.addTrack(fmt);
            mx.start();
            ex.selectTrack(faixa);
            int tam = fmt.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE) ? Math.max(fmt.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE), 1 << 16) : 1 << 20;
            ByteBuffer buf = ByteBuffer.allocate(tam);
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            while (true) {
                int n = ex.readSampleData(buf, 0);
                if (n < 0) break;
                info.offset = 0;
                info.size = n;
                info.presentationTimeUs = Math.max(0, ex.getSampleTime());
                info.flags = (ex.getSampleFlags() & MediaExtractor.SAMPLE_FLAG_SYNC) != 0 ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0;
                mx.writeSampleData(t, buf, info);
                ex.advance();
            }
            mx.stop();
            mx.release();
            mx = null;
            if (!tmp.renameTo(saida)) return null;
            limparCache();
            return saida;
        } finally {
            try { ex.release(); } catch (Exception ignored) {}
            if (mx != null) try { mx.release(); } catch (Exception ignored) {}
        }
    }

    private void limparCache() {
        File[] fs = getCacheDir().listFiles((d, n) -> n.startsWith("audio-"));
        if (fs == null || fs.length <= 20) return;
        java.util.Arrays.sort(fs, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
        for (int i = 0; i < fs.length - 20; i++) fs[i].delete();
    }

    private JSONObject infoArquivo(Uri uri) {
        JSONObject o = new JSONObject();
        try {
            o.put("uri", uri.toString());
            String nome = null;
            long tam = 0;
            try (android.database.Cursor c = getContentResolver().query(uri, null, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    int i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (i >= 0) nome = c.getString(i);
                    int j = c.getColumnIndex(OpenableColumns.SIZE);
                    if (j >= 0 && !c.isNull(j)) tam = c.getLong(j);
                }
            } catch (Exception ignored) {
            }
            o.put("nome", nome == null ? "arquivo" : nome);
            o.put("tamanho", tam);
            String mime = getContentResolver().getType(uri);
            o.put("tipo", mime == null ? "" : mime);
            MediaMetadataRetriever r = new MediaMetadataRetriever();
            try {
                r.setDataSource(this, uri);
                String d = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
                if (d != null) o.put("duracao", Long.parseLong(d) / 1000.0);
            } catch (Exception ignored) {
            } finally {
                try { r.release(); } catch (Exception ignored) {}
            }
        } catch (Exception ignored) {
        }
        return o;
    }

    private void receberArquivos(List<Uri> uris, boolean persistir) {
        new Thread(() -> {
            JSONArray lista = new JSONArray();
            for (Uri u : uris) {
                if (persistir) {
                    try { getContentResolver().takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION); } catch (Exception ignored) {}
                }
                lista.put(infoArquivo(u));
            }
            arquivosPendentes = lista.toString();
            runOnUiThread(this::entregarCompartilhado);
        }).start();
    }

    private Uri gravarAudio(Uri uri, String nome) throws Exception {
        String[] tipo = new String[1];
        File f = extrairAudio(uri, tipo);
        if (f == null) throw new Exception("formato de áudio não suportado");
        String base = nome == null ? "audio" : nome.replaceAll("\\.[A-Za-z0-9]{2,4}$", "");
        String ext = f.getName().endsWith(".webm") ? ".webm" : ".m4a";
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, base + ext);
        v.put(MediaStore.MediaColumns.MIME_TYPE, tipo[0]);
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Transcritor");
        Uri destino = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        if (destino == null) throw new Exception("não consegui criar o arquivo");
        try (InputStream in = new FileInputStream(f); OutputStream out = getContentResolver().openOutputStream(destino)) {
            byte[] b = new byte[65536];
            int n;
            while ((n = in.read(b)) > 0) out.write(b, 0, n);
        }
        return destino;
    }

    // ---------- página escondida do Instagram (faz as buscas como o próprio site) ----------

    private void prepararIg() {
        WebSettings s = ig.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setBlockNetworkImage(true);
        s.setUserAgentString(userAgent);
        CookieManager.getInstance().setAcceptThirdPartyCookies(ig, true);
        ig.addJavascriptInterface(new PonteIg(), "IGPonte");
        gancho = lerAsset("web/ig-hook.js");
        try {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT))
                WebViewCompat.addDocumentStartJavaScript(ig, gancho, Collections.singleton("https://www.instagram.com"));
        } catch (Exception ignored) {
        }
        ig.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageCommitVisible(WebView view, String url) {
                view.evaluateJavascript(gancho, null);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                view.evaluateJavascript(gancho + ";window.__tcVarre&&__tcVarre();window.__tcEstado&&__tcEstado();", null);
                if (url != null && url.startsWith("https://www.instagram.com")) {
                    igPronto = true;
                    for (String c : igFila) ig.evaluateJavascript(c, null);
                    igFila.clear();
                }
            }
        });
        carregarIg();
    }

    private void mostrarIg(boolean sim) {
        runOnUiThread(() -> {
            igVisivel = sim;
            web.setVisibility(sim ? android.view.View.GONE : android.view.View.VISIBLE);
            ig.getSettings().setBlockNetworkImage(!sim);
            ig.evaluateJavascript("window.__tcBarra&&__tcBarra(" + sim + ")", null);
            if (sim) Toast.makeText(this, "Instagram. Use ← Transcriptex (ou voltar) para retornar.", Toast.LENGTH_SHORT).show();
            else js("window.aoEntrar && window.aoEntrar(" + logado() + ")");
        });
    }

    private void carregarIg() {
        runOnUiThread(() -> {
            igPronto = false;
            ig.loadUrl("https://www.instagram.com/");
        });
    }

    private static final String IG_JS =
            "(function(){var h={'X-Requested-With':'XMLHttpRequest','X-ASBD-ID':'129477'};" +
            "var a=null;try{var m1=document.documentElement.innerHTML.match(/appId\\W+(\\d{6,})/);if(m1)a=m1[1];}catch(e){}" +
            "if(!a)a=/Mobi|Android/.test(navigator.userAgent)?'1217981644879628':'936619743392459';h['X-IG-App-ID']=a;" +
            "var m=document.cookie.match(/csrftoken=([^;]+)/);if(m)h['X-CSRFToken']=m[1];" +
            "try{var w=sessionStorage.getItem('www-claim-v2');if(w)h['X-IG-WWW-Claim']=w;}catch(e){}" +
            "var t=setTimeout(function(){IGPonte.resposta(__ID__,0,'tempo esgotado')},30000);" +
            "fetch(__PATH__,{headers:h,credentials:'include'}).then(function(r){return r.text().then(function(x){clearTimeout(t);IGPonte.resposta(__ID__,r.status,x)})})" +
            ".catch(function(e){clearTimeout(t);IGPonte.resposta(__ID__,0,String(e))})})()";

    private void igBuscar(int id, String caminho) {
        String c = IG_JS.replace("__ID__", String.valueOf(id)).replace("__PATH__", JSONObject.quote("/" + caminho));
        runOnUiThread(() -> {
            if (igPronto) ig.evaluateJavascript(c, null);
            else igFila.add(c);
        });
    }

    private String lerAsset(String nome) {
        try (InputStream in = getAssets().open(nome)) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
            return b.toString("UTF-8");
        } catch (Exception e) {
            return "";
        }
    }

    class PonteIg {
        /** Botões da barra do app dentro da página do Instagram. */
        @JavascriptInterface
        public void acao(String t) {
            if (t == null) return;
            if (t.equals("voltar")) mostrarIg(false);
            else if (t.startsWith("coletar:")) {
                String nome = t.substring(8).replaceAll("[^a-z0-9._]", "");
                mostrarIg(false);
                js("window.coletarDoIg && window.coletarDoIg(" + JSONObject.quote(nome) + ")");
            }
        }

        @JavascriptInterface
        public void dados(String texto) {
            js("window.igDados && window.igDados(" + JSONObject.quote(texto == null ? "" : texto) + ")");
        }

        @JavascriptInterface
        public void estado(String texto) {
            js("window.igEstadoPagina && window.igEstadoPagina(" + JSONObject.quote(texto == null ? "" : texto) + ")");
        }

        @JavascriptInterface
        public void resposta(int id, int status, String corpo) {
            js("window.igResposta && window.igResposta(" + id + "," + status + "," + JSONObject.quote(corpo == null ? "" : corpo) + ")");
        }
    }

    // ---------- compartilhar a partir do Instagram ----------

    @Override
    protected void onResume() {
        super.onResume();
        if (paginaPronta) web.postDelayed(() -> js("window.aoVoltarAoApp && aoVoltarAoApp()"), 400);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        tratarIntent(intent);
        entregarCompartilhado();
    }

    @SuppressWarnings("deprecation")
    private String acaoPendente = null;
    private volatile boolean emTrabalho = false;

    // fora da tela, o Android avisa a página do Instagram que ela ficou invisível e ela para de carregar.
    // Enquanto há leitura em andamento, a página escondida continua "visível" para seguir carregando.
    @Override
    protected void onStop() {
        super.onStop();
        if (emTrabalho && ig != null) {
            ig.postDelayed(() -> {
                try { ig.onResume(); ig.resumeTimers(); ig.dispatchWindowVisibilityChanged(View.VISIBLE); } catch (Exception ignored) { }
            }, 400);
        }
    }

    private void tratarIntent(Intent intent) {
        if (intent == null) return;
        String acao = intent.getStringExtra("acao");
        String abrir = intent.getStringExtra("abrir");
        if (acao != null || abrir != null) {
            String c = acao != null ? "window.pararTudo && pararTudo()" : "window.abrirDoAviso && abrirDoAviso(" + JSONObject.quote(abrir) + ")";
            intent.removeExtra("acao"); intent.removeExtra("abrir");
            if (paginaPronta) js(c); else acaoPendente = c;
            return;
        }
        String tipo = intent.getType() == null ? "" : intent.getType();
        boolean midia = tipo.startsWith("video/") || tipo.startsWith("audio/");
        if (midia && Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            ArrayList<Uri> us = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (us != null && !us.isEmpty()) receberArquivos(us, false);
            return;
        }
        if (midia && Intent.ACTION_SEND.equals(intent.getAction())) {
            Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) { List<Uri> l = new ArrayList<>(); l.add(u); receberArquivos(l, false); }
            return;
        }
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            String t = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (t != null) compartilhadoPendente = t;
        }
    }

    private void entregarCompartilhado() {
        if (paginaPronta && acaoPendente != null) { String c = acaoPendente; acaoPendente = null; js(c); }
        if (paginaPronta && arquivosPendentes != null) {
            String a = arquivosPendentes;
            arquivosPendentes = null;
            js("window.aoArquivos && window.aoArquivos(" + JSONObject.quote(a) + ")");
        }
        if (!paginaPronta || compartilhadoPendente == null) return;
        String t = compartilhadoPendente;
        compartilhadoPendente = null;
        js("window.aoCompartilhar && window.aoCompartilhar(" + JSONObject.quote(t) + ")");
    }

    private void js(String codigo) {
        runOnUiThread(() -> web.evaluateJavascript(codigo, null));
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (igVisivel) {
            mostrarIg(false);
            return;
        }
        web.evaluateJavascript("window.voltar ? window.voltar() : false", v -> {
            if (!"true".equals(v)) finish();
        });
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == PEDIR_ARQUIVO) {
            List<Uri> us = new ArrayList<>();
            if (resultCode == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    for (int i = 0; i < data.getClipData().getItemCount(); i++) us.add(data.getClipData().getItemAt(i).getUri());
                } else if (data.getData() != null) us.add(data.getData());
            }
            if (us.isEmpty()) js("window.aoArquivos && window.aoArquivos('[]')");
            else receberArquivos(us, true);
            return;
        }
        if (requestCode == PEDIR_GOOGLE) {
            String tk = null, erro = "login cancelado";
            try {
                if (resultCode == RESULT_OK && data != null) {
                    AuthorizationResult r = Identity.getAuthorizationClient(this).getAuthorizationResultFromIntent(data);
                    tk = r.getAccessToken();
                }
            } catch (Exception e) { erro = String.valueOf(e.getMessage()); }
            if (tk != null) { gAcesso = tk; gExpira = System.currentTimeMillis() + 50 * 60 * 1000L; gPrefs().edit().putBoolean("conectado", true).apply(); }
            js("window.googleResposta && window.googleResposta(" + gPedidoId + "," + (tk != null) + "," + JSONObject.quote(tk != null ? "" : erro) + ")");
            return;
        }
        if (requestCode == 7) carregarIg();
        if (requestCode == 7) js("window.aoEntrar && window.aoEntrar(" + logado() + ")");
    }

    static boolean logado() {
        String c = CookieManager.getInstance().getCookie("https://www.instagram.com");
        return c != null && c.contains("sessionid=");
    }

    // ---------- Google Drive (só a permissão drive.file) ----------
    static final int PEDIR_GOOGLE = 41;
    volatile String gAcesso = null;
    volatile long gExpira = 0;
    int gPedidoId = 0;
    SharedPreferences gPrefs() { return getSharedPreferences("google", MODE_PRIVATE); }
    AuthorizationRequest gReq() {
        return AuthorizationRequest.builder().setRequestedScopes(java.util.Arrays.asList(new Scope("https://www.googleapis.com/auth/drive.file"))).build();
    }
    /** Token de acesso sem mostrar nada (fora da thread principal). Null se precisar entrar de novo. */
    String gTokenSilencioso(boolean forcar) {
        if (!forcar && gAcesso != null && System.currentTimeMillis() < gExpira) return gAcesso;
        if (!gPrefs().getBoolean("conectado", false)) return null;
        try {
            AuthorizationResult r = Tasks.await(Identity.getAuthorizationClient(this).authorize(gReq()), 30, java.util.concurrent.TimeUnit.SECONDS);
            if (r.hasResolution() || r.getAccessToken() == null) return null;
            gAcesso = r.getAccessToken();
            gExpira = System.currentTimeMillis() + 50 * 60 * 1000L;
            return gAcesso;
        } catch (Exception e) { return null; }
    }

    // ---------- ponte com a página ----------

    class Ponte {
        @JavascriptInterface
        public String googleEstado() {
            boolean c = gPrefs().getBoolean("conectado", false);
            return "{\"configurado\":true,\"conectado\":" + c + ",\"pc\":false}";
        }

        @JavascriptInterface
        public void googleEntrar(int id) {
            gPedidoId = id;
            runOnUiThread(() -> Identity.getAuthorizationClient(MainActivity.this).authorize(gReq())
                .addOnSuccessListener(r -> {
                    if (r.hasResolution()) {
                        try { startIntentSenderForResult(r.getPendingIntent().getIntentSender(), PEDIR_GOOGLE, null, 0, 0, 0, null); }
                        catch (Exception e) { js("window.googleResposta && window.googleResposta(" + id + ",false," + JSONObject.quote(String.valueOf(e.getMessage())) + ")"); }
                    } else {
                        gAcesso = r.getAccessToken(); gExpira = System.currentTimeMillis() + 50 * 60 * 1000L;
                        gPrefs().edit().putBoolean("conectado", true).apply();
                        js("window.googleResposta && window.googleResposta(" + id + ",true,'')");
                    }
                })
                .addOnFailureListener(e -> js("window.googleResposta && window.googleResposta(" + id + ",false," + JSONObject.quote(String.valueOf(e.getMessage())) + ")")));
        }

        @JavascriptInterface
        public void googleSair() {
            gAcesso = null; gExpira = 0;
            gPrefs().edit().putBoolean("conectado", false).apply();
        }

        @JavascriptInterface
        public boolean wifi() {
            try {
                ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
                NetworkCapabilities nc = cm.getNetworkCapabilities(cm.getActiveNetwork());
                return nc != null && (nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || nc.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET));
            } catch (Exception e) { return false; }
        }

        /** Pedido às APIs do Drive e do Sheets. O token é colocado aqui; corpo e resposta em base64. */
        @JavascriptInterface
        public void gapi(int id, String metodo, String url, String cabecalhosJson, String corpoB64) {
            new Thread(() -> {
                int status = 0;
                byte[] resp = new byte[0];
                try {
                    if (url == null || !(url.startsWith("https://www.googleapis.com/") || url.startsWith("https://sheets.googleapis.com/")))
                        throw new Exception("endereço não permitido");
                    for (int tent = 0; tent < 2; tent++) {
                        String tk = gTokenSilencioso(tent > 0);
                        if (tk == null) { status = 401; resp = "{\"error\":\"precisa entrar\"}".getBytes(StandardCharsets.UTF_8); break; }
                        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                        c.setConnectTimeout(20000);
                        c.setReadTimeout(180000);
                        String m = metodo == null ? "GET" : metodo;
                        if ("PATCH".equals(m)) { c.setRequestMethod("POST"); c.setRequestProperty("X-HTTP-Method-Override", "PATCH"); }
                        else c.setRequestMethod(m);
                        c.setRequestProperty("Authorization", "Bearer " + tk);
                        try {
                            JSONObject h = new JSONObject(cabecalhosJson == null || cabecalhosJson.isEmpty() ? "{}" : cabecalhosJson);
                            java.util.Iterator<String> it = h.keys();
                            while (it.hasNext()) { String k = it.next(); c.setRequestProperty(k, h.getString(k)); }
                        } catch (Exception ignored) {
                        }
                        if (corpoB64 != null && !corpoB64.isEmpty() && !"GET".equals(m) && !"DELETE".equals(m)) {
                            byte[] corpo = android.util.Base64.decode(corpoB64, android.util.Base64.NO_WRAP);
                            c.setDoOutput(true);
                            c.setFixedLengthStreamingMode(corpo.length);
                            try (OutputStream out = c.getOutputStream()) { out.write(corpo); }
                        }
                        status = c.getResponseCode();
                        InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                        ByteArrayOutputStream b = new ByteArrayOutputStream();
                        if (in != null) {
                            byte[] buf = new byte[16384];
                            int n;
                            while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
                            in.close();
                        }
                        resp = b.toByteArray();
                        if (status != 401) break;
                    }
                } catch (Exception e) {
                    resp = String.valueOf(e.getMessage()).getBytes(StandardCharsets.UTF_8);
                }
                js("window.gapiResposta && window.gapiResposta(" + id + "," + status + "," + JSONObject.quote(android.util.Base64.encodeToString(resp, android.util.Base64.NO_WRAP)) + ")");
            }).start();
        }

        @JavascriptInterface
        public boolean logado() {
            return MainActivity.logado();
        }

        @JavascriptInterface
        @SuppressWarnings("deprecation")
        public void entrar() {
            runOnUiThread(() -> startActivityForResult(new Intent(MainActivity.this, LoginActivity.class), 7));
        }

        @JavascriptInterface
        public void sair() {
            CookieManager.getInstance().removeAllCookies(null);
            CookieManager.getInstance().flush();
        }

        @JavascriptInterface
        public void copiar(String texto) {
            runOnUiThread(() -> {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                cm.setPrimaryClip(ClipData.newPlainText("Transcrição", texto));
            });
        }

        @JavascriptInterface
        public void igAbrir(String url) {
            if (url == null || !url.startsWith("https://www.instagram.com/")) return;
            runOnUiThread(() -> {
                igPronto = false;
                ig.loadUrl(url);
            });
        }

        @JavascriptInterface
        public boolean semEconomia() {
            try {
                android.os.PowerManager pm = (android.os.PowerManager) getSystemService(Context.POWER_SERVICE);
                return pm.isIgnoringBatteryOptimizations(getPackageName());
            } catch (Exception e) { return true; }
        }

        @JavascriptInterface
        public void pedirSemEconomia() {
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()));
                    startActivity(i);
                } catch (Exception e) {
                    try { startActivity(new Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); } catch (Exception ignored) { }
                }
            });
        }

        @JavascriptInterface
        public void trabalhando(boolean sim) { emTrabalho = sim; }

        @JavascriptInterface
        public void notificar(String tipo, String titulo, String texto, int atual, int total) {
            runOnUiThread(() -> {
                try {
                    android.app.NotificationManager nm = getSystemService(android.app.NotificationManager.class);
                    if ("inicio".equals(tipo)) {
                        if (android.os.Build.VERSION.SDK_INT >= 33
                                && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 9);
                        }
                        Intent i = new Intent(MainActivity.this, Trabalho.class);
                        i.putExtra("titulo", titulo); i.putExtra("texto", texto);
                        i.putExtra("atual", atual); i.putExtra("total", total);
                        startForegroundService(i);
                    } else if ("progresso".equals(tipo)) {
                        nm.notify(Trabalho.ID_PROGRESSO, Trabalho.progresso(MainActivity.this, titulo, texto, atual, total));
                    } else if ("fim".equals(tipo)) {
                        stopService(new Intent(MainActivity.this, Trabalho.class));
                        nm.cancel(Trabalho.ID_PROGRESSO);
                        nm.notify(Trabalho.ID_PRONTO, Trabalho.pronto(MainActivity.this, titulo, texto));
                    } else if (tipo != null && tipo.startsWith("pronto:")) {
                        int cod = (Trabalho.seqPronto++) % 40;
                        nm.notify(Trabalho.ID_PRONTO + 10 + cod, Trabalho.pronto(MainActivity.this, titulo, texto, tipo.substring(7), cod));
                    } else if ("parar".equals(tipo)) {
                        stopService(new Intent(MainActivity.this, Trabalho.class));
                        nm.cancel(Trabalho.ID_PROGRESSO);
                    }
                } catch (Exception ignored) {
                }
            });
        }

        /** Pergunta de texto ao Groq (usado para sugerir perfis por nicho). Responde em window.groqResposta. */
        @JavascriptInterface
        public void groqChat(int id, String corpoJson, String chave) {
            new Thread(() -> {
                int status = 0;
                String corpo;
                try {
                    HttpURLConnection c = (HttpURLConnection) new URL("https://api.groq.com/openai/v1/chat/completions").openConnection();
                    c.setDoOutput(true);
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(90000);
                    c.setRequestMethod("POST");
                    c.setRequestProperty("Authorization", "Bearer " + chave);
                    c.setRequestProperty("Content-Type", "application/json");
                    try (OutputStream out = c.getOutputStream()) {
                        out.write(corpoJson.getBytes(StandardCharsets.UTF_8));
                    }
                    status = c.getResponseCode();
                    InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                    ByteArrayOutputStream b = new ByteArrayOutputStream();
                    if (in != null) {
                        byte[] buf = new byte[8192];
                        int n;
                        while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
                        in.close();
                    }
                    corpo = b.toString("UTF-8");
                } catch (Exception e) {
                    corpo = String.valueOf(e.getMessage());
                }
                js("window.groqResposta && window.groqResposta(" + id + "," + status + "," + JSONObject.quote(corpo) + ")");
            }).start();
        }

        /** Pedido HTTP genérico para as IAs (Gemini e Groq). Responde em window.httpResposta. */
        @JavascriptInterface
        public void http(int id, String metodo, String url, String cabecalhosJson, String corpo) {
            new Thread(() -> {
                int status = 0;
                String resp;
                try {
                    if (url == null || !(url.startsWith("https://generativelanguage.googleapis.com/") || url.startsWith("https://api.groq.com/")))
                        throw new Exception("endereço não permitido");
                    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(120000);
                    c.setRequestMethod("POST".equals(metodo) ? "POST" : "GET");
                    try {
                        JSONObject h = new JSONObject(cabecalhosJson == null || cabecalhosJson.isEmpty() ? "{}" : cabecalhosJson);
                        java.util.Iterator<String> it = h.keys();
                        while (it.hasNext()) { String k = it.next(); c.setRequestProperty(k, h.getString(k)); }
                    } catch (Exception ignored) {
                    }
                    if ("POST".equals(metodo)) {
                        c.setDoOutput(true);
                        try (OutputStream out = c.getOutputStream()) {
                            out.write((corpo == null ? "" : corpo).getBytes(StandardCharsets.UTF_8));
                        }
                    }
                    status = c.getResponseCode();
                    InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                    ByteArrayOutputStream b = new ByteArrayOutputStream();
                    if (in != null) {
                        byte[] buf = new byte[8192];
                        int n;
                        while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
                        in.close();
                    }
                    resp = b.toString("UTF-8");
                } catch (Exception e) {
                    resp = String.valueOf(e.getMessage());
                }
                js("window.httpResposta && window.httpResposta(" + id + "," + status + "," + JSONObject.quote(resp) + ")");
            }).start();
        }

        /** Lista os modelos que a chave do Groq pode usar. Responde em window.groqResposta. */
        @JavascriptInterface
        public void groqModelos(int id, String chave) {
            new Thread(() -> {
                int status = 0;
                String corpo;
                try {
                    HttpURLConnection c = (HttpURLConnection) new URL("https://api.groq.com/openai/v1/models").openConnection();
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(30000);
                    c.setRequestProperty("Authorization", "Bearer " + chave);
                    status = c.getResponseCode();
                    InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                    ByteArrayOutputStream b = new ByteArrayOutputStream();
                    if (in != null) {
                        byte[] buf = new byte[8192];
                        int n;
                        while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
                        in.close();
                    }
                    corpo = b.toString("UTF-8");
                } catch (Exception e) {
                    corpo = String.valueOf(e.getMessage());
                }
                js("window.groqResposta && window.groqResposta(" + id + "," + status + "," + JSONObject.quote(corpo) + ")");
            }).start();
        }

        @JavascriptInterface
        public void groq(int id, String wavBase64, String chave, String idioma) {
            new Thread(() -> {
                int status = 0;
                String corpo;
                try {
                    byte[] audio = android.util.Base64.decode(wavBase64, android.util.Base64.DEFAULT);
                    String limite = "----transcritor" + System.nanoTime();
                    HttpURLConnection c = (HttpURLConnection) new URL("https://api.groq.com/openai/v1/audio/transcriptions").openConnection();
                    c.setDoOutput(true);
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(120000);
                    c.setRequestMethod("POST");
                    c.setRequestProperty("Authorization", "Bearer " + chave);
                    c.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + limite);
                    try (OutputStream out = c.getOutputStream()) {
                        StringBuilder campos = new StringBuilder();
                        // "pt|whisper-large-v3": idioma e modelo (o app troca de modelo quando um bate o limite grátis)
                        String lingua = idioma == null ? "" : idioma, modelo = "whisper-large-v3-turbo";
                        int barra = lingua.indexOf('|');
                        if (barra >= 0) { modelo = lingua.substring(barra + 1); lingua = lingua.substring(0, barra); }
                        String[][] f = lingua.isEmpty() || "auto".equals(lingua)
                                ? new String[][]{{"model", modelo}, {"response_format", "verbose_json"}, {"temperature", "0"}}
                                : new String[][]{{"model", modelo}, {"response_format", "verbose_json"}, {"temperature", "0"}, {"language", lingua}};
                        for (String[] kv : f) {
                            campos.append("--").append(limite).append("\r\n")
                                    .append("Content-Disposition: form-data; name=\"").append(kv[0]).append("\"\r\n\r\n")
                                    .append(kv[1]).append("\r\n");
                        }
                        campos.append("--").append(limite).append("\r\n")
                                .append("Content-Disposition: form-data; name=\"file\"; filename=\"audio.wav\"\r\n")
                                .append("Content-Type: audio/wav\r\n\r\n");
                        out.write(campos.toString().getBytes(StandardCharsets.UTF_8));
                        out.write(audio);
                        out.write(("\r\n--" + limite + "--\r\n").getBytes(StandardCharsets.UTF_8));
                    }
                    status = c.getResponseCode();
                    InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                    ByteArrayOutputStream b = new ByteArrayOutputStream();
                    if (in != null) {
                        byte[] buf = new byte[8192];
                        int n;
                        while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
                        in.close();
                    }
                    corpo = b.toString("UTF-8");
                } catch (Exception e) {
                    corpo = String.valueOf(e.getMessage());
                }
                js("window.groqResposta && window.groqResposta(" + id + "," + status + "," + JSONObject.quote(corpo) + ")");
            }).start();
        }

        @JavascriptInterface
        @SuppressWarnings("deprecation")
        public void escolherArquivo() {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"video/*", "audio/*"});
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try {
                    startActivityForResult(i, PEDIR_ARQUIVO);
                } catch (Exception e) {
                    Intent g = new Intent(Intent.ACTION_GET_CONTENT);
                    g.setType("video/*");
                    g.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    startActivityForResult(g, PEDIR_ARQUIVO);
                }
            });
        }

        @JavascriptInterface
        public void salvarAudio(String uri, String nome) {
            new Thread(() -> {
                String msg;
                boolean ok = false;
                try {
                    gravarAudio(Uri.parse(uri), nome);
                    ok = true;
                    msg = "Áudio salvo em Downloads/Transcritor";
                } catch (Exception e) {
                    msg = "Não consegui extrair o áudio: " + e.getMessage();
                }
                js("window.aoSalvarAudio && window.aoSalvarAudio(" + ok + "," + JSONObject.quote(msg) + ")");
            }).start();
        }

        /** Extrator: copia a faixa de áudio (sem perder qualidade) e avisa a página com o tamanho. */
        @JavascriptInterface
        public void extrairPara(int id, String uri, String nome) {
            new Thread(() -> {
                boolean ok = false;
                String msg;
                long tam = 0;
                try {
                    Uri d = gravarAudio(Uri.parse(uri), nome);
                    try (android.database.Cursor c = getContentResolver().query(d, new String[]{MediaStore.MediaColumns.SIZE}, null, null, null)) {
                        if (c != null && c.moveToFirst()) tam = c.getLong(0);
                    } catch (Exception ignored) {
                    }
                    ok = true;
                    msg = "Salvo em Downloads/Transcritor";
                } catch (Exception e) {
                    msg = "Não consegui extrair o áudio: " + e.getMessage();
                }
                js("window.aoExtraido && window.aoExtraido(" + id + "," + ok + "," + JSONObject.quote(msg) + "," + tam + ")");
            }).start();
        }

        /** Extrator: grava um arquivo gerado na página (ex.: áudio .webm leve) em Downloads/Transcritor. */
        @JavascriptInterface
        public boolean salvarBinario(String nome, String mime, String base64) {
            try {
                byte[] dados = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, nome);
                v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Transcritor");
                Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (u == null) return false;
                try (OutputStream out = getContentResolver().openOutputStream(u)) {
                    out.write(dados);
                }
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        /** Atualização pelo GitHub: baixa o APK da versão nova e abre o instalador do Android. */
        @JavascriptInterface
        public void atualizar(String url, String tag) {
            if (url == null || !url.startsWith("https://github.com/danielsoaresbarboza-debug/transcritor/")) return;
            new Thread(() -> {
                try {
                    File dir = new File(getCacheDir(), "atualizacao");
                    dir.mkdirs();
                    File apk = new File(dir, "Transcritor-" + tag.replaceAll("[^A-Za-z0-9.]", "") + ".apk");
                    File pronto = new File(dir, apk.getName() + ".ok");
                    if (!pronto.exists()) {
                        File[] velhos = dir.listFiles();
                        if (velhos != null) for (File f : velhos) f.delete();
                        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                        c.setInstanceFollowRedirects(true);
                        c.setConnectTimeout(20000);
                        c.setReadTimeout(60000);
                        int st = c.getResponseCode();
                        if (st != 200) throw new Exception("GitHub respondeu " + st);
                        long total = c.getContentLengthLong(), lido = 0;
                        int ultimo = -1;
                        try (InputStream in = c.getInputStream(); OutputStream out = new java.io.FileOutputStream(apk)) {
                            byte[] b = new byte[65536];
                            int n;
                            while ((n = in.read(b)) > 0) {
                                out.write(b, 0, n);
                                lido += n;
                                int pct = total > 0 ? (int) (lido * 100 / total) : -1;
                                if (pct != ultimo && pct % 5 == 0) {
                                    ultimo = pct;
                                    js("window.aoAtualizacao && window.aoAtualizacao('baixando'," + pct + ")");
                                }
                            }
                        }
                        pronto.createNewFile();
                    }
                    runOnUiThread(() -> {
                        if (!getPackageManager().canRequestPackageInstalls()) {
                            js("window.aoAtualizacao && window.aoAtualizacao('permissao',0)");
                            try {
                                startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                        Uri.parse("package:" + getPackageName())));
                            } catch (Exception ignored) {
                            }
                            return;
                        }
                        Uri u = androidx.core.content.FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".arquivos", apk);
                        Intent i = new Intent(Intent.ACTION_VIEW);
                        i.setDataAndType(u, "application/vnd.android.package-archive");
                        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(i);
                        js("window.aoAtualizacao && window.aoAtualizacao('instalando',100)");
                    });
                } catch (Exception e) {
                    js("window.aoAtualizacao && window.aoAtualizacao('erro',0," + JSONObject.quote(String.valueOf(e.getMessage())) + ")");
                }
            }).start();
        }

        @JavascriptInterface
        public void igMostrar(boolean sim) {
            mostrarIg(sim);
        }

        @JavascriptInterface
        public void igRolar() {
            runOnUiThread(() -> ig.evaluateJavascript(
                    "window.scrollBy(0,Math.max(1500,document.body.scrollHeight));window.__tcVarre&&__tcVarre();", null));
        }

        /** O Instagram às vezes só carrega mais posts se a página subir um pouco e descer de novo. */
        @JavascriptInterface
        public void igRolarVolta() {
            runOnUiThread(() -> ig.evaluateJavascript(
                    "window.scrollBy(0,-2500);setTimeout(function(){window.scrollTo(0,document.body.scrollHeight);window.__tcVarre&&__tcVarre();},700);", null));
        }

        /** Lê o texto de uma imagem (capa ou página de carrossel) no próprio celular, sem internet. */
        @JavascriptInterface
        public void ocr(int id, String base64) {
            new Thread(() -> {
                String texto = "";
                try {
                    byte[] d = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
                    Bitmap bm = BitmapFactory.decodeByteArray(d, 0, d.length);
                    if (bm != null) {
                        Text t = Tasks.await(leitor().process(InputImage.fromBitmap(bm, 0)), 20, TimeUnit.SECONDS);
                        texto = t.getText();
                        bm.recycle();
                    }
                } catch (Throwable ignored) {
                }
                js("window.aoOcr && window.aoOcr(" + id + "," + JSONObject.quote(texto) + ")");
            }).start();
        }

        /** OCR com estrutura: blocos e linhas com posição, altura e confiança (para separar headline de outros textos). */
        @JavascriptInterface
        public void ocrBlocos(int id, String base64) {
            new Thread(() -> {
                String saida = "{}";
                try {
                    byte[] d = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
                    Bitmap bm = BitmapFactory.decodeByteArray(d, 0, d.length);
                    if (bm != null) {
                        Text t = Tasks.await(leitor().process(InputImage.fromBitmap(bm, 0)), 20, TimeUnit.SECONDS);
                        JSONObject o = new JSONObject();
                        o.put("largura", bm.getWidth());
                        o.put("altura", bm.getHeight());
                        o.put("motor", "mlkit-latin");
                        org.json.JSONArray linhas = new org.json.JSONArray();
                        int bi = 0;
                        for (Text.TextBlock b : t.getTextBlocks()) {
                            for (Text.Line l : b.getLines()) {
                                android.graphics.Rect r = l.getBoundingBox();
                                JSONObject j = new JSONObject();
                                j.put("texto", l.getText());
                                j.put("bloco", bi);
                                if (r != null) { j.put("x", r.left); j.put("y", r.top); j.put("w", r.width()); j.put("h", r.height()); }
                                try {
                                    Object c = l.getClass().getMethod("getConfidence").invoke(l);
                                    if (c instanceof Float) j.put("conf", (double) (Float) c);
                                } catch (Throwable ignored) {
                                }
                                linhas.put(j);
                            }
                            bi++;
                        }
                        o.put("linhas", linhas);
                        saida = o.toString();
                        bm.recycle();
                    }
                } catch (Throwable e) {
                    try { saida = new JSONObject().put("erro", String.valueOf(e.getMessage())).toString(); } catch (Exception ignored) { }
                }
                js("window.aoOcrBlocos && window.aoOcrBlocos(" + id + "," + JSONObject.quote(saida) + ")");
            }).start();
        }

        /** Grava um arquivo numa subpasta de Downloads/Transcritor (ex.: perfil-data/imagens). */
        @JavascriptInterface
        public boolean salvarEm(String subpasta, String nome, String mime, String base64) {
            try {
                byte[] dados = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
                String sub = subpasta == null ? "" : subpasta.replaceAll("[^A-Za-z0-9._/ -]", "_").replace("..", "_");
                return inserirDownload(nome, mime, sub, dados) != null;
            } catch (Exception e) {
                return false;
            }
        }

        /** Arquivo grande (ex.: .zip do pacote) chega em pedaços: início, partes e fim. */
        @JavascriptInterface
        public void binInicio(String nome) {
            synchronized (MainActivity.this) {
                try {
                    if (binSaida != null) binSaida.close();
                } catch (Exception ignored) {
                }
                binSaida = null;
                binNome = nome.replaceAll("[\\/:*?\"<>|]", "_");
                try {
                    File dir = new File(getCacheDir(), "pacote");
                    dir.mkdirs();
                    File[] velhos = dir.listFiles();
                    if (velhos != null) for (File f : velhos) f.delete();
                    binArquivo = new File(dir, binNome);
                    binSaida = new java.io.FileOutputStream(binArquivo);
                } catch (Exception e) {
                    binArquivo = null;
                }
            }
        }

        @JavascriptInterface
        public void binParte(String base64) {
            synchronized (MainActivity.this) {
                try {
                    if (binSaida != null) binSaida.write(android.util.Base64.decode(base64, android.util.Base64.DEFAULT));
                } catch (Exception ignored) {
                }
            }
        }

        @JavascriptInterface
        public boolean binFim(String mime, boolean compartilhar) {
            Uri u;
            synchronized (MainActivity.this) {
                try {
                    if (binSaida == null || binArquivo == null) return false;
                    binSaida.close();
                    binSaida = null;
                    u = inserirDownload(binNome, mime, "", lerArquivo(binArquivo));
                    binArquivo.delete();
                } catch (Exception e) {
                    return false;
                }
            }
            if (u == null) return false;
            if (compartilhar) {
                final Uri fu = u;
                runOnUiThread(() -> {
                    try {
                        Intent i = new Intent(Intent.ACTION_SEND);
                        i.setType(mime);
                        i.putExtra(Intent.EXTRA_STREAM, fu);
                        i.putExtra(Intent.EXTRA_SUBJECT, binNome);
                        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        startActivity(Intent.createChooser(i, "Enviar pacote"));
                    } catch (Exception ignored) {
                    }
                });
            }
            return true;
        }

        @JavascriptInterface
        public void igPedirEstado() {
            runOnUiThread(() -> ig.evaluateJavascript("window.__tcVarre&&__tcVarre();window.__tcEstado&&__tcEstado();", null));
        }

        @JavascriptInterface
        public void igFetch(int id, String caminho) {
            igBuscar(id, caminho);
        }

        @JavascriptInterface
        public String colar() {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                ClipData c = cm.getPrimaryClip();
                if (c == null || c.getItemCount() == 0) return "";
                CharSequence t = c.getItemAt(0).coerceToText(MainActivity.this);
                return t == null ? "" : t.toString();
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public String versao() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void aviso(String texto) {
            runOnUiThread(() -> Toast.makeText(MainActivity.this, texto, Toast.LENGTH_SHORT).show());
        }

        @JavascriptInterface
        public void toque() {
            runOnUiThread(() -> web.performHapticFeedback(HapticFeedbackConstants.CONTEXT_CLICK));
        }

        @JavascriptInterface
        public void manterTelaLigada(boolean sim) {
            runOnUiThread(() -> {
                if (sim) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        @JavascriptInterface
        public void abrirLink(String url) {
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public String salvar(String nome, String conteudo) {
            Uri u = gravar(nome, conteudo);
            return u == null ? "" : u.toString();
        }

        @JavascriptInterface
        public void compartilhar(String nome, String conteudo) {
            Uri u = gravar(nome, conteudo);
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_SEND);
                i.setType("text/plain");
                i.putExtra(Intent.EXTRA_SUBJECT, nome);
                if (u != null) {
                    i.putExtra(Intent.EXTRA_STREAM, u);
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } else {
                    i.putExtra(Intent.EXTRA_TEXT, conteudo);
                }
                startActivity(Intent.createChooser(i, "Enviar transcrições"));
            });
        }

        @JavascriptInterface
        public void compartilharTexto(String conteudo) {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_SEND);
                i.setType("text/plain");
                i.putExtra(Intent.EXTRA_TEXT, conteudo);
                startActivity(Intent.createChooser(i, "Enviar texto"));
            });
        }
    }

    private java.io.FileOutputStream binSaida = null;
    private File binArquivo = null;
    private String binNome = "";
    private TextRecognizer leitorTexto = null;

    private synchronized TextRecognizer leitor() {
        if (leitorTexto == null) leitorTexto = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
        return leitorTexto;
    }

    private static byte[] lerArquivo(File f) throws java.io.IOException {
        try (InputStream in = new FileInputStream(f); ByteArrayOutputStream out = new ByteArrayOutputStream((int) Math.max(1024, f.length()))) {
            byte[] b = new byte[65536];
            int n;
            while ((n = in.read(b)) > 0) out.write(b, 0, n);
            return out.toByteArray();
        }
    }

    /** Grava em Downloads/Transcritor[/subpasta]. Se já existir com o mesmo nome, substitui. */
    private Uri inserirDownload(String nome, String mime, String subpasta, byte[] dados) {
        try {
            String rel = Environment.DIRECTORY_DOWNLOADS + "/Transcritor" + (subpasta == null || subpasta.isEmpty() ? "" : "/" + subpasta);
            Uri u = null;
            try (android.database.Cursor c = getContentResolver().query(MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                    new String[]{MediaStore.MediaColumns._ID},
                    MediaStore.MediaColumns.DISPLAY_NAME + "=? AND " + MediaStore.MediaColumns.RELATIVE_PATH + "=?",
                    new String[]{nome, rel + "/"}, null)) {
                if (c != null && c.moveToFirst())
                    u = android.content.ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, c.getLong(0));
            } catch (Exception ignored) {
            }
            if (u == null) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, nome);
                v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, rel);
                u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (u == null) return null;
            }
            try (OutputStream out = getContentResolver().openOutputStream(u, "wt")) {
                out.write(dados);
            }
            return u;
        } catch (Exception e) {
            return null;
        }
    }

    private Uri gravar(String nome, String conteudo) {
        try {
            String pasta = Environment.DIRECTORY_DOWNLOADS + "/Transcritor/";
            try (android.database.Cursor c = getContentResolver().query(MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                    new String[]{MediaStore.MediaColumns._ID},
                    MediaStore.MediaColumns.DISPLAY_NAME + "=? AND " + MediaStore.MediaColumns.RELATIVE_PATH + "=?",
                    new String[]{nome, pasta}, null)) {
                if (c != null && c.moveToFirst()) {
                    Uri existente = android.content.ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, c.getLong(0));
                    try (OutputStream out = getContentResolver().openOutputStream(existente, "wt")) {
                        out.write(conteudo.getBytes(StandardCharsets.UTF_8));
                    }
                    return existente;
                }
            } catch (Exception ignored) {
            }
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, nome);
            v.put(MediaStore.MediaColumns.MIME_TYPE, "text/markdown");
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Transcritor");
            Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (u == null) return null;
            try (OutputStream out = getContentResolver().openOutputStream(u)) {
                out.write(conteudo.getBytes(StandardCharsets.UTF_8));
            }
            return u;
        } catch (Exception e) {
            return null;
        }
    }
}
