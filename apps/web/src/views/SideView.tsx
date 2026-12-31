import { checkRack, devicePose, U_MM } from '@rackplanner/core';
import type { Device, Rack } from '@rackplanner/schema';
import { issueText } from '@rackplanner/text';
import { useStore, useTranslate } from '../store.ts';

/** Depth of every device, seen from the right-hand side: front of the rack on the left. */
export function SideView({ rack, devices }: { rack: Rack; devices: readonly Device[] }) {
  const t = useTranslate();
  const net = useStore((s) => s.net);
  const selection = useStore((s) => s.selection);
  const select = useStore((s) => s.select);
  if (!net) return null;

  const height = rack.heightU * U_MM;
  const front = rack.frontRailToDoorMm ?? 60;
  const rear = rack.rearRailToDoorMm ?? 60;
  const rails = rack.railDistanceMm;
  const issues = checkRack(rack, devices);
  const troubled = new Set(
    issues
      .filter((i) => i.severity === 'error')
      .flatMap((i) => ('otherId' in i && i.otherId ? [i.deviceId, i.otherId] : [i.deviceId])),
  );
  // Upright strips behind everything else, because they are as high as the rack.
  const drawn = devices
    .map((device) => ({ device, pose: devicePose(rack, device, devices) }))
    .toSorted((a, b) => Number(b.pose.upright) - Number(a.pose.upright));
  return (
    <div className="side-view">
      <svg
        viewBox={`${-front - 30} -64 ${front + rails + rear + 60} ${height + 84}`}
        role="group"
        aria-label={`${rack.name}, ${t('sideView')}`}
      >
        <defs>
          <pattern
            id="conflict"
            width="16"
            height="16"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="16" height="16" className="conflict-base" />
            <rect width="6" height="16" className="conflict-stripe" />
          </pattern>
        </defs>
        <rect
          x={-front}
          y={-8}
          width={front + rails + rear}
          height={height + 16}
          rx={4}
          className="side-cabinet"
        />
        <text x={-front} y={-44} className="side-caption">
          {t('front')}
        </text>
        <text x={rails + rear} y={-44} textAnchor="end" className="side-caption">
          {t('rear')}
        </text>
        <path d={`M0 -26H${rails}M0 -33v14M${rails} -33v14`} className="side-measure" />
        <text x={rails / 2} y={-34} textAnchor="middle" className="side-measure-text">
          {rails} mm
        </text>
        {drawn.map(({ device, pose }) => {
          const { depthMm: depth, heightMm: h } = pose;
          const atRear = pose.facing === -1;
          const x = Math.min(-pose.frontZ, -pose.rearZ);
          const y = height - pose.bottomY - h;
          const active = selection?.kind === 'device' && selection.id === device.id;
          const state = troubled.has(device.id)
            ? 'conflict'
            : device.model.depthMm === null
              ? 'unknown'
              : 'ok';
          const label = `${device.name}  ${device.model.depthMm === null ? '?' : device.model.depthMm} mm`;
          const inside = depth > 190;
          const outward = atRear ? -10 : depth + 10;
          return (
            <g
              key={device.id}
              role="button"
              tabIndex={0}
              aria-label={label}
              className={`side-device side-device--${state} ${active ? 'side-device--selected' : ''}`}
              transform={`translate(${x} ${y})`}
              onClick={() => select({ kind: 'device', id: device.id })}
              onKeyDown={(e) => e.key === 'Enter' && select({ kind: 'device', id: device.id })}
            >
              <rect y={1.5} width={depth} height={h - 3} rx={2} />
              <text
                x={inside ? 12 : outward}
                y={h / 2}
                textAnchor={!inside && atRear ? 'end' : 'start'}
                className={inside ? undefined : 'outside'}
              >
                {label}
              </text>
            </g>
          );
        })}
        <path d={`M0 -8V${height + 8}M${rails} -8V${height + 8}`} className="side-rail" />
      </svg>
      <div className="side-notes">
        <p>
          {t('railDistance', { mm: rails })}. {t('cableClearance', { mm: rack.cableClearanceMm })}.
        </p>
        {issues.length === 0 ? (
          <p className="verdict verdict--ok">{t('noRackIssues')}</p>
        ) : (
          <>
            <h3>{t('rackIssues')}</h3>
            <ul className="issues">
              {issues.map((issue) => (
                <li
                  key={`${issue.code}|${issue.deviceId}|${'otherId' in issue ? issue.otherId : ''}`}
                  className={`issue issue--${issue.severity}`}
                >
                  <button type="button" onClick={() => select({ kind: 'device', id: issue.deviceId })}>
                    <strong>{net.devices.get(issue.deviceId)?.name}</strong> {issueText(issue, net, rack, t)}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
