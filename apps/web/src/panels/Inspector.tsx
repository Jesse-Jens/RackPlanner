import type { NetworkIndex } from '@rackplanner/core';
import type { Dossier } from '@rackplanner/schema';
import { useCanEdit, useShows, useStore, useTranslate } from '../store.ts';
import { useView } from '../workspace/view.ts';
import { ConnectPanel } from './ConnectPanel.tsx';
import { DevicePanel } from './DevicePanel.tsx';
import { LibrarySection } from './LibrarySection.tsx';
import { CableHead, EndpointHead, PortHead, PortSection } from './PathPanels.tsx';
import { MapPanel, RackPanel } from './PlacePanels.tsx';
import { PortSettingsSection } from './PortSettingsForm.tsx';
import { SlotPanel } from './SlotPanel.tsx';
import { TracePanel } from './TracePanel.tsx';
import { VlanPanel } from './VlanPanel.tsx';

/** Shows and edits whatever is selected, the same in every part of the workspace. */
export function Inspector({ net, dossier }: { net: NetworkIndex; dossier: Dossier }) {
  const t = useTranslate();
  const view = useView();
  const canEdit = useCanEdit();
  const { internal } = useShows();
  const { selection, draft, rackId } = useStore();
  const shown = rackId ? net.racks.get(rackId) : undefined;
  if (draft) {
    return <ConnectPanel key={draft.fromPortId} net={net} dossier={dossier} draft={draft} />;
  }
  switch (selection?.kind) {
    case 'slot': {
      const { u, side } = selection;
      const rack = net.racks.get(selection.rackId);
      const devices = net.devicesByRack.get(selection.rackId) ?? [];
      return rack ? (
        <SlotPanel
          key={`${rack.id}|${u}|${side}`}
          net={net}
          rack={rack}
          devices={devices}
          u={u}
          side={side}
        />
      ) : null;
    }
    case 'device': {
      const device = net.devices.get(selection.id);
      const rack = net.racks.get(device?.rackId ?? '');
      return device && rack ? (
        <DevicePanel key={device.id} net={net} dossier={dossier} rack={rack} device={device} />
      ) : null;
    }
    case 'port': {
      const port = net.ports.get(selection.id);
      return port ? (
        <>
          <PortHead net={net} port={port} />
          <TracePanel net={net} dossier={dossier} />
          <PortSettingsSection key={`settings|${port.id}`} net={net} dossier={dossier} port={port} />
          <PortSection key={port.id} net={net} port={port} />
        </>
      ) : null;
    }
    case 'cable': {
      const cable = net.cables.get(selection.id);
      return cable ? (
        <>
          <CableHead key={cable.id} net={net} cable={cable} />
          <TracePanel net={net} dossier={dossier} />
        </>
      ) : null;
    }
    case 'endpoint': {
      const endpoint = net.endpoints.get(selection.id);
      return endpoint ? (
        <>
          <EndpointHead key={endpoint.id} net={net} dossier={dossier} endpoint={endpoint} />
          <TracePanel net={net} dossier={dossier} />
        </>
      ) : null;
    }
    case 'vlan': {
      const vlan = dossier.vlans.find((v) => v.id === selection.id);
      return vlan ? <VlanPanel key={vlan.id} net={net} vlan={vlan} /> : null;
    }
    case 'rack': {
      const rack = net.racks.get(selection.id);
      return rack ? <RackPanel key={rack.id} net={net} dossier={dossier} rack={rack} /> : null;
    }
    case undefined:
      if (view === 'map') return <MapPanel net={net} dossier={dossier} />;
      return (
        <>
          <p className="empty-state">{t(internal ? 'nothingSelected' : 'nothingSelectedView')}</p>
          {view === 'rack' && shown && canEdit && <LibrarySection key={shown.id} net={net} rack={shown} />}
          {view === 'rack' && shown && (
            <RackPanel key={`rack|${shown.id}`} net={net} dossier={dossier} rack={shown} />
          )}
        </>
      );
    default:
      return <MapPanel net={net} dossier={dossier} />;
  }
}
