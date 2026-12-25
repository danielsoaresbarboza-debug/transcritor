'use strict';
// Página do Instagram: canal para o gancho mandar o que o site carregou.
const { ipcRenderer } = require('electron');
window.IGPonte = {
  dados: (t) => ipcRenderer.send('ig', 'dados', String(t || '')),
  estado: (t) => ipcRenderer.send('ig', 'estado', String(t || '')),
  resposta: (id, st, corpo) => ipcRenderer.send('ig', 'resposta', id, st, String(corpo || '')),
  acao: (t) => ipcRenderer.send('ig', 'acao', String(t || '')),
};
// o gancho entra antes dos scripts do site para ver as respostas que ele recebe
try {
  const fs = require('fs'), path = require('path');
  const codigo = fs.readFileSync(path.join(__dirname, 'web', 'ig-hook.js'), 'utf8');
  if (location.hostname.endsWith('instagram.com')) (0, eval)(codigo);
} catch (e) {}
