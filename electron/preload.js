'use strict';
// The only bridge between the page and the desktop shell: a fixed list of calls, each handled
// (and checked) in main.js. The page gets no Node.js and no general file access.
const { contextBridge, ipcRenderer } = require('electron');

const CALLS = [
  'openProject', 'saveProject', 'saveFile', 'findAssettoCorsa', 'pickFolder', 'reveal', 'setState', 'closeWindow',
  'exportTrack', 'findBlender', 'convertToBlend', 'writeRecovery', 'readRecovery', 'clearRecovery'
];

const host = {};
for (const name of CALLS) {
  host[name] = arg => ipcRenderer.invoke(name, arg).catch(err => {
    // Electron prefixes errors with "Error invoking remote method ...": keep only the message meant for people.
    throw new Error(String((err && err.message) || err).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, ''));
  });
}
host.onCommand = callback => { ipcRenderer.on('command', (event, command) => callback(String(command))); };

contextBridge.exposeInMainWorld('host', host);
