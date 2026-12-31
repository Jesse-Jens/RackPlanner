import { spotAbove } from '@rackplanner/core';
import { useEffect, useState } from 'react';
import { byName } from '../describe.ts';
import { type MessageKey, translator } from '../i18n.ts';
import { useCanEdit, useStore, useTranslate } from '../store.ts';
import { Check, Dialog } from '../ui.tsx';
import { openRack } from './view.ts';

/**
 * Most shortcuts press a button that is on the screen: the button names its key in `aria-keyshortcuts`.
 * So a key does exactly what the button does, and does nothing when the button is not there.
 */
export const SHORTCUTS: readonly (readonly [keys: readonly string[], text: MessageKey])[] = [
  [['/', 'Ctrl K'], 'search'],
  [['Ctrl Z'], 'undo'],
  [['Ctrl Y'], 'redo'],
  [['Esc'], 'key_escape'],
  [['1', '8'], 'key_sections'],
  [['[', ']'], 'key_racks'],
  [['F'], 'flip'],
  [['H'], 'fit'],
  [['Z'], 'zoomSelection'],
  [['C'], 'key_connect'],
  [['E'], 'key_edit'],
  [['D'], 'duplicate'],
  [['Shift ↑', 'Shift ↓'], 'key_move'],
  [['Delete'], 'remove'],
  [['?'], 'shortcuts'],
];

/** Left out for somebody who can only look. */
const EDITING: ReadonlySet<MessageKey> = new Set([
  'undo',
  'redo',
  'key_connect',
  'key_edit',
  'duplicate',
  'key_move',
  'remove',
]);

const SETTING = 'rackplanner.single-keys';
/** People who use speech input have to be able to turn off shortcuts of a single character. */
function singleKeys(): boolean {
  try {
    return localStorage.getItem(SETTING) !== 'off';
  } catch {
    return true;
  }
}
function setSingleKeys(on: boolean): void {
  try {
    localStorage.setItem(SETTING, on ? 'on' : 'off');
  } catch {
    // Private browsing without storage: the default stays.
  }
}

function comboOf(event: KeyboardEvent): string {
  const letter = /^[a-z]$/i.test(event.key);
  const named = event.key.length > 1;
  return [
    (event.ctrlKey || event.metaKey) && 'control',
    event.altKey && 'alt',
    // For "?" and similar the Shift key is only how the character is typed.
    event.shiftKey && (letter || named) && 'shift',
    event.key.toLowerCase(),
  ]
    .filter(Boolean)
    .join('+');
}

function moveSelected(direction: 1 | -1): boolean {
  const { net, selection, edit, language, notify } = useStore.getState();
  const device = selection?.kind === 'device' ? net?.devices.get(selection.id) : undefined;
  const rack = net?.racks.get(device?.rackId ?? '');
  if (!net || !device || !rack) return false;
  const t = translator(language);
  const spot = spotAbove(rack, net.devicesByRack.get(rack.id) ?? [], device, direction);
  if (spot) edit((e) => e.moveDevice(device.id, spot), t('moved', { name: device.name }));
  else notify('problem', t('noPlaceThatWay'));
  return true;
}

function stepRack(step: 1 | -1): boolean {
  const { dossier, rackId } = useStore.getState();
  const racks = dossier?.racks.toSorted(byName) ?? [];
  const next = racks[(racks.findIndex((r) => r.id === rackId) + step + racks.length) % racks.length];
  if (!next || racks.length < 2) return false;
  useStore.getState().select(null);
  openRack(next.id);
  return true;
}

function press(combo: string): boolean {
  const button = [...document.querySelectorAll<HTMLElement>('[aria-keyshortcuts]')].find(
    (el) =>
      el.getAttribute('aria-keyshortcuts')?.toLowerCase().split(' ').includes(combo) &&
      !el.matches(':disabled') &&
      el.getClientRects().length > 0,
  );
  button?.click();
  return button !== undefined;
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.closest('input, textarea, select, dialog') !== null;

export function useShortcuts(canEdit: boolean): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('dialog[open]')) return;
      const combo = comboOf(event);
      if (isTyping(event.target) && combo !== 'control+k') return;
      const { draft, select, setDraft } = useStore.getState();
      if (combo === 'escape') return draft ? setDraft(null) : select(null);
      const plain = event.key.length === 1 && !event.ctrlKey && !event.metaKey;
      if (event.altKey || (plain && !singleKeys())) return;
      const move = combo === 'shift+arrowup' ? 1 : combo === 'shift+arrowdown' ? -1 : null;
      const done =
        move !== null
          ? canEdit && moveSelected(move)
          : combo === '[' || combo === ']'
            ? stepRack(combo === ']' ? 1 : -1)
            : press(combo);
      if (done) event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canEdit]);
}

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslate();
  const canEdit = useCanEdit();
  const [single, setSingle] = useState(singleKeys);
  return (
    <Dialog title={t('shortcuts')} onClose={onClose}>
      <dl className="keys">
        {SHORTCUTS.filter(([, text]) => canEdit || !EDITING.has(text)).map(([keys, text]) => (
          <div key={text}>
            <dt>
              {keys.map((key, i) => (
                <span key={key}>
                  {i > 0 && (text === 'key_sections' ? ` ${t('upTo')} ` : ` ${t('or')} `)}
                  <kbd>{key}</kbd>
                </span>
              ))}
            </dt>
            <dd>{t(text)}</dd>
          </div>
        ))}
      </dl>
      <Check
        label={t('singleKeys')}
        checked={single}
        onChange={(on) => {
          setSingleKeys(on);
          setSingle(on);
        }}
      />
      {canEdit && <p className="hint">{t('dragHelp')}</p>}
    </Dialog>
  );
}
