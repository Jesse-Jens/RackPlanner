import type { Dossier } from '@rackplanner/schema';
import { bakery } from './bakery.ts';
import { extension } from './extension.ts';
import { logistics } from './logistics.ts';

export { bakery, extension, logistics };

export interface DemoCustomer {
  dossier: Dossier;
  /** Copies of the drawing above, with changes. */
  designs: Dossier[];
  internalNotes: string;
  /** Account for the customer view. It has no password; only development mode lets it sign in. */
  account: { name: string; email: string };
}

export function demoCustomers(): DemoCustomer[] {
  const large = logistics();
  return [
    {
      dossier: bakery(),
      designs: [],
      internalNotes: 'Bezoek alleen voor 6.00 uur of na sluitingstijd.',
      account: { name: 'Bo Voorbeeld', email: 'bo@bakkerij.example' },
    },
    {
      dossier: large,
      designs: [extension(large)],
      internalNotes:
        'Aanmelden bij de receptie. Het magazijn is alleen met veiligheidsschoenen toegankelijk.',
      account: { name: 'Lou Voorbeeld', email: 'lou@logistiek.example' },
    },
  ];
}
