# Third-party components

RackPlanner itself is licensed under AGPL-3.0, see `LICENSE`. These components are part of the running
application and keep their own licence.

| Component                                     | Licence    | Used for               |
| --------------------------------------------- | ---------- | ---------------------- |
| React, React DOM                              | MIT        | Interface              |
| Three.js                                      | MIT        | 3D                     |
| React Three Fiber                             | MIT        | 3D in React            |
| camera-controls                               | MIT        | Camera                 |
| Zustand                                       | MIT        | State in the interface |
| Zod                                           | MIT        | Validation             |
| Fastify, @fastify/static                      | MIT        | Server                 |
| @fastify/cookie, @fastify/rate-limit          | MIT        | Sessions and limits    |
| jose                                          | MIT        | Cloudflare Access      |
| SimpleWebAuthn (server and browser)           | MIT        | Passkeys               |
| otplib                                        | MIT        | 6-digit codes          |
| @node-rs/argon2                               | MIT        | Password hashing       |
| uqr                                           | MIT        | QR codes               |
| PDFKit                                        | MIT        | PDF files              |
| yazl, yauzl                                   | MIT        | ZIP files              |
| sharp                                         | Apache-2.0 | Photos                 |
| libvips (binary that comes with sharp)        | LGPL-3.0   | Photos                 |
| Drizzle ORM                                   | Apache-2.0 | Database access        |
| better-sqlite3 (with SQLite, public domain)   | MIT        | Database               |
| IBM Plex Sans, IBM Plex Mono (via Fontsource) | OFL-1.1    | Fonts                  |
| IBM Plex Sans (via Expo Google Fonts)         | OFL-1.1    | Fonts in PDF files     |

The container is built on the official Node.js image (Debian, Node.js under MIT). `docker-compose.yml` starts
[cloudflared](https://github.com/cloudflare/cloudflared) (Apache-2.0) next to it, as a separate program.

The port parts and device templates in `packages/library` were made for this project. No drawings, photos
or logos of manufacturers were used.

## Device data from NetBox

`packages/library/data` was made from the
[NetBox device type library](https://github.com/netbox-community/devicetype-library), which is in the public
domain (CC0-1.0). The commit that was used and the selected vendors are in `tools/netbox/config.json`;
`pnpm run netbox` makes the files again. The photos in the `elevation-images` folder of that project are
not used, because the rights to them are uncertain.

The data has no port positions. Those come from the converter in `tools/netbox` and are an approximation. A
few layouts and sizes were corrected with public information of the manufacturer; each has its source in
`tools/netbox/src/known.ts`. Names of vendors and products belong to their owners and are only used to say
which device is meant.
