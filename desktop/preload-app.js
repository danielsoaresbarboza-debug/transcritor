'use strict';
// Ponte do app: imita o objeto "Android" que o app usa no celular.
const { contextBridge, ipcRenderer } = require('electron');
const sinc = (n) => (...a) => ipcRenderer.sendSync('sinc', n, a);
const assinc = (n) => (...a) => { ipcRenderer.send('assinc', n, a); };
const Android = {};
['logado', 'colar', 'versao', 'plataforma', 'salvar', 'salvarEm', 'salvarBinario', 'binInicio', 'binParte', 'binFim', 'googleEstado', 'googleConfig', 'wifi', 'sistema'].forEach((n) => { Android[n] = sinc(n); });
['entrar', 'sair', 'copiar', 'igAbrir', 'igMostrar', 'igRolar', 'igRolarVolta', 'igPedirEstado', 'igFetch', 'aviso', 'toque',
  'manterTelaLigada', 'abrirLink', 'compartilhar', 'compartilharTexto', 'notificar', 'groq', 'groqChat', 'groqModelos', 'ocr', 'http', 'ocrBlocos', 'atualizar', 'procurarVersao', 'avisarVertex', 'googleEntrar', 'googleSair', 'gapi'].forEach((n) => { Android[n] = assinc(n); });
contextBridge.exposeInMainWorld('Android', Android);
