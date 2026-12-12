// File access. In the desktop app this goes through the small `host` API that electron/preload.js
// exposes; in a plain browser (used for development and tests) it falls back to pickers and downloads.

import { makeZip } from './zip.js';

const host = typeof window !== 'undefined' && window.host ? window.host : null;
export const isDesktop = !!host;

function download(name, data, type) {
  const blob = new Blob([data], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function pickFile(accept) {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = accept;
    input.addEventListener('change', () => resolve(input.files && input.files[0] ? input.files[0] : null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

/** -> { path, text } | null */
export async function openProjectFile() {
  if (host) return host.openProject();
  const file = await pickFile('.actrack,application/json');
  return file ? { path: null, name: file.name, text: await file.text() } : null;
}

/** Save to `path`, or ask where when it is null. -> path (or file name in a browser) | null */
export async function saveProjectFile(path, text, suggestedName) {
  if (host) return host.saveProject({ path, text, suggestedName });
  download(suggestedName, text, 'application/json');
  return suggestedName;
}

/** Ask where to save a binary file. -> path | null */
export async function saveBinary(defaultName, label, extension, bytes) {
  if (host) return host.saveFile({ defaultName, label, extension, data: bytes });
  download(defaultName, bytes, 'application/octet-stream');
  return defaultName;
}

/** Pick an image. -> File | null (works the same in both modes) */
export const pickImage = () => pickFile('image/*');

export const findAssettoCorsa = async () => (host ? host.findAssettoCorsa() : null);
export const pickFolder = async (title, defaultPath) => (host ? host.pickFolder({ title, defaultPath }) : null);
const quiet = promise => { Promise.resolve(promise).catch(err => console.warn(err)); };
export const reveal = path => { if (host) quiet(host.reveal(path)); };
export const setWindowState = state => { if (host) quiet(host.setState(state)); };
/** Commands the desktop shell sends to the page (currently only 'save-and-close'). */
export const onCommand = cb => { if (host && host.onCommand) host.onCommand(cb); };
export const closeWindow = () => { if (host) quiet(host.closeWindow()); };
export const findBlender = async () => (host ? host.findBlender() : null);
export const convertToBlend = async (glbPath) => (host ? host.convertToBlend({ glbPath }) : { ok: false, error: 'Only available in the desktop app.' });

/**
 * Write a track folder. Desktop: into <tracksDir>\<slug>\ (asks before touching a folder this app
 * did not create: returns { needsConfirm } unless force is set). Browser: one .zip download.
 */
export async function exportTrack(tracksDir, slug, files, force) {
  if (host) return host.exportTrack({ tracksDir, slug, files, force: !!force });
  download(`${slug}.zip`, makeZip(files.map(f => ({ path: `${slug}/${f.path}`, data: f.data }))), 'application/zip');
  return { ok: true, target: `${slug}.zip`, zipped: true };
}

export const recovery = {
  write: text => (host ? host.writeRecovery(text) : Promise.resolve()),
  read: () => (host ? host.readRecovery() : Promise.resolve(null)),
  clear: () => { if (host) quiet(host.clearRecovery()); }
};
