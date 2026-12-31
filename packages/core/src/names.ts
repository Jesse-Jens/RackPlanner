import type { Port } from '@rackplanner/schema';
import type { NetworkIndex } from './network.ts';

/** The device or endpoint a port belongs to. */
export function ownerName(net: NetworkIndex, port: Port): string {
  return net.devices.get(port.deviceId ?? '')?.name ?? net.endpoints.get(port.endpointId ?? '')?.name ?? '?';
}

/** "SW1 · 12", or just the name of an endpoint. */
export function portLabel(net: NetworkIndex, portId: string | null): string {
  const port = portId ? net.ports.get(portId) : undefined;
  if (!port) return '?';
  const owner = ownerName(net, port);
  return port.endpointId ? owner : `${owner} · ${port.name}`;
}
