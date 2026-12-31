import { DIFFERENCE_STATUSES, type DifferenceStatus } from '@rackplanner/core';
import { DIFFERENCE_COLORS, DIFFERENCE_SIGNS } from '../scene/compare.ts';
import { useTranslate } from '../store.ts';

/** "+ 3 toegevoegd": a colour always has a sign and a word next to it. */
export function StatusMark({ status, count }: { status: DifferenceStatus; count?: number }) {
  const t = useTranslate();
  return (
    <span className="status-mark">
      <i style={{ background: DIFFERENCE_COLORS[status] }} aria-hidden="true">
        {DIFFERENCE_SIGNS[status]}
      </i>
      {t(`difference_${status}`)}
      {count !== undefined && ` (${count})`}
    </span>
  );
}

export const countsOf = (differences: readonly { status: DifferenceStatus }[]) =>
  DIFFERENCE_STATUSES.map(
    (status) => [status, differences.filter((d) => d.status === status).length] as const,
  );
