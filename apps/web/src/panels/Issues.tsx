import type { NetworkIndex, PlacementIssue } from '@rackplanner/core';
import type { Device, Rack } from '@rackplanner/schema';
import { issueText } from '@rackplanner/text';
import { useTranslate } from '../store.ts';

export const modelName = (d: Pick<Device, 'model'>) => `${d.model.vendor} ${d.model.model}`.trim();

export function Issues({
  issues,
  net,
  rack,
}: {
  issues: readonly PlacementIssue[];
  net: NetworkIndex;
  rack: Rack;
}) {
  const t = useTranslate();
  if (issues.length === 0) return null;
  return (
    <ul className="issues">
      {issues.map((issue) => (
        <li
          key={`${issue.code}|${'otherId' in issue ? issue.otherId : ''}`}
          className={`issue issue--${issue.severity}`}
        >
          {issueText(issue, net, rack, t)}
        </li>
      ))}
    </ul>
  );
}
