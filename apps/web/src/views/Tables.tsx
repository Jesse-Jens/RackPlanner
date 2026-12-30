import { useMemo } from 'react';
import { portLabel, roomName } from '../describe.ts';
import { formatLength, NAMES, nameOf } from '../i18n.ts';
import { useStore, useTranslate } from '../store.ts';

const collator = new Intl.Collator('nl', { numeric: true });

function Row(props: { active: boolean; onSelect: () => void; label: string; children: React.ReactNode }) {
  const { active, onSelect, label, children } = props;
  return (
    <tr className={active ? 'is-active' : undefined} onClick={onSelect}>
      <td>
        <button type="button" className="row-button" aria-pressed={active}>
          {label}
        </button>
      </td>
      {children}
    </tr>
  );
}

export function CableTable() {
  const t = useTranslate();
  const { net, dossier, highlight, language, select } = useStore();
  const rows = useMemo(() => {
    if (!net || !dossier) return [];
    return dossier.cables
      .map((cable) => {
        const ends = net.endsByCable.get(cable.id) ?? [];
        const at = (side: 'A' | 'B') =>
          ends
            .filter((e) => e.side === side)
            .map((e) => portLabel(net, e.portId))
            .join(', ');
        return { cable, from: at('A'), to: at('B') };
      })
      .toSorted((a, b) => collator.compare(a.cable.label, b.cable.label));
  }, [net, dossier]);
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">{t('label')}</th>
            <th scope="col">{t('from')}</th>
            <th scope="col">{t('to')}</th>
            <th scope="col">{t('kind')}</th>
            <th scope="col">{t('length')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ cable, from, to }) => (
            <Row
              key={cable.id}
              label={cable.label || '–'}
              active={highlight?.cableIds.has(cable.id) ?? false}
              onSelect={() => select({ kind: 'cable', id: cable.id })}
            >
              <td>{from}</td>
              <td>{to}</td>
              <td>
                <span className="swatch" style={{ background: cable.color }} />
                {nameOf(NAMES.cableKind, cable.kind, language)}
              </td>
              <td>{cable.lengthMm ? formatLength(cable.lengthMm, language) : '?'}</td>
            </Row>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function EndpointTable() {
  const t = useTranslate();
  const { dossier, selection, language, select } = useStore();
  if (!dossier) return null;
  const rows = dossier.endpoints
    .filter((e) => e.kind !== 'wall_outlet')
    .toSorted((a, b) => collator.compare(a.name, b.name));
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">{t('name')}</th>
            <th scope="col">{t('kind')}</th>
            <th scope="col">{t('room')}</th>
            <th scope="col">{t('ip')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((endpoint) => (
            <Row
              key={endpoint.id}
              label={endpoint.name}
              active={selection?.kind === 'endpoint' && selection.id === endpoint.id}
              onSelect={() => select({ kind: 'endpoint', id: endpoint.id })}
            >
              <td>{nameOf(NAMES.endpointKind, endpoint.kind, language)}</td>
              <td>{roomName(dossier, endpoint.roomId) ?? '?'}</td>
              <td className="mono">{endpoint.ip ?? '–'}</td>
            </Row>
          ))}
        </tbody>
      </table>
    </div>
  );
}
