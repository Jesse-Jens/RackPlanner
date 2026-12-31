import { displayU, isPlaceable, type NetworkIndex } from '@rackplanner/core';
import { issueText } from '../describe.ts';
import { NAMES, nameOf } from '../i18n.ts';
import { useStore, useTranslate } from '../store.ts';
import { useDrag } from './drag.ts';

/** Follows the pointer and says in words what letting go would do. */
export function DragGhost({ net }: { net: NetworkIndex }) {
  const t = useTranslate();
  const language = useStore((s) => s.language);
  const { item, x, y, target } = useDrag();
  if (!item) return null;
  const rack = net.racks.get(target?.rackId ?? '');
  let text = t('dragModelHint');
  let tone = '';
  if (target && rack) {
    const problem = target.issues.find((i) => i.severity === 'error') ?? target.issues[0];
    const { mount, positionU } = target.spot;
    const place =
      mount === 'vertical_rear' || positionU === null
        ? nameOf(NAMES.mount, mount, language)
        : `U${displayU(rack, positionU)}, ${nameOf(NAMES.mount, mount, language)}`;
    tone = isPlaceable(target.issues) ? 'ok' : 'error';
    text = problem
      ? `${place}. ${issueText(problem, net, rack, t)}`
      : `${place}, ${t('verdict_ok').toLowerCase()}`;
  }
  return (
    <div className={`drag-ghost drag-ghost--${tone}`} style={{ left: x + 14, top: y + 14 }} role="status">
      <strong>{item.name}</strong>
      <span>{text}</span>
    </div>
  );
}
