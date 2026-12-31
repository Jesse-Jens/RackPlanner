# RackPlanner

Record network racks and design new ones, with a 3D view in which every cable can be followed from port
to endpoint.

![Front of the demo rack](docs/images/front.png)

**Status: early development.** Docker, backups and exports do not exist yet, so do not enter real customer
data.

## What works

- Customers with sites, rooms and racks, and a map of the cables between racks
- Front and rear of a rack in 3D and 2D, and a side view with depths
- Click a port, cable or endpoint to see the whole path, up to the gateway
- See what fits in a position, including devices on the opposite rails; place, move and remove devices
- Connect cables between ports, also in another rack; the app only offers cables that fit
- Undo and redo, changes that wait for a lost connection, and a choice when two people change the same rack
- Signing in with Cloudflare Access, or with a passkey or a password and code; roles, invitations and an
  audit log
- Dutch and English

![Path from an endpoint to the gateway](docs/images/trace.png)

![Map of the demo customer with three racks](docs/images/map.png)

## Start

You need [Node.js 26](https://nodejs.org) and pnpm.

```bash
npm install -g pnpm
```

```bash
pnpm install
```

```bash
pnpm dev
```

Open <http://127.0.0.1:5173>. The demo data is made up and is created the first time. It is stored in
`data/`; stop the server and delete that folder to start over.

## Measure the 3D speed

Open <http://127.0.0.1:5173/dev/benchmark> while `pnpm dev` is running. It draws three full 49U racks with
120 devices and 1,500 cables and compares the result with the targets. This only says something on a
computer with a graphics card.

## Develop

`CLAUDE.md` describes the commands and structure, `docs/SPEC.md` (Dutch) is the specification and
`docs/DECISIONS.md` explains the choices.

## Licence

[AGPL-3.0](LICENSE). See [THIRD_PARTY.md](THIRD_PARTY.md) for the components used.
