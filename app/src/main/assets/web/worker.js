// Transcrição local com Whisper (roda dentro do celular, sem servidor)
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';

// o modelo "rápida" já vem dentro do app (pasta modelos/); o "precisa" ainda é baixado da internet
env.allowLocalModels = true;
env.localModelPath = new URL('./modelos/', self.location.href).href;
env.allowRemoteModels = true;
env.useBrowserCache = true;
// usa mais núcleos do processador quando o navegador permite (no PC o app roda isolado e libera os threads)
try {
  const nucleos = (self.navigator && self.navigator.hardwareConcurrency) || 4;
  if (self.crossOriginIsolated && env.backends && env.backends.onnx && env.backends.onnx.wasm) env.backends.onnx.wasm.numThreads = Math.max(1, Math.min(6, nucleos - 1));
} catch (e) {}

const MODELOS = {
  rapida: 'onnx-community/whisper-base',
  precisa: 'onnx-community/whisper-small',
};

let pipe = null;
let chaveAtual = null;
let carregando = null;

function progresso(p) {
  if (p.status === 'progress' && p.total) {
    postMessage({ tipo: 'progresso', arquivo: p.file, carregado: p.loaded, total: p.total });
  }
}

async function criar(id, device) {
  if (device === 'webgpu') {
    return pipeline('automatic-speech-recognition', id, {
      device: 'webgpu',
      dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
      progress_callback: progresso,
    });
  }
  return pipeline('automatic-speech-recognition', id, {
    device: 'wasm',
    dtype: 'q8',
    progress_callback: progresso,
  });
}

async function carregar(qualidade, gpu) {
  const id = MODELOS[qualidade] || MODELOS.rapida;
  const chave = id + (gpu ? ':gpu' : ':cpu');
  if (pipe && chaveAtual === chave) return;
  if (carregando && carregando.chave === chave) return carregando.promessa;

  const promessa = (async () => {
    if (pipe) {
      try { await pipe.dispose(); } catch (e) {}
      pipe = null;
    }
    postMessage({ tipo: 'carregando' });
    let device = 'wasm';
    // GPU desativada: exigia baixar outro modelo de ~209 MB; o modelo que vem no app roda no processador
    if (false && gpu && self.navigator && self.navigator.gpu) {
      try {
        const a = await self.navigator.gpu.requestAdapter();
        if (a) device = 'webgpu';
      } catch (e) {}
    }
    // sinal de vida enquanto o modelo é preparado (pode levar mais de um minuto num tablet)
    const vivo = setInterval(() => postMessage({ tipo: 'vivo' }), 4000);
    try {
      pipe = await criar(id, device);
    } catch (e) {
      if (device !== 'webgpu') throw e;
      device = 'wasm';
      pipe = await criar(id, device);
    } finally {
      clearInterval(vivo);
    }
    chaveAtual = chave;
    postMessage({ tipo: 'pronto', device });
  })();
  carregando = { chave, promessa };
  try {
    await promessa;
  } finally {
    carregando = null;
  }
}

const IDIOMAS = { pt: 'portuguese', en: 'english', es: 'spanish' };

onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.tipo === 'carregar') {
      await carregar(m.qualidade, m.gpu);
    } else if (m.tipo === 'transcrever') {
      await carregar(m.qualidade, m.gpu);
      const opcoes = { task: 'transcribe', chunk_length_s: 30, stride_length_s: 5, return_timestamps: true };
      if (IDIOMAS[m.idioma]) opcoes.language = IDIOMAS[m.idioma];
      let saida;
      try { saida = await pipe(m.audio, opcoes); }
      catch (e) { delete opcoes.return_timestamps; saida = await pipe(m.audio, opcoes); }
      const lista = Array.isArray(saida) ? saida : [saida];
      const texto = lista.map((s) => s.text).join(' ') || '';
      // trechos com tempo (início e fim em segundos)
      const trechos = [];
      for (const s of lista) for (const c of s.chunks || []) {
        const t = (c.text || '').replace(/\s+/g, ' ').trim();
        if (!t) continue;
        const ts = c.timestamp || [];
        trechos.push({ ini: typeof ts[0] === 'number' ? Math.round(ts[0] * 10) / 10 : null, fim: typeof ts[1] === 'number' ? Math.round(ts[1] * 10) / 10 : null, texto: t });
      }
      postMessage({ tipo: 'texto', id: m.id, texto: texto.replace(/\s+/g, ' ').trim(), trechos });
    }
  } catch (e) {
    postMessage({ tipo: 'erro', id: m.id, msg: String((e && e.message) || e) });
  }
};
