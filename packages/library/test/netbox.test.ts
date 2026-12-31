import { fitModule, layoutModel, withModule } from '@rackplanner/core';
import { zLibraryModel, zLibraryModule } from '@rackplanner/schema';
import { describe, expect, it } from 'vitest';
import { LIBRARY, MODULE_LIBRARY } from '../src/index.ts';
import { netboxModels, netboxModules } from '../src/netbox.ts';

const models = netboxModels();
const modules = netboxModules();
const named = (part: string) => {
  const model = models.find((m) => m.definition.partNumber === part || m.definition.model === part);
  if (!model) throw new Error(`${part} is not in the library`);
  return model.definition;
};

describe('converted NetBox data', () => {
  it('is valid and can be placed, every model of it', () => {
    const wrong = models.filter(
      (m) => !zLibraryModel.safeParse(m).success || layoutModel(m.definition).issues.length > 0,
    );
    expect(wrong.map((m) => m.id)).toEqual([]);
    expect(modules.filter((m) => !zLibraryModule.safeParse(m).success).map((m) => m.id)).toEqual([]);
  });

  it('has unique ids that do not clash with the own library', () => {
    const ids = [...models, ...modules, ...LIBRARY, ...MODULE_LIBRARY].map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('says where it came from, and never that it was verified', () => {
    for (const { source, definition } of models) {
      expect(source).toContain('839d19313924a83883da97ae5eb54f036dc92d16'.slice(0, 7));
      expect(definition.layoutStatus).toBe('approximate');
      expect(['unknown', 'reported']).toContain(definition.depthSource);
      expect(definition.depthMm === null).toBe(definition.depthSource === 'unknown');
    }
  });

  it('has all vendors the specification asks for', () => {
    const vendors = new Set(models.map((m) => m.definition.vendor));
    for (const vendor of [
      ...['Ubiquiti', 'HPE', 'Cisco', 'Fortinet', 'MikroTik', 'TP-Link', 'Netgear', 'Zyxel', 'Sophos'],
      ...['WatchGuard', 'Palo Alto', 'Juniper', 'Dell', 'APC', 'Panduit', 'Synology', 'Generic'],
    ]) {
      expect(
        [...vendors].some((v) => v.includes(vendor)),
        vendor,
      ).toBe(true);
    }
  });

  it('knows two layouts that differ from the usual one', () => {
    const oneRow = named('USW-Pro-Max-24-PoE').blocks.filter((b) => b.portType === 'rj45');
    expect(oneRow.every((b) => b.rows === 1)).toBe(true);
    expect(oneRow.reduce((n, b) => n + b.count, 0)).toBe(24);
    expect(named('TL-SG3428MP').blocks[0]).toMatchObject({ rows: 2, numbering: 'even-top' });
  });

  it.each(['C9200-24T', 'C9300-24T'])('takes an uplink module in a Cisco %s', (part) => {
    const model = named(part);
    const bay = model.moduleBays.find((b) => b.kind === 'network');
    const module =
      modules.find((m) => m.definition.model === `${part.slice(0, 5)}-NM-4X`)?.definition ??
      modules.find((m) => m.definition.model.startsWith(`${part.slice(0, 5)}-NM-4`))?.definition;
    const fitted = bay && module && fitModule(module, bay);
    if (!fitted) throw new Error('does not fit');
    const complete = layoutModel(withModule(model, bay.id, fitted));
    expect(complete.issues).toEqual([]);
    const uplinks = complete.ports.filter((p) => p.bayId === bay.id);
    expect(uplinks).toHaveLength(4);
    expect(new Set(complete.ports.map((p) => p.key)).size).toBe(complete.ports.length);
  });
});
