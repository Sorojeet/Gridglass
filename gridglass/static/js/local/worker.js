// The phone engine in a background thread: shim.js posts { id, msg }, and gets back { id, reply } or { id, crash }.
import { dispatch } from './host.js';

self.onmessage = async (event) => {
  const { id, msg } = event.data;
  try {
    self.postMessage({ id, reply: await dispatch(msg) });
  } catch (err) {
    self.postMessage({ id, crash: String(err && err.stack ? err.stack : err) });
  }
};
self.postMessage({ hello: true });
