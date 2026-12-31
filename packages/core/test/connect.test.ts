import type { CableKind, PortFunction, PortType, Transceiver } from '@rackplanner/schema';
import { describe, expect, it } from 'vitest';
import { type ConnectionEnd, checkConnection, checkPath, indexNetwork, trace } from '../src/index.ts';
import { builder, fiberPanelModel, switchModel } from './fixtures.ts';

let n = 0;
const end = (
  portType: PortType,
  transceiver: Pick<Transceiver, 'kind' | 'connector'> | null = null,
  fn: PortFunction = 'network',
): ConnectionEnd => ({ port: { id: `p${n++}`, portType, function: fn }, transceiver });
const run = (kind: CableKind, a: ConnectionEnd, ...b: ConnectionEnd[]) =>
  checkConnection(kind, a, b).map((i) => `${i.severity}:${i.code}`);

const SR = { kind: 'sr', connector: 'lc-duplex' } as const;
const LR = { kind: 'lr', connector: 'lc-duplex' } as const;
const COPPER = { kind: 'rj45', connector: 'rj45' } as const;

describe('checkConnection', () => {
  it('accepts ordinary connections', () => {
    expect(run('cat6', end('rj45'), end('rj45'))).toEqual([]);
    expect(run('cat6a', end('idc'), end('idc'))).toEqual([]);
    expect(run('dac', end('sfp+'), end('sfp+'))).toEqual([]);
    expect(run('fiber-om4', end('sfp+', SR), end('lc-duplex'))).toEqual([]);
    expect(run('fiber-os2', end('sfp+', LR), end('sfp+', LR))).toEqual([]);
    expect(run('cat6a', end('sfp+', COPPER), end('rj45'))).toEqual([]);
  });

  it('refuses plugs that cannot fit', () => {
    expect(run('cat6', end('rj45'), end('lc-duplex'))).toEqual(['error:plug_does_not_fit']);
    expect(run('dac', end('sfp+'), end('rj45'))).toEqual(['error:plug_does_not_fit']);
    expect(run('dac', end('sfp+'), end('qsfp28'))).toEqual(['error:plug_does_not_fit']);
    expect(run('cat6', end('rj45'), end('c14', null, 'power_in'))).toEqual(['error:plug_does_not_fit']);
  });

  it('asks for a transceiver without calling it wrong or right', () => {
    expect(run('fiber-om4', end('sfp+'), end('lc-duplex'))).toEqual(['unverifiable:transceiver_unknown']);
  });

  it('matches transceivers with the fibre and with each other', () => {
    expect(run('fiber-os2', end('sfp+', SR), end('lc-duplex'))).toEqual(['error:transceiver_fiber']);
    expect(run('fiber-om4', end('sfp+', LR), end('lc-duplex'))).toEqual(['warning:transceiver_fiber']);
    expect(run('fiber-om4', end('sfp+', COPPER), end('lc-duplex'))).toEqual(['error:transceiver_connector']);
    expect(run('fiber-om4', end('sfp+', SR), end('sfp+', LR))).toContain('error:transceiver_mismatch');
    const bx = (kind: 'bx-u' | 'bx-d') => end('sfp', { kind, connector: 'lc-simplex' });
    expect(run('fiber-os2', bx('bx-u'), bx('bx-d'))).toEqual([]);
    expect(run('fiber-os2', bx('bx-u'), bx('bx-u'))).toEqual(['error:transceiver_mismatch']);
  });

  it('only lets breakout cables have several ends', () => {
    expect(run('dac-breakout', end('qsfp28'), end('sfp28'), end('sfp28'))).toEqual([]);
    expect(run('dac-breakout', end('sfp28'), end('sfp28'))).toEqual(['error:plug_does_not_fit']);
    expect(run('cat6', end('rj45'), end('rj45'), end('rj45'))).toEqual(['error:too_many_ends']);
  });

  it('checks the direction of power', () => {
    const outlet = end('c13', null, 'power_out');
    expect(run('power-c13-c14', outlet, end('c14', null, 'power_in'))).toEqual([]);
    expect(run('power-c13-c14', end('c14', null, 'power_in'), end('c14', null, 'power_in'))).toEqual([
      'error:power_direction',
    ]);
  });

  it('refuses a port that is taken and a cable to itself', () => {
    expect(run('cat6', { ...end('rj45'), inUse: true }, end('rj45'))).toEqual(['error:port_in_use']);
    const a = end('rj45');
    expect(run('cat6', a, a)).toEqual(['error:same_port']);
  });

  it('warns about unusual but possible connections', () => {
    expect(run('dac', end('sfp+'), end('sfp28'))).toEqual(['warning:unusual_combination']);
  });
});

describe('checkPath', () => {
  it('compares transceivers across fibre panels', () => {
    const { b, rack } = builder();
    const [s1, s2] = [b.device(rack, 'S1', switchModel, 1), b.device(rack, 'S2', switchModel, 2)];
    const panel = b.device(rack, 'FP', fiberPanelModel, 3);
    b.cable('fiber-om4', b.port(s1, 'sfp:1'), b.port(panel, 'fiber:1'));
    b.cable('fiber-om4', b.port(panel, 'fiber:1:back'), b.port(s2, 'sfp:1'));
    b.transceiver(b.port(s1, 'sfp:1'), 'sr', 'lc-duplex', 10_000);
    const check = () => {
      const net = indexNetwork(b.dossier);
      const [path] = trace(net, { kind: 'port', id: b.port(s1, 'sfp:1').id });
      return path ? checkPath(net, path).map((i) => i.code) : null;
    };
    expect(check()).toEqual([]);
    b.transceiver(b.port(s2, 'sfp:1'), 'lr', 'lc-duplex', 10_000);
    expect(check()).toEqual(['transceiver_mismatch']);
  });

  it('refuses a path with multimode and single-mode fibre', () => {
    const { b, rack } = builder();
    const [s1, s2] = [b.device(rack, 'S1', switchModel, 1), b.device(rack, 'S2', switchModel, 2)];
    const panel = b.device(rack, 'FP', fiberPanelModel, 3);
    b.cable('fiber-om3', b.port(s1, 'sfp:1'), b.port(panel, 'fiber:1'));
    const second = b.cable('fiber-om4', b.port(panel, 'fiber:1:back'), b.port(s2, 'sfp:1'));
    const codes = () => {
      const net = indexNetwork(b.dossier);
      const [path] = trace(net, { kind: 'port', id: b.port(s1, 'sfp:1').id });
      return path ? checkPath(net, path).map((i) => i.code) : null;
    };
    expect(codes()).toEqual([]);
    second.kind = 'fiber-os2';
    expect(codes()).toEqual(['fiber_mix']);
  });
});
