import type { CableKind, CableStatus, Device, Port } from '@rackplanner/schema';
import { defaultColor } from './colors.ts';
import { type ConnectionIssue, checkConnection, likelyCableKind } from './connect.ts';
import type { Edit } from './edit.ts';
import { cachedLayout, type PlacedPort } from './layout.ts';

/** Connecting many ports in one go: "panel 1 to 24 to switch 1 to 24". */

/** Counts on from the last number in a text and keeps its zeros: "P-001" becomes "P-004" after 3 steps. */
export function countOn(text: string, steps: number): string {
  return text.replace(/(\d+)(?=\D*$)/, (digits) =>
    String(Number(digits) + steps).padStart(digits.length, '0'),
  );
}

/** Data ports of a device: front first, block by block, in the order of the printed numbers. */
export function dataPorts(device: Device, ports: readonly Port[]): { port: Port; placed: PlacedPort }[] {
  const byKey = new Map(ports.map((p) => [p.modelKey, p]));
  const all = cachedLayout(device.model).ports;
  const blocks = [...new Set(all.map((p) => p.blockId))];
  return all
    .flatMap((placed) => {
      const port = byKey.get(placed.key);
      return port ? [{ port, placed }] : [];
    })
    .filter(({ port }) => port.function === 'network' || port.function === 'passthrough')
    .toSorted(
      ({ placed: a }, { placed: b }) =>
        Number(a.face === 'rear') - Number(b.face === 'rear') ||
        blocks.indexOf(a.blockId) - blocks.indexOf(b.blockId) ||
        a.number - b.number,
    );
}

export interface PatchStyle {
  /** Null: the most likely kind for each pair of ports. */
  kind: CableKind | null;
  /** Null: the usual colour of the kind. */
  color: string | null;
  /** Label of the first cable; the next ones count on from it. */
  firstLabel: string;
  status: CableStatus;
  length: 'calculated' | 'unknown' | { mm: number };
}

export interface PatchedPair {
  fromPortId: string;
  toPortId: string;
  /** Null when no cable can connect these two. */
  kind: CableKind | null;
  label: string;
  issues: ConnectionIssue[];
  /** Set when the cable was made; a pair with an error is left out. */
  cableId: string | null;
}

/** Connects the pairs that are possible. A pair that is not keeps its label, so the others do not shift. */
export function patchPorts(
  edit: Edit,
  pairs: readonly (readonly [from: string, to: string])[],
  style: PatchStyle,
): PatchedPair[] {
  const result = pairs.map(([fromPortId, toPortId], i): PatchedPair => {
    const label = countOn(style.firstLabel.trim(), i);
    const [a, b] = [edit.plug(fromPortId), edit.plug(toPortId)];
    if (!a || !b) return { fromPortId, toPortId, kind: null, label, issues: [], cableId: null };
    const kind = style.kind ?? likelyCableKind(a, [b]);
    const issues = checkConnection(kind ?? 'cat6', a, [b]);
    const possible = kind !== null && !issues.some((issue) => issue.severity === 'error');
    const measured = typeof style.length === 'object' ? style.length.mm : null;
    const cable = possible
      ? edit.connect(fromPortId, toPortId, {
          kind,
          color: style.color ?? defaultColor(kind),
          label,
          status: style.status,
          ...(measured && { lengthMm: measured, lengthSource: 'measured' as const }),
        })
      : null;
    return { fromPortId, toPortId, kind, label, issues, cableId: cable?.id ?? null };
  });
  if (style.length === 'calculated') edit.calculateLengths(result.flatMap((r) => r.cableId ?? []));
  return result;
}
