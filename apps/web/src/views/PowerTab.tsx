import {
  loadPercent,
  type NetworkIndex,
  type PowerLoad,
  type PowerNode,
  powerLoads,
  powerNodes,
} from '@rackplanner/core';
import type { Device, Dossier } from '@rackplanner/schema';
import { collator, feedText, wattsText } from '@rackplanner/text';
import { useMemo } from 'react';
import { useRole, useSettings } from '../session.ts';
import { useStore, useTranslate } from '../store.ts';
import { Link } from '../ui.tsx';
import { Row } from './Tables.tsx';

/** Part of what a UPS or power strip can supply. The number says it; the bar only helps to compare. */
function Share({ load, watts }: { load: PowerLoad; watts: number }) {
  const t = useTranslate();
  const { powerWarningPercent } = useSettings();
  const percent = loadPercent(load, watts);
  if (percent === null) return <>{wattsText(watts)}</>;
  const level = percent > 100 ? 'over' : percent >= powerWarningPercent ? 'high' : 'fine';
  return (
    <span className={`share share--${level}`}>
      <span>
        {wattsText(watts)}, {percent}%{level !== 'fine' && ` (${t(level === 'over' ? 'tooMuch' : 'high')})`}
      </span>
      <span className="share-bar" aria-hidden="true">
        <span style={{ width: `${Math.min(100, percent)}%` }} />
      </span>
    </span>
  );
}

export function PowerTab(props: {
  net: NetworkIndex;
  dossier: Dossier;
  /** Empty for the whole customer. */
  rackId: string;
  rackChoice: React.ReactNode;
}) {
  const { net, dossier, rackId, rackChoice } = props;
  const t = useTranslate();
  const { isAdmin } = useRole();
  const { powerWarningPercent } = useSettings();
  const { selection, select } = useStore();
  const loads = useMemo(() => powerLoads(net), [net]);
  const here = (device: Device) => !rackId || device.rackId === rackId;
  const suppliers = loads.filter((l) => here(l.device)).toSorted(byDevice);
  const consumers = [...powerNodes(net).values()]
    .filter((n) => n.outlets === 0 && here(n.device))
    .toSorted(byDevice);
  const rackOf = (device: Device) => net.racks.get(device.rackId)?.name;
  const row = (device: Device) => ({
    label: device.name,
    active: selection?.kind === 'device' && selection.id === device.id,
    onSelect: () => select({ kind: 'device', id: device.id }),
  });
  const feeds = (node: PowerNode | undefined) =>
    !node || node.feeds.length === 0
      ? t('notRecorded')
      : node.feeds.map((feed) => <div key={feed.inletId}>{feedText(net, feed, node, t)}</div>);
  const severalRacks = dossier.racks.length > 1;
  return (
    <>
      {severalRacks && <div className="entry-tools">{rackChoice}</div>}
      <p className="hint">
        {t('powerIntro', { percent: powerWarningPercent })}{' '}
        {isAdmin && <Link to="/settings">{t('changeInSettings')}</Link>}
      </p>
      <section aria-labelledby="suppliers">
        <h3 id="suppliers">{t('suppliers')}</h3>
        {suppliers.length === 0 ? (
          <p>{t('noSuppliers')}</p>
        ) : (
          <div className="table-box">
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('name')}</th>
                  {severalRacks && <th scope="col">{t('rack')}</th>}
                  <th scope="col">{t('supply')}</th>
                  <th scope="col">{t('canSupply')}</th>
                  <th scope="col">{t('maximumBehind')}</th>
                  <th scope="col">{t('measured')}</th>
                  <th scope="col">{t('devices')}</th>
                </tr>
              </thead>
              <tbody>
                {suppliers.map((load) => (
                  <Row key={load.device.id} {...row(load.device)}>
                    {severalRacks && <td>{rackOf(load.device)}</td>}
                    <td>{feeds(powerNodes(net).get(load.device.id))}</td>
                    <td>{load.capacityWatts === null ? t('unknown') : wattsText(load.capacityWatts)}</td>
                    <td>
                      <Share load={load} watts={load.maxWatts} />
                      {load.unknown.length > 0 && (
                        <small>{t('withoutValue', { n: load.unknown.length })}</small>
                      )}
                    </td>
                    <td>
                      {load.measuredWatts === null ? '–' : <Share load={load} watts={load.measuredWatts} />}
                      {load.measuredBy === 'sum' && (
                        <small>
                          {t('measuredSum')}
                          {load.unmeasured > 0 && `, ${t('withoutValue', { n: load.unmeasured })}`}
                        </small>
                      )}
                    </td>
                    <td>{load.consumers.length}</td>
                  </Row>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section aria-labelledby="consumers">
        <h3 id="consumers">{t('consumers')}</h3>
        {consumers.length === 0 ? (
          <p>{t('noConsumers')}</p>
        ) : (
          <div className="table-box">
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('name')}</th>
                  {severalRacks && <th scope="col">{t('rack')}</th>}
                  <th scope="col">{t('supply')}</th>
                  <th scope="col">{t('maximum')}</th>
                  <th scope="col">{t('measured')}</th>
                </tr>
              </thead>
              <tbody>
                {consumers.map((node) => {
                  const { device } = node;
                  const { maxWatts } = device.model.power;
                  return (
                    <Row key={device.id} {...row(device)}>
                      {severalRacks && <td>{rackOf(device)}</td>}
                      <td>{feeds(node)}</td>
                      <td>{maxWatts === null ? t('unknown') : wattsText(maxWatts)}</td>
                      <td>{device.measuredWatts === null ? '–' : wattsText(device.measuredWatts)}</td>
                    </Row>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

const byDevice = (a: { device: Device }, b: { device: Device }) =>
  collator.compare(a.device.name, b.device.name);
