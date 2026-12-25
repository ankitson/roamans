/** Pi: keys for what else needs the mouse, which the game holds, or Escape, which also leaves full screen.
 * Imported first by main.ts: it has to hear a key before the page's own guards and the engine do. */
import { setFullscreen } from './browserPreferences';

const root = document.documentElement;

/** Presses `code` for the engine, as its own key would. */
function tap(code: 'Escape' | 'F5' | 'F9', keyCode: number): void {
  const target = document.activeElement ?? document;
  const send = (type: string) => target.dispatchEvent(new KeyboardEvent(type, {
    code, key: code, keyCode, which: keyCode, bubbles: true, cancelable: true,
  }));
  send('keydown');
  window.setTimeout(() => send('keyup'), 60);
}

const keys: Record<string, { run: () => void; playing?: true }> = {
  '.': { run: () => tap('Escape', 27) },
  // The game's own keys for them; F5 pressed for real reloads the page. Only while the game holds the mouse: in a menu
  // they are typed, as in a save's name.
  ';': { run: () => tap('F5', 116), playing: true },
  "'": { run: () => tap('F9', 120), playing: true },
  '/': { run: () => { void setFullscreen(!document.fullscreenElement, false).catch(() => {}); } },
};

window.addEventListener('keydown', event => {
  const key = keys[event.key];
  if (!key || root.dataset.doom3InGame !== '1' || event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.target instanceof HTMLInputElement) return;
  if (key.playing && root.dataset.doom3RelativeMouse !== '1') return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!event.repeat) key.run();
}, true);
