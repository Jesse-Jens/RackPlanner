# RackPlanner

Record network racks and design new ones, with a 3D view in which every cable can be followed from port
to endpoint.

![Front of the demo rack](docs/images/front.png)

**Status: new.** Everything in the list below works and is tested, but it has not been used in practice for long. The
sizes of most device models are approximate and marked as such; check the depth before you order something.

## What works

- Customers with sites, rooms and racks, and a map of the cables between racks
- Front and rear of a rack in 3D and 2D, and a side view with depths
- Click a port, cable or endpoint to see the whole path, up to the gateway
- See what fits in a position, including devices on the opposite rails; place, move, copy and remove devices
- A library with templates and about 2,900 models converted from NetBox, a model builder with a live 3D
  preview, and modules in slots, such as the uplinks of a Cisco C9300
- Connect cables between ports, also in another rack; the app only offers cables that fit
- Fast entry: drag models into the rack, patch a range of ports at once, and paste patch points from a
  spreadsheet; favourites, search over the whole drawing and keyboard shortcuts (press `?`)
- VLANs and the settings of every port, also for several ports at once, and a filter on VLAN, kind of cable,
  PoE, status, device or problems
- Checks on sizes, addresses, PoE, trunks and security, with an explanation, a place and a status: open,
  accepted with a reason, or solved; and a list of everything that is still unknown
- Power per UPS and power strip with a warning from a limit you choose, and an outage analysis: what loses its
  power or its connection to the gateway when something fails, with a list of all single points of failure
- Designs: a copy of the current drawing to work out an extension, with all differences in a list and in
  colour in 3D, a list of materials, and an archive of older drawings
- A view for the customer with an own account: look around, follow every path and search, but change nothing.
  Changes appear within a few seconds, or after "release" when the view is paused. You choose per customer
  what is visible and which designs are shared, and see exactly the same with "view as customer". A
  presentation mode is there for a projector
- A patch instruction with one step per cable, to tick off on site while the cable lights up in 3D
- PDF files with elevations, patch list, VLANs, materials and findings, lists as CSV, and sheets of labels with
  your own pattern or in the style of TIA-606, with a QR code per rack
- A date, a name and photos for every check on site, and a list of racks that were not checked for too long
- A whole customer as one ZIP file, to keep or to import again
- Undo and redo, changes that wait for a lost connection, and a choice when two people change the same rack
- Signing in with Cloudflare Access, or with a passkey or a password and code; roles, invitations and an
  audit log
- A daily backup with a tested way back, and a backup before every update
- Your own name, logo and colours
- Dutch and English

![Path from an endpoint to the gateway](docs/images/trace.png)

![Map of the demo customer with three racks](docs/images/map.png)

![One step of a patch instruction, with its cable in 3D](docs/images/patch.png)

![Model builder](docs/images/builder.png)

## Install

You need [Docker](https://docs.docker.com/get-started/get-docker/).

```bash
git clone https://github.com/jesse-jens/rackplanner.git && cd rackplanner
```

```bash
docker compose -f docker-compose.local.yml up -d --build
```

```bash
docker compose -f docker-compose.local.yml logs app | grep setup
```

Open the address from the last command to make the first administrator, with a passkey or a password. RackPlanner is on
<http://localhost:3000> and starts empty. Two made-up customers to look around in:

```bash
docker compose -f docker-compose.local.yml run --rm app demo
```

Then read:

- [Local installation](docs/INSTALL-LOCAL.md): other computers, HTTPS, updates and settings
- [Behind Cloudflare](docs/DEPLOY-CLOUDFLARE.md): a tunnel, Entra ID, MFA and a separate address for customers
- [Backup and restore](docs/BACKUP.md): **the daily backup is on the same disk, so also keep an encrypted copy elsewhere**

The name, logo and colours of your own organisation are under **Settings**.

## Develop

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

Open <http://127.0.0.1:5173> for the application of staff, and <http://127.0.0.1:5174> for the one of
customers, where you choose a made-up customer to sign in as. The demo data is created the first time. It is
stored in `data/`; stop the server and delete that folder to start over.

`CLAUDE.md` describes the commands and structure, `docs/SPEC.md` (Dutch) is the specification,
`docs/DECISIONS.md` explains the choices and [CONTRIBUTING.md](CONTRIBUTING.md) says how to add a model.

## Measure the 3D speed

Open <http://127.0.0.1:5173/dev/benchmark> while `pnpm dev` is running. It draws three full 49U racks with
120 devices and 1,500 cables and compares the result with the targets. This only says something on a
computer with a graphics card. `docs/ACCEPTANCE.md` (Dutch) describes this and the other tests that need a person.

## Device library

NetBox knows which ports a device has, but not where they are, and it has no depth in millimetres. Converted
models therefore say "approximate layout". Open a model in the library to correct it, state the source and
mark it as verified; a new version of the application does not overwrite corrected models. Devices that are
already in a rack keep their own copy and offer the newer version.

This converts the NetBox data again, with the commit and vendors from `tools/netbox/config.json`:

```bash
pnpm run netbox
```

## Licence

[AGPL-3.0](LICENSE). See [THIRD_PARTY.md](THIRD_PARTY.md) for the components used.
