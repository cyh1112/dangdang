import { invoke, isTauri } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { KuroCatEngine3D, type CollarColorId } from './catEngine3d';
import { buildNameTagConfigForCat, type CatNameTagMap } from './catNameTag';
import { DEFAULT_BUILTIN_CATS } from './catSkins';
import { applyDomTranslations, localeDirection, setActiveLocaleAsync, t } from './i18n';
import { WandChase } from './wandChase';
import { drawWand, type WandStyle } from './wandCursor';
import './wandGame.css';

interface Launch {
  sessionId: number;
  x: number;
  y: number;
  size: number;
}

interface Settings {
  language?: string;
  collarColor?: CollarColorId;
  catNameTags?: CatNameTagMap;
  fpsCap?: number;
  wandStyle?: WandStyle;
}

const native = isTauri();
const launch = (window as Window & { __kuroWandLaunch?: Launch }).__kuroWandLaunch;
const playfield = document.querySelector<HTMLElement>('#wand-playfield')!;
const actor = document.querySelector<HTMLElement>('#wand-actor')!;
const canvas = document.querySelector<HTMLCanvasElement>('#wand-cat')!;
const exit = document.querySelector<HTMLButtonElement>('#wand-exit')!;
const catchRing = document.querySelector<HTMLElement>('#wand-catch')!;
const speech = document.querySelector<HTMLElement>('#wand-speech')!;
const controls = document.querySelector<HTMLElement>('.wand-controls')!;
const score = document.querySelector<HTMLOutputElement>('#wand-score')!;
let cat: KuroCatEngine3D | undefined;
let closing = false;

async function closeGame(): Promise<void> {
  if (closing) return;
  closing = true;
  try {
    if (native) await getCurrentWindow().close();
    else cat?.dispose();
  } catch (error) {
    closing = false;
    console.warn('Could not close wand game', error);
  }
}

function setWandCursor(style: WandStyle): void {
  const art = document.createElement('canvas');
  drawWand(art, style);
  playfield.style.setProperty('--wand-cursor', `url("${art.toDataURL('image/png')}") 9 9, crosshair`);
}

async function start(): Promise<void> {
  const [settings, resolved] = native ? await Promise.all([
    invoke<Settings>('get_settings'), invoke<string>('get_resolved_locale').catch(() => ''),
  ]) : [{} as Settings, ''];
  const locale = await setActiveLocaleAsync(settings.language, resolved);
  document.documentElement.lang = locale;
  document.documentElement.dir = localeDirection(locale);
  applyDomTranslations();
  playfield.setAttribute('aria-label', t('wand.title'));

  if (native && !launch) throw new Error('Missing wand game launch data');
  const initial = launch ?? { x: innerWidth * 0.5, y: innerHeight * 0.56, size: 189 };
  const actorWidth = initial.size * 1.36;
  actor.style.width = `${actorWidth}px`;
  actor.style.height = `${initial.size}px`;
  const chase = new WandChase(initial, initial.size);
  actor.style.transform = `translate3d(${initial.x - actorWidth / 2}px, ${initial.y - initial.size / 2}px, 0)`;
  setWandCursor(settings.wandStyle ?? 'feather');

  const engine = new KuroCatEngine3D(canvas, { embedded: true, keyboardVisible: false, mousePropVisible: false });
  cat = engine;
  engine.setCatSkin(DEFAULT_BUILTIN_CATS[0]);
  const collar = settings.collarColor ?? 'none';
  engine.setCollar(collar);
  engine.setNameTag(buildNameTagConfigForCat({ catId: 'black', builtin: true, collarColor: collar, catNameTags: settings.catNameTags }));
  engine.setFpsCap(settings.fpsCap ?? 0);
  engine.setWandPose(chase.pose, dt => chase.step(dt, innerWidth, innerHeight));

  let catches = 0;
  let effect: Animation | undefined;
  let speechLayout: { width: number; height: number; controls: DOMRect; expires: number } | undefined;

  function updateSpeech(caught: boolean): void {
    const now = performance.now();
    if (caught) {
      speech.hidden = false;
      speechLayout = {
        width: speech.offsetWidth,
        height: speech.offsetHeight,
        controls: controls.getBoundingClientRect(),
        expires: now + 2200,
      };
    }
    if (!speechLayout) return;
    if (now >= speechLayout.expires) {
      speech.hidden = true;
      speechLayout = undefined;
      return;
    }

    const { width, height, controls: panel } = speechLayout;
    const head = engine.projectWandHead(chase.position, actorWidth, initial.size);
    const left = Math.max(6, Math.min(head.x - width / 2, innerWidth - width - 6));
    const minTop = left + width > panel.left - 6 ? panel.bottom + 6 : 6;
    const above = head.y - initial.size * 0.20 - 8 - height;
    // Near the top edge leave room for the whole cat, including its landing pose.
    const below = above < minTop;
    const top = below ? Math.max(minTop, chase.position.y + initial.size * 0.36 + 8) : above;
    speech.classList.toggle('below', below);
    speech.style.left = `${left}px`;
    speech.style.top = `${top}px`;
    speech.style.setProperty('--tip-x', `${Math.max(10, Math.min(head.x - left, width - 10))}px`);
  }

  engine.setExternalRenderHook(() => {
    const { x, y } = chase.position;
    actor.style.transform = `translate3d(${x - actorWidth / 2}px, ${y - initial.size / 2}px, 0)`;
    const contact = chase.canCatch
      ? chase.checkCatch(engine.projectWandFrontPaws(chase.position, actorWidth, initial.size))
      : null;
    if (contact) {
      catches += 1;
      score.hidden = false;
      score.value = t('wand.caught', { count: catches });
    }
    if (contact || speechLayout) updateSpeech(!!contact);
    if (!contact) return;
    catchRing.hidden = false;
    catchRing.style.left = `${contact.x - 15}px`;
    catchRing.style.top = `${contact.y - 15}px`;
    effect?.cancel();
    effect = catchRing.animate([
      { transform: 'scale(0.45)', opacity: 1 },
      { transform: 'scale(1.75)', opacity: 0 },
    ], { duration: 380, easing: 'ease-out' });
  });

  playfield.addEventListener('pointermove', ({ clientX, clientY }) => {
    chase.target = { x: clientX, y: clientY };
  });
  playfield.addEventListener('pointerleave', () => { chase.target = null; });
  playfield.addEventListener('contextmenu', (event) => event.preventDefault());
  canvas.addEventListener('webglcontextlost', () => { void closeGame(); });
  window.addEventListener('pagehide', () => cat?.dispose(), { once: true });
  if (native) {
    await Promise.all(['kuro-display-sleep', 'kuro-pause-guard', 'kuro-privacy'].map((name) =>
      listen<boolean>(name, ({ payload }) => { if (payload) void closeGame(); }),
    ));
    await invoke('wand_game_ready', { sessionId: launch!.sessionId });
  }
  engine.start();
}

exit.addEventListener('click', () => { void closeGame(); });
window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  void closeGame();
});

void start().catch(async (error) => {
  console.warn('Could not start wand game', error);
  if (native) await emitTo('menu', 'kuro-wand-failed').catch(() => {});
  await closeGame();
});
