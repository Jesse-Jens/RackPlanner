/** The parts of the NetBox device type format that are used here. Everything else is ignored. */
export interface NamedPart {
  name: string;
  type: string;
}

export interface Interface extends NamedPart {
  mgmt_only?: boolean;
  poe_mode?: string;
  poe_type?: string;
}

export interface Bay {
  name: string;
  position?: string;
}

export interface DeviceType {
  manufacturer: string;
  model: string;
  slug: string;
  part_number?: string;
  u_height: number;
  is_full_depth?: boolean;
  subdevice_role?: string;
  comments?: string;
  description?: string;
  interfaces?: Interface[];
  'console-ports'?: NamedPart[];
  'console-server-ports'?: NamedPart[];
  'power-ports'?: (NamedPart & { maximum_draw?: number })[];
  'power-outlets'?: NamedPart[];
  'front-ports'?: NamedPart[];
  'rear-ports'?: NamedPart[];
  'module-bays'?: Bay[];
}

export type ModuleType = Omit<DeviceType, 'slug' | 'u_height'>;
