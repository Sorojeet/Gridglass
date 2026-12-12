// The Android app (android/): the page runs inside the app, which adds window.GGNative (NativeBridge.kt).
// Files cross in base64 chunks because a WebView can't save or share a Blob by itself, and can't read a
// file another app shared. On the website none of this runs: `native` is null.
const N = window.GGNative || null;
export const native = N;

const CHUNK = 512 * 1024; // bytes per crossing; matches NativeBridge.CHUNK
const waiting = new Map(); // id -> resolve, for save/share answers

window.ggNativeDone = (id, ok, message) => {
  const resolve = waiting.get(id);
  waiting.delete(id);
  resolve?.({ ok, message });
};

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}

async function handOver(blob, name, action) {
  const id = N.begin(name, blob.type || 'application/octet-stream');
  for (let at = 0; at < blob.size; at += CHUNK) {
    const bytes = new Uint8Array(await blob.slice(at, at + CHUNK).arrayBuffer());
    if (!N.append(id, toBase64(bytes))) throw new Error("Couldn't prepare the file.");
  }
  const answer = new Promise((resolve) => { waiting.set(id, resolve); });
  N[action](id);
  return answer;
}

/** Save to the phone's Downloads. Resolves { ok, message } (message is empty when the person cancelled). */
export function saveOnPhone(blob, name) { return handOver(blob, name, 'save'); }

/** Open Android's share sheet with the file. */
export function shareFromPhone(blob, name) { return handOver(blob, name, 'share'); }

/** Tell the app which theme the page shows, so the status bar matches. */
export function nativeTheme(theme) { try { N?.setTheme(theme); } catch { /* older app */ } }

/** The first screen is drawn: Android can drop its splash screen. */
export function nativeReady() { try { N?.ready(); } catch { /* older app */ } }

/** Google Play's own rating card (Google decides whether it shows). */
export function playReview() { try { N?.requestReview(); } catch { /* older app */ } }

/**
 * A file shared to the app (or opened with it): Android calls ggReceiveFile, the page reads the file in
 * chunks and hands it to [open] — the same path as choosing a file on the home screen.
 */
export function receiveFiles(open) {
  if (!N) return;
  window.ggReceiveFile = async (token, name, type, size) => {
    try {
      const parts = [];
      for (;;) {
        const chunk = N.read(token);
        if (!chunk) break;
        parts.push(fromBase64(chunk));
        await new Promise((r) => { setTimeout(r, 0); }); // let the screen breathe between chunks
      }
      if (!parts.length) throw new Error("Couldn't read that file.");
      await open(new File(parts, name, { type: type || guessType(name) }));
    } catch (err) {
      N.close(token);
      window.ggToast?.(err.message || "Couldn't open that file.", 'error');
    }
  };
}

function guessType(name) {
  const ext = name.split('.').pop().toLowerCase();
  return {
    csv: 'text/csv', tsv: 'text/tab-separated-values', txt: 'text/plain', json: 'application/json',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel',
  }[ext] || 'application/octet-stream';
}
