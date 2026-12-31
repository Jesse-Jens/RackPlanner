# RackPlanner

Records network racks of customers and designs new ones, with a 3D view in which every cable can be
followed from port to endpoint. `docs/SPEC.md` (Dutch) is the full specification and wins over every
other source. Build in the order of chapter 20. Small technical decisions go in `docs/DECISIONS.md`.

## Commands

```bash
pnpm install
pnpm dev          # demo data, API on 127.0.0.1:3000, web on http://127.0.0.1:5173, customers on 5174
pnpm check        # lint, typecheck and unit tests
pnpm build        # typecheck and build the web app; the server serves apps/web/dist
pnpm test:e2e     # browser tests; stop `pnpm dev` first
pnpm db:generate  # new migration after a change in apps/server/src/db/schema.ts
node apps/server/test/container.ts  # container, backup and restore; first `docker build -t rackplanner .`
pnpm run netbox   # convert the NetBox device library again (needs internet)
```

- Needs Node 26. Node runs the TypeScript files directly, so imports end in `.ts` and only erasable syntax is allowed.
- `CHROMIUM_PATH=/path/to/chromium` makes the browser tests use an installed browser.
- Start over with the demo data: stop the server, delete `data/`, run `pnpm dev`.

## Structure

| Folder             | Content                                                                                                                                                                                                                                                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/schema`  | Zod schemas and types, shared by server and web                                                                                                                                                                                                                                                                        |
| `packages/core`    | All rules without framework: layout, placement, tracing, cable routes, checks. No React, no database                                                                                                                                                                                                                   |
| `packages/library` | Device templates, modules and 3D parts as plain data. `data/` is made by `tools/netbox`, do not edit it by hand; import it only on the server, from `@rackplanner/library/netbox`                                                                                                                                      |
| `packages/text`    | All words in Dutch and English, and how things in a network are described. Used by the web app and by exports                                                                                                                                                                                                          |
| `tools/netbox`     | Converts the NetBox device library; corrections with a source go in `src/known.ts`                                                                                                                                                                                                                                     |
| `apps/server`      | Fastify API and SQLite. `src/db/drawing-store.ts` is the only way to customer data, `src/demo` is the made-up content, `src/auth` signs in, `src/export` makes PDF, CSV, labels and ZIP, `src/backup` makes and restores backups, `src/cli.ts` has the commands of the container, `src/http.ts` protects every request |
| `apps/web`         | React. `src/scene` is 3D (`build.ts` is plain data, `graph.ts` is Three.js), `src/views` is 2D, `src/library.ts` loads models                                                                                                                                                                                          |

What a customer gets is made by `customerView` in `packages/core/src/customer-view.ts`, from a list of fields.
A new field is hidden until it is on that list. `apps/web/src/customer` is the application for customers and is
also "view as customer"; shared parts call `useShows()` to leave out what is not there or only for staff.

A device in a rack has its own copy of its model, including the modules in its bays. Triggers of the database
are in `apps/server/src/db/rules.sql` and are made again at every start, so migrations do not contain them.
The server makes a backup and tries a migration on a copy first; when that fails it does not start.

Name, logo, colours and limits are settings in the database (`packages/schema/src/settings.ts`). Node does not run
TypeScript under `node_modules`, so the container keeps the packages in `packages/`.

Units are millimetres. Face coordinates start top-left of the chassis with y down. Rack space has x to
the right, y up and z towards the viewer; the origin is the middle of the bottom of the front rails.

Every change to a drawing is a command: a list of rows with their old and new values. In the web app call
`edit((e) => e.moveDevice(…))` from `src/store.ts`; `Edit` in `packages/core/src/edit.ts` builds the
command and `validate.ts` checks it, in the browser and again on the server. Add rules there, not in a
component or a route.

## Fixed decisions (chapter 2)

- 19 inch racks of 1U to 52U, front and rear, with a depth check. Unknown sizes stay unknown: never invent a measurement.
- 3D models come from parameters. No CAD files, product photos or brand logos. Do not take over NetBox `elevation-images`.
- Port configuration is only recorded. No command generation and no reading of devices.
- One Docker container with SQLite. Licence AGPL-3.0.
- Not to be built: monitoring, live status, SNMP, SSH, command generation, live collaboration, full offline use, payments, 10 inch racks, imports from UniFi or other systems.

## Security (chapter 15)

- Every access to customer data goes through the one layer that requires `customer_id`. Ids of another customer give 404. A new route must be added to the isolation test, which fails otherwise.
- Two listeners: staff (`PORT`) and customers (`CUSTOMER_PORT`). Every route declares its `access` level; staff routes do not exist on the customer listener.
- Never store passwords, wifi keys, SNMP communities or API keys, and add no fields for them.
- The audit log cannot be changed and contains no secrets.
- Strict Content Security Policy without external sources. No telemetry and no outgoing connections, except fetching the Access keys.
- The development user only exists with `NODE_ENV=development` on the loopback address. The server refuses to start without a way to log in.
- Do not write cryptography; use a maintained library.

## Working method

- Code, commits and technical documentation in English. The interface is Dutch (default) and English; both languages in `packages/text`.
- No name, logo or data of a company that uses the application in code, documentation or commits; those are settings.
- Only made-up data in examples, tests and screenshots. IP addresses from `192.0.2.0/24`, `198.51.100.0/24` and `203.0.113.0/24`.
- Colour is never the only sign. Everything in 3D can also be reached in 2D or a table.
- A part is done when the tests pass, the build works and it was looked at in a browser. Say honestly what does not work or was not tested. Acceptance points 1, 4 and 8 of chapter 19.2 need a person.
