# Contributing

Thank you for helping. The most useful thing you can add is a device model that is right.

## Add or correct a model

You do not need to program for this. Open the **Library** in RackPlanner, make the model with the builder and check it
in the preview. To share it with everybody, open an issue or a pull request with:

1. **A source for every size and for the layout of the ports.** That is a datasheet or installation guide of the
   manufacturer, with a link, or "measured by hand" with what you measured and how. Without a source it is not
   added, because somebody will order a rack that is too shallow because of it.
2. The brand, the type exactly as on the label, the height in U, and width, height and depth in millimetres.
3. The ports in the order in which they are on the device, seen from the front and from the rear.

Leave out what you do not know. "Unknown" is a normal value: the application shows it and does not guess.

**No photos or drawings of a manufacturer, no logos and no CAD files**, not even as an attachment. They have
rights on them. Do not use the pictures in the `elevation-images` folder of NetBox either: it is not clear who owns
them. A photo you took yourself is fine to explain something in an issue, as long as it shows no names, addresses or
labels of a customer.

Where it goes in the code:

| What                                                 | Where                                                                                                          |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| A general device, such as "Switch 24x RJ45, 4x SFP+" | `packages/library/src/templates.ts`                                                                            |
| A real model that NetBox has, with a wrong size      | `tools/netbox/src/known.ts` with the source, then `pnpm run netbox`                                            |
| A real model that NetBox does not have               | Add it to [NetBox](https://github.com/netbox-community/devicetype-library) first, then run the converter again |
| A new kind of port                                   | `packages/library/src/parts.ts`                                                                                |

Do not change `packages/library/data` by hand: the converter overwrites it.

## Change the application

`README.md` says how to start it and `CLAUDE.md` describes the structure and the rules. `docs/SPEC.md` (Dutch) is the
specification, including a list of things that will not be built, such as monitoring, SNMP and reading or
configuring devices. Open an issue before you start on something large.

- `pnpm check` and `pnpm test:e2e` have to pass, and so does `pnpm build`.
- Rules belong in `packages/core`, with a test.
- Both languages in `packages/text`: Dutch and English.
- Write down in `docs/DECISIONS.md` why you chose something that is not obvious.
- **Only made-up data** in code, tests, issues and screenshots. IP addresses from `192.0.2.0/24`, `198.51.100.0/24` and
  `203.0.113.0/24`. Never a real customer, address, password or key.
- No new outgoing connections, no telemetry, no fields for passwords or keys.
- A new package needs a licence that fits AGPL-3.0; add it to `THIRD_PARTY.md`.

What you contribute gets the same licence as the rest: [AGPL-3.0](LICENSE).

## A security problem

Do not open a public issue. Use **Security > Report a vulnerability** on GitHub, so it can be fixed before everybody reads
about it.
