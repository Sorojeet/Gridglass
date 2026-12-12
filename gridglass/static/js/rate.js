// Ratings: 1-5 stars and an optional comment, sent to /api/v1/feedback.
// Asked once, after the second file someone downloads or shares; always available from "Rate Gridglass" on
// the home screen. Inside the Play Store app there is also a link to rate Gridglass on Google Play.
import { native, playReview } from './native.js';

const KEY = 'gg.rating';
const ASK_AFTER = 2;            // successful downloads/shares before asking
const ASK_AGAIN_DAYS = 21;      // after "Not now"
const PLAY_CARD_AFTER = 5;      // Android app: Google Play's rating card after the fifth
const PLAY_ID = 'com.gridglass.app';
const LABELS = ['', 'Poor', 'Not great', 'OK', 'Good', 'Excellent'];
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z"/></svg>';

let deps = { api: null, toast: () => {} };
export function initRating(d) { deps = d; noteAndroidLaunch(); }

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
function save(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode: we'll just ask again */ }
}

/** Opened from the Play Store app: its launch address carries ?source=android (older installs: the referrer). */
function noteAndroidLaunch() {
  const params = new URLSearchParams(location.search);
  const fromApp = params.get('source') === 'android' || document.referrer.startsWith(`android-app://${PLAY_ID}`);
  if (fromApp) {
    try { sessionStorage.setItem('gg.android', '1'); } catch { /* ignore */ }
  }
  if (params.has('source')) { // keep the address clean
    params.delete('source');
    const q = params.toString();
    history.replaceState(history.state, '', `${location.pathname}${q ? `?${q}` : ''}${location.hash}`);
  }
}

export function inAndroidApp() {
  if (native) return true;
  try { return sessionStorage.getItem('gg.android') === '1'; } catch { return false; }
}

/** Call after a download or share worked. Asks for a rating once, at a calm moment. */
export function noteSuccess(screen) {
  const s = load();
  s.done = (s.done || 0) + 1;
  save(s);
  // In the Android app, Google Play's own rating card, at a different moment from our own question.
  if (native && s.done === PLAY_CARD_AFTER) playReview();
  if (s.rated || s.done < ASK_AFTER) return;
  if (s.later && Date.now() - s.later < ASK_AGAIN_DAYS * 864e5) return;
  setTimeout(() => { if (!document.querySelector('dialog.rate[open]')) openRating(screen, true); }, 1400);
}

export function openRating(screen = '', asked = false) {
  const dlg = document.createElement('dialog');
  dlg.className = 'rate glass';
  dlg.setAttribute('aria-labelledby', 'rate-title');
  dlg.innerHTML = `
    <form method="dialog" class="rate-form">
      <h2 id="rate-title">How is Gridglass working for you?</h2>
      <fieldset class="rate-stars">
        <legend class="sr-only">Your rating, from 1 to 5 stars</legend>
        ${[1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="stars" value="${n}"><span class="sr-only">${n} star${n > 1 ? 's' : ''}: ${LABELS[n]}</span>${STAR}</label>`).join('')}
      </fieldset>
      <p class="rate-label" aria-hidden="true">Tap a star</p>
      <label class="field">
        <span class="field-label">What should we add or fix? <small>(optional)</small></span>
        <textarea name="comment" rows="3" maxlength="1000" placeholder="A tool you missed, something confusing, a bug…"></textarea>
      </label>
      <p class="hint">Don't include personal details. Your rating is stored with the app version, not your files.</p>
      <div class="rate-actions">
        <button class="btn btn-secondary" type="button" data-rate="later">${asked ? 'Not now' : 'Cancel'}</button>
        <button class="btn btn-primary" type="submit" data-rate="send" disabled>Send</button>
      </div>
    </form>`;
  document.body.append(dlg);
  const form = dlg.querySelector('form');
  const send = dlg.querySelector('[data-rate="send"]');
  const label = dlg.querySelector('.rate-label');
  const close = () => { dlg.close(); };
  dlg.addEventListener('close', () => dlg.remove());
  form.addEventListener('change', () => {
    const n = Number(form.stars.value);
    send.disabled = !n;
    label.textContent = n ? LABELS[n] : 'Tap a star';
    dlg.querySelectorAll('.rate-stars label').forEach((l, i) => l.classList.toggle('on', i < n));
  });
  dlg.querySelector('[data-rate="later"]').addEventListener('click', () => {
    if (asked) { const s = load(); s.later = Date.now(); save(s); }
    close();
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const stars = Number(form.stars.value);
    if (!stars) return;
    send.disabled = true;
    send.classList.add('busy');
    try {
      await deps.api('/feedback', { method: 'POST', body: {
        stars, comment: form.comment.value.trim(), source: inAndroidApp() ? 'android' : 'web', screen,
      } });
      const s = load(); s.rated = Date.now(); save(s);
      thanks(dlg);
    } catch (err) {
      deps.toast(err.message, 'error');
      send.disabled = false;
    } finally { send.classList.remove('busy'); }
  });
  dlg.showModal();
}

function thanks(dlg) {
  const play = inAndroidApp();
  dlg.innerHTML = `
    <div class="rate-form rate-thanks">
      <h2 id="rate-title">Thank you!</h2>
      <p>${play ? 'Your feedback helps us decide what to build next. You can also rate Gridglass on Google Play.' : 'Your feedback helps us decide what to build next.'}</p>
      <div class="rate-actions">
        ${play ? `<a class="btn btn-primary" href="market://details?id=${PLAY_ID}" data-rate="play">Rate on Google Play</a>` : ''}
        <button class="btn btn-secondary" type="button" data-rate="done">Done</button>
      </div>
    </div>`;
  dlg.querySelector('[data-rate="done"]').addEventListener('click', () => dlg.close());
  dlg.querySelector('[data-rate="play"]')?.addEventListener('click', () => setTimeout(() => dlg.close(), 300));
  dlg.querySelector('[data-rate="done"]').focus();
}
