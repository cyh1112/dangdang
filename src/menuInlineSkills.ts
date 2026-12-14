import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { getActiveLocale, onLocaleChange, t } from './i18n';
import { CAT_PIANO_SKILL_ID } from './piano/catPianoSkillMeta';
import {
  isSkillPinnedToDock,
  setSkillPinnedToDock,
  SKILL_DOCK_EVENT_PIN,
  supportsSkillDock,
} from './skillDockPrefs';

export interface InstalledSkillMeta {
  id: string;
  code: string;
  version: string;
  apiVersion: number;
  minClientVersion: string;
  author: string;
  official: boolean;
  enabled: boolean;
  permissions: string[];
  name: Record<string, string>;
  tagline: Record<string, string>;
  sourceUrl: string;
  iconSvg: string;
  packSha256: string;
  installedSource: string;
  installedAt: number;
}

interface SkillInstallResult {
  skill: InstalledSkillMeta;
  updated: boolean;
  mirrorUsed: string;
  installed: InstalledSkillMeta[];
}

interface DailyActivityMini {
  totalKeys: number;
  totalClicks: number;
  clockOutAt: string | null;
}

export interface InlineSkillsHost {
  isTauri: () => boolean;
  onLayoutChanged?: () => void;
  onSwitchToInteractTab?: () => void;
  isNonCatBreed?: () => boolean;
  isPianoUnsupportedBreed?: () => boolean;
  isCafeActive?: () => boolean;
  getCafeTodayCups?: () => number;
  onToggleCafeDesktop?: () => void;
  onStopCafeDesktop?: () => void;
  isPianoActive?: () => boolean;
  getPianoPieceTitle?: () => string;
  onTogglePianoDesktop?: () => void;
  onStopPianoDesktop?: () => void;
}

let host: InlineSkillsHost | null = null;
let installedSkills: InstalledSkillMeta[] = [];
let todayActivity: DailyActivityMini | null = null;
let installing = false;
let statusAutoClearTimer: number | null = null;
let openDrawerSkillId: string | null = null;
let pendingDeleteSkillId: string | null = null;
let pendingDeleteTimer: number | null = null;
let lastSkillWorkflowAt = loadSkillWorkflowAt();
let lastRenderedSkillsSignature = '';
let pointerPressedInSkillsList = false;
let deferredSkillsRender = false;
let pointerGuardFallbackTimer: number | null = null;

function computeSkillsRenderSignature(visibleSkills: InstalledSkillMeta[]): string {
  const loc = getActiveLocale();
  const nonCat = Boolean(host?.isNonCatBreed?.());
  const cafeOn = Boolean(host?.isCafeActive?.());
  const cafeCups = host?.getCafeTodayCups?.() ?? 0;
  const pianoOn = Boolean(host?.isPianoActive?.());
  const pianoTitle = host?.getPianoPieceTitle?.() ?? '';
  const actKey = todayActivity
    ? `${todayActivity.totalKeys}:${todayActivity.totalClicks}:${todayActivity.clockOutAt ?? ''}`
    : '';
  const itemsKey = visibleSkills
    .map((s) => `${s.id}@${s.version}:${s.enabled ? 1 : 0}:${isSkillPinnedToDock(s.id) ? 1 : 0}`)
    .join(',');
  return `${loc}|n:${nonCat ? 1 : 0}|${itemsKey}|d:${openDrawerSkillId ?? ''}|x:${pendingDeleteSkillId ?? ''}|c:${cafeOn ? 1 : 0}:${cafeCups}|p:${pianoOn ? 1 : 0}:${pianoTitle}|a:${actKey}`;
}

export function notifyInlineSkillsCafeState(): void {
  renderSkillsList();
}

export function notifyInlineSkillsPianoState(): void {
  renderSkillsList();
}

const SKILL_WORKFLOW_STORAGE_KEY = 'kurocat_skill_workflow_at';

function loadSkillWorkflowAt(): number {
  try {
    const raw = window.localStorage.getItem(SKILL_WORKFLOW_STORAGE_KEY);
    const num = raw ? Number(raw) : 0;
    return Number.isFinite(num) && num > 0 ? num : 0;
  } catch {
    return 0;
  }
}

function markSkillWorkflowActive(): void {
  lastSkillWorkflowAt = Date.now();
  try {
    window.localStorage.setItem(SKILL_WORKFLOW_STORAGE_KEY, String(lastSkillWorkflowAt));
  } catch {}
}

export function clearSkillWorkflowActive(): void {
  lastSkillWorkflowAt = 0;
  try {
    window.localStorage.removeItem(SKILL_WORKFLOW_STORAGE_KEY);
  } catch {}
}

export function shouldStayOnInteractTab(): boolean {
  if (installing) return true;
  if (importDrawerEl && !importDrawerEl.classList.contains('hidden')) return true;
  const ts = Math.max(lastSkillWorkflowAt, loadSkillWorkflowAt());
  if (ts > 0 && Date.now() - ts < 90_000) return true;
  return false;
}

let sectionEl: HTMLElement | null = null;
let countEl: HTMLElement | null = null;
let listEl: HTMLElement | null = null;
let openPlazaBtn: HTMLButtonElement | null = null;
let importToggleBtn: HTMLButtonElement | null = null;
let importDrawerEl: HTMLElement | null = null;
let codeInputEl: HTMLInputElement | null = null;
let importSubmitBtn: HTMLButtonElement | null = null;
let statusEl: HTMLElement | null = null;

function pickLocalizedText(map: Record<string, string> | undefined, fallback: string): string {
  if (!map || typeof map !== 'object') return fallback;
  const loc = getActiveLocale();
  if (map[loc]) return map[loc];
  const short = loc.split('-')[0];
  for (const [k, v] of Object.entries(map)) {
    if (k.toLowerCase().startsWith(short.toLowerCase()) && v) return v;
  }
  return map['zh-CN'] || map['en-US'] || Object.values(map)[0] || fallback;
}

function setStatus(msg: string, kind: 'info' | 'ok' | 'err' = 'info', autoClearMs = 0): void {
  if (!statusEl) return;
  if (statusAutoClearTimer !== null) {
    window.clearTimeout(statusAutoClearTimer);
    statusAutoClearTimer = null;
  }
  if (!msg) {
    statusEl.textContent = '';
    statusEl.classList.add('hidden');
    statusEl.removeAttribute('data-kind');
    return;
  }
  statusEl.textContent = msg;
  statusEl.dataset.kind = kind;
  statusEl.classList.remove('hidden');
  host?.onLayoutChanged?.();
  if (autoClearMs > 0) {
    statusAutoClearTimer = window.setTimeout(() => {
      statusAutoClearTimer = null;
      setStatus('');
      host?.onLayoutChanged?.();
    }, autoClearMs);
  }
}

function renderSkillsList(force = false): void {
  if (!sectionEl || !listEl || !countEl) return;
  if (pointerPressedInSkillsList && !force) {
    deferredSkillsRender = true;
    return;
  }
  // Built-in default permanent skill `cat-piano` lives in the top Hero Interactive Grid and cannot be uninstalled.
  const visibleSkills = installedSkills.filter((s) => s.id !== CAT_PIANO_SKILL_ID);
  if (openDrawerSkillId && !visibleSkills.some((s) => s.id === openDrawerSkillId)) {
    openDrawerSkillId = null;
  }
  const nextSig = computeSkillsRenderSignature(visibleSkills);
  if (!force && nextSig === lastRenderedSkillsSignature) {
    return;
  }
  lastRenderedSkillsSignature = nextSig;

  countEl.textContent = String(visibleSkills.length);

  if (visibleSkills.length === 0) {
    sectionEl.classList.add('hidden');
    listEl.innerHTML = '';
    host?.onLayoutChanged?.();
    return;
  }

  sectionEl.classList.remove('hidden');
  listEl.innerHTML = '';

  const createDrawerEl = (skill: InstalledSkillMeta, openSkillWindow: () => void): HTMLElement => {
    const drawer = document.createElement('section');
    drawer.className = 'menu-card inline-skill-drawer';
    const switchRow = document.createElement('div');
    switchRow.className = 'setting-row inline-skill-drawer-row';

    const metaWrap = document.createElement('span');
    metaWrap.className = 'inline-skill-drawer-meta';
    const statusLabel = document.createElement('span');
    statusLabel.className = 'setting-label';
    statusLabel.textContent = t('menu.skill_toggle_enable');

    const verLine = document.createElement('span');
    verLine.className = 'inline-skill-ver-line';
    const codeBadge = document.createElement('span');
    codeBadge.className = 'inline-skill-code-tag';
    codeBadge.textContent = `${skill.code} · v${skill.version}`;
    verLine.appendChild(codeBadge);
    metaWrap.append(statusLabel, verLine);

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'inline-switch-btn inline-skill-toggle' + (skill.enabled ? ' is-on' : '');
    toggleBtn.setAttribute('role', 'switch');
    toggleBtn.setAttribute('aria-checked', skill.enabled ? 'true' : 'false');
    toggleBtn.title = skill.enabled ? t('menu.skill_toggle_pause') : t('menu.skill_toggle_enable');
    toggleBtn.innerHTML = '<span class="toggle-track" aria-hidden="true"><span class="toggle-thumb"></span></span>';
    toggleBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!host?.isTauri()) return;
      markSkillWorkflowActive();
      const nextEnabled = !skill.enabled;
      void invoke<InstalledSkillMeta[]>('skills_set_enabled', {
        id: skill.id,
        enabled: nextEnabled,
      })
        .then((nextList) => {
          installedSkills = Array.isArray(nextList) ? nextList : [];
          if (skill.id === 'cat-cafe' && !nextEnabled) {
            host?.onStopCafeDesktop?.();
          }
          if (skill.id === CAT_PIANO_SKILL_ID && !nextEnabled) {
            host?.onStopPianoDesktop?.();
          }
          renderSkillsList();
        })
        .catch((err) => {
          setStatus(String(err || 'Failed to toggle skill'), 'err');
        });
    });

    switchRow.append(metaWrap, toggleBtn);

    // Optional Scheme-1 Bottom Skill Dock pin toggle (for skills supporting live bottom status pill)
    let dockRow: HTMLDivElement | null = null;
    if (supportsSkillDock(skill)) {
      const pinned = isSkillPinnedToDock(skill.id);
      const zh = getActiveLocale().toLowerCase().startsWith('zh');
      dockRow = document.createElement('div');
      dockRow.className = 'setting-row inline-skill-drawer-row inline-skill-dock-row';

      const dockMeta = document.createElement('span');
      dockMeta.className = 'inline-skill-drawer-meta';
      const dockLabel = document.createElement('span');
      dockLabel.className = 'setting-label';
      dockLabel.textContent = zh ? '底部铭牌常驻' : 'Pin to Bottom Dock';
      const dockHint = document.createElement('span');
      dockHint.className = 'inline-skill-code-tag';
      dockHint.textContent = zh ? '键盘下方常驻，不挡头顶 AI 气泡' : 'Under keyboard · clear of AI bubbles';
      dockMeta.append(dockLabel, dockHint);

      const dockToggleBtn = document.createElement('button');
      dockToggleBtn.type = 'button';
      dockToggleBtn.className = 'inline-switch-btn inline-skill-toggle' + (pinned ? ' is-on' : '');
      dockToggleBtn.setAttribute('role', 'switch');
      dockToggleBtn.setAttribute('aria-checked', pinned ? 'true' : 'false');
      dockToggleBtn.title = zh ? '在键盘下方常驻实时状态铭牌' : 'Show compact live pill below keyboard';
      dockToggleBtn.innerHTML =
        '<span class="toggle-track" aria-hidden="true"><span class="toggle-thumb"></span></span>';
      dockToggleBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        markSkillWorkflowActive();
        const nextPinned = !isSkillPinnedToDock(skill.id);
        setSkillPinnedToDock(skill.id, nextPinned);
        if (host?.isTauri()) {
          void emit(SKILL_DOCK_EVENT_PIN, { skillId: skill.id, pinned: nextPinned }).catch(() => {});
        }
        renderSkillsList();
      });

      dockRow.append(dockMeta, dockToggleBtn);
    }

    // Bottom row: Open panel button + 2-tap Uninstall button
    const actionRow = document.createElement('div');
    actionRow.className = 'inline-skill-drawer-actions';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'inline-skill-drawer-open-btn';
    openBtn.innerHTML =
      `<span>${t('menu.skill_open_btn')}</span>` +
      '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7"/><path d="M8 7h9v9"/></svg>';
    openBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      openSkillWindow();
    });

    const isConfirming = pendingDeleteSkillId === skill.id;
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'inline-skill-drawer-del-btn' + (isConfirming ? ' is-confirm' : '');
    delBtn.title = t('menu.skill_uninstall_title');
    const confirmLabel = getActiveLocale().toLowerCase().startsWith('zh') ? '确认删除?' : 'Confirm?';
    delBtn.innerHTML = isConfirming
      ? `<span>${confirmLabel}</span>`
      : `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg><span>${t('menu.skill_uninstall_title')}</span>`;
    delBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!host?.isTauri()) return;
      markSkillWorkflowActive();
      if (pendingDeleteSkillId !== skill.id) {
        pendingDeleteSkillId = skill.id;
        if (pendingDeleteTimer !== null) window.clearTimeout(pendingDeleteTimer);
        pendingDeleteTimer = window.setTimeout(() => {
          pendingDeleteSkillId = null;
          pendingDeleteTimer = null;
          renderSkillsList();
        }, 3200);
        renderSkillsList();
        return;
      }
      pendingDeleteSkillId = null;
      openDrawerSkillId = null;
      if (pendingDeleteTimer !== null) {
        window.clearTimeout(pendingDeleteTimer);
        pendingDeleteTimer = null;
      }
      void invoke<InstalledSkillMeta[]>('skills_uninstall', { id: skill.id })
        .then((nextList) => {
          installedSkills = Array.isArray(nextList) ? nextList : [];
          if (skill.id === 'cat-cafe') {
            host?.onStopCafeDesktop?.();
          }
          if (skill.id === CAT_PIANO_SKILL_ID) {
            host?.onStopPianoDesktop?.();
          }
          renderSkillsList();
        })
        .catch((err) => {
          setStatus(String(err || 'Failed to uninstall skill'), 'err');
        });
    });

    actionRow.append(openBtn, delBtn);
    drawer.append(switchRow);
    if (dockRow) drawer.append(dockRow);
    drawer.append(actionRow);
    return drawer;
  };

  for (let i = 0; i < visibleSkills.length; i += 2) {
    const rowPair = visibleSkills.slice(i, i + 2);
    const isSingleRow = rowPair.length === 1;
    let openSkillInRow: { skill: InstalledSkillMeta; openFn: () => void } | null = null;

    for (const skill of rowPair) {
      const isDrawerOpen = openDrawerSkillId === skill.id;
      const isCatCafe = skill.id === 'cat-cafe';
      const isCatPiano = skill.id === CAT_PIANO_SKILL_ID;
      const cafeActiveNow = isCatCafe && Boolean(host?.isCafeActive?.());
      const pianoActiveNow = isCatPiano && Boolean(host?.isPianoActive?.());
      const nonCatBlocked =
        (isCatCafe && Boolean(host?.isNonCatBreed?.())) ||
        (isCatPiano && Boolean(host?.isPianoUnsupportedBreed?.()));
      const desktopModeActiveNow = cafeActiveNow || pianoActiveNow;

      const tile = document.createElement('div');
      tile.className =
        'interact-mode-tile inline-skill-tile' +
        (isSingleRow ? ' interact-mode-tile-wide' : '') +
        (skill.enabled ? '' : ' is-paused') +
        (desktopModeActiveNow && !nonCatBlocked ? ' is-active' : '') +
        (nonCatBlocked ? ' is-disabled' : '') +
        (isDrawerOpen ? ' is-drawer-open' : '');

      const openSkillWindow = () => {
        if (!host?.isTauri()) return;
        void invoke('skills_open_window', { id: skill.id }).catch((err) => {
          setStatus(String(err || t('menu.skill_open_failed')), 'err');
        });
      };

      const onTileMainClick = () => {
        if (!host?.isTauri()) return;
        if (isCatCafe) {
          if (!skill.enabled || nonCatBlocked) return;
          host.onToggleCafeDesktop?.();
          return;
        }
        if (isCatPiano) {
          if (!skill.enabled || nonCatBlocked) return;
          host.onTogglePianoDesktop?.();
          return;
        }
        openSkillWindow();
      };

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'interact-tile-main';
      mainBtn.disabled = nonCatBlocked;
      mainBtn.title = isCatCafe
        ? cafeActiveNow
          ? '退出 3D 猫猫咖啡厅'
          : '进入 3D 猫猫咖啡厅'
        : isCatPiano
          ? pianoActiveNow
            ? '退出 3D 猫猫钢琴厅'
            : '进入 3D 猫猫钢琴厅'
          : t('menu.skill_open_title');
      mainBtn.addEventListener('click', onTileMainClick);

      const iconWrap = document.createElement('span');
      iconWrap.className = 'interact-tile-icon inline-skill-tile-icon';
      if (skill.iconSvg && skill.iconSvg.trim().startsWith('<svg')) {
        iconWrap.innerHTML = skill.iconSvg;
      } else {
        iconWrap.textContent = '✨';
      }

      const textWrap = document.createElement('span');
      textWrap.className = 'interact-tile-text';

      const titleEl = document.createElement('span');
      titleEl.className = 'interact-tile-title';
      titleEl.textContent =
        isCatCafe && cafeActiveNow
          ? getActiveLocale().toLowerCase().startsWith('zh')
            ? '退出咖啡厅'
            : 'Exit Café'
          : isCatPiano && pianoActiveNow
            ? getActiveLocale().toLowerCase().startsWith('zh')
              ? '退出钢琴厅'
              : 'Exit Piano'
            : pickLocalizedText(skill.name, skill.code);

      const subEl = document.createElement('span');
      subEl.className = 'interact-tile-sub';
      const hasActivityPerm = skill.permissions.includes('activity.daily_stats');
      if (isCatCafe) {
        const cups = host?.getCafeTodayCups?.() ?? 0;
        const isZh = getActiveLocale().toLowerCase().startsWith('zh');
        if (nonCatBlocked) {
          subEl.textContent = isZh ? '暂不支持当前角色' : 'Character unsupported';
        } else if (!skill.enabled) {
          subEl.textContent = t('menu.skill_sub_paused');
        } else if (cafeActiveNow) {
          subEl.textContent = isZh ? `营业中 · 今日 ${cups} 杯` : `Brewing · ${cups} cups`;
        } else if (cups > 0) {
          subEl.textContent = isZh ? `今日 ${cups} 杯 · 进吧台` : `${cups} cups · Open`;
        } else {
          subEl.textContent = isZh ? '3D 手冲拉花吧台' : '3D Barista Counter';
        }
      } else if (isCatPiano) {
        const isZh = getActiveLocale().toLowerCase().startsWith('zh');
        const pieceTitle = (host?.getPianoPieceTitle?.() || '').trim();
        if (nonCatBlocked) {
          subEl.textContent = isZh ? '暂不支持开放角色' : 'Open skins unsupported';
        } else if (!skill.enabled) {
          subEl.textContent = t('menu.skill_sub_paused');
        } else if (pianoActiveNow) {
          subEl.textContent = pieceTitle
            ? isZh ? `演奏中 · ${pieceTitle}` : `Playing · ${pieceTitle}`
            : isZh ? '演奏中 · 点击退出' : 'Playing · Click to exit';
        } else {
          subEl.textContent = isZh ? '2D / 3D 音乐厅钢琴' : '2D / 3D Concert Piano';
        }
      } else if (hasActivityPerm && skill.enabled && todayActivity) {
        const kStr = todayActivity.totalKeys.toLocaleString();
        subEl.textContent = todayActivity.clockOutAt
          ? t('menu.skill_sub_clocked_out', { keys: kStr, time: todayActivity.clockOutAt })
          : t('menu.skill_sub_today_keys', { keys: kStr });
      } else if (skill.enabled) {
        subEl.textContent = t('menu.skill_sub_active');
      } else {
        subEl.textContent = t('menu.skill_sub_paused');
      }

      textWrap.append(titleEl, subEl);
      mainBtn.append(iconWrap, textWrap);

      // Right-side chevron button (exact same UI & interaction as Fishing / Treat tiles!)
      const gearBtn = document.createElement('button');
      gearBtn.type = 'button';
      gearBtn.className = 'interact-tile-gear' + (isDrawerOpen ? ' is-open' : '');
      gearBtn.setAttribute('aria-expanded', isDrawerOpen ? 'true' : 'false');
      gearBtn.title = t('menu.tile_settings_title');
      gearBtn.setAttribute('aria-label', gearBtn.title);
      gearBtn.innerHTML =
        '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"></path></svg>';
      gearBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        markSkillWorkflowActive();
        pendingDeleteSkillId = null;
        openDrawerSkillId = openDrawerSkillId === skill.id ? null : skill.id;
        renderSkillsList();
      });

      tile.append(mainBtn, gearBtn);
      listEl.appendChild(tile);

      if (isDrawerOpen) {
        openSkillInRow = { skill, openFn: openSkillWindow };
      }
    }

    if (openSkillInRow) {
      listEl.appendChild(createDrawerEl(openSkillInRow.skill, openSkillInRow.openFn));
    }
  }

  host?.onLayoutChanged?.();
}

export async function refreshInlineSkills(): Promise<void> {
  if (!host?.isTauri()) return;
  try {
    const list = await invoke<InstalledSkillMeta[]>('skills_list');
    installedSkills = Array.isArray(list) ? list : [];
    const hasActivity = installedSkills.some(
      (s) => s.enabled && s.permissions.includes('activity.daily_stats'),
    );
    if (hasActivity) {
      todayActivity = await invoke<DailyActivityMini>('activity_get_day', { date: null }).catch(
        () => null,
      );
    } else {
      todayActivity = null;
    }
    renderSkillsList();
  } catch {
    // ignore
  }
}

export async function installSkillCodeFromInput(rawCode?: string): Promise<void> {
  if (!host?.isTauri() || installing) return;
  const code = (rawCode ?? codeInputEl?.value ?? '').trim();
  if (!code) {
    setStatus(t('menu.skill_code_empty'), 'err');
    return;
  }
  installing = true;
  markSkillWorkflowActive();
  if (importSubmitBtn) importSubmitBtn.disabled = true;
  setStatus(t('menu.skill_installing'), 'info');
  try {
    const res = await invoke<SkillInstallResult>('skills_install', { code });
    markSkillWorkflowActive();
    host?.onSwitchToInteractTab?.();
    installedSkills = Array.isArray(res.installed) ? res.installed : [];
    todayActivity = await invoke<DailyActivityMini>('activity_get_day', { date: null }).catch(
      () => null,
    );
    renderSkillsList();
    if (codeInputEl) codeInputEl.value = '';
    const skillName = pickLocalizedText(res.skill?.name, res.skill?.code || code);
    setStatus(
      t('menu.skill_install_ok', {
        name: skillName,
        source: res.mirrorUsed || 'kurocat.org',
      }),
      'ok',
    );
    window.setTimeout(() => {
      if (importDrawerEl) importDrawerEl.classList.add('hidden');
      importToggleBtn?.classList.remove('is-open');
      setStatus('');
      host?.onLayoutChanged?.();
    }, 1800);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setStatus(msg || t('menu.skill_install_failed'), 'err');
  } finally {
    installing = false;
    if (importSubmitBtn) importSubmitBtn.disabled = false;
  }
}

export function openSkillImportWithCode(code: string): void {
  host?.onSwitchToInteractTab?.();
  if (importDrawerEl) importDrawerEl.classList.remove('hidden');
  importToggleBtn?.classList.add('is-open');
  if (codeInputEl) {
    codeInputEl.value = code;
    codeInputEl.focus();
  }
  host?.onLayoutChanged?.();
  void installSkillCodeFromInput(code);
}

export function isSkillTextInputFocused(): boolean {
  const active = document.activeElement;
  return Boolean(active && codeInputEl && active === codeInputEl);
}

export function initInlineSkills(nextHost: InlineSkillsHost): void {
  host = nextHost;
  sectionEl = document.getElementById('inline-skills-section');
  countEl = document.getElementById('inline-skills-count');
  listEl = document.getElementById('inline-skills-list');
  openPlazaBtn = document.getElementById('btn-inline-open-skills') as HTMLButtonElement | null;
  importToggleBtn = document.getElementById('btn-inline-skill-import-toggle') as HTMLButtonElement | null;
  importDrawerEl = document.getElementById('inline-skill-import-drawer');
  codeInputEl = document.getElementById('inline-skill-code-input') as HTMLInputElement | null;
  importSubmitBtn = document.getElementById('btn-inline-skill-import') as HTMLButtonElement | null;
  statusEl = document.getElementById('inline-skill-status');

  // Guard against mid-click DOM rebuilds (e.g. Focus Fishing IPC broadcasts on mousedown)
  // that would otherwise detach the pressed <button> before mouseup/click fires (#269).
  const releasePointerGuard = () => {
    if (!pointerPressedInSkillsList) return;
    pointerPressedInSkillsList = false;
    if (pointerGuardFallbackTimer !== null) {
      window.clearTimeout(pointerGuardFallbackTimer);
      pointerGuardFallbackTimer = null;
    }
    if (deferredSkillsRender) {
      deferredSkillsRender = false;
      window.setTimeout(() => renderSkillsList(), 0);
    }
  };
  listEl?.addEventListener('pointerdown', () => {
    pointerPressedInSkillsList = true;
    if (pointerGuardFallbackTimer !== null) window.clearTimeout(pointerGuardFallbackTimer);
    pointerGuardFallbackTimer = window.setTimeout(releasePointerGuard, 1500);
  });
  window.addEventListener('pointerup', releasePointerGuard, true);
  window.addEventListener('pointercancel', releasePointerGuard, true);
  window.addEventListener('blur', releasePointerGuard);

  openPlazaBtn?.addEventListener('click', () => {
    markSkillWorkflowActive();
    if (!host?.isTauri()) {
      window.open('https://kurocat.org/skills/', '_blank', 'noopener');
      return;
    }
    void invoke('skills_open_plaza_url').catch(() => {});
  });

  importToggleBtn?.addEventListener('click', () => {
    if (!importDrawerEl) return;
    const willOpen = importDrawerEl.classList.contains('hidden');
    if (willOpen) markSkillWorkflowActive();
    importDrawerEl.classList.toggle('hidden', !willOpen);
    importToggleBtn?.classList.toggle('is-open', willOpen);
    if (willOpen) {
      setStatus('');
      window.setTimeout(() => codeInputEl?.focus(), 30);
    }
    host?.onLayoutChanged?.();
  });

  importSubmitBtn?.addEventListener('click', () => {
    void installSkillCodeFromInput();
  });

  codeInputEl?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      void installSkillCodeFromInput();
    }
  });

  if (host.isTauri()) {
    void refreshInlineSkills();
    onLocaleChange(() => renderSkillsList(true));
    void listen<InstalledSkillMeta[]>('kuro-skills-updated', (ev) => {
      if (Array.isArray(ev.payload)) {
        installedSkills = ev.payload;
        renderSkillsList();
      }
    });
  }
}
