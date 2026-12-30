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
| Drizzle ORM                                   | Apache-2.0 | Database access        |
| better-sqlite3 (with SQLite, public domain)   | MIT        | Database               |
| IBM Plex Sans, IBM Plex Mono (via Fontsource) | OFL-1.1    | Fonts                  |

The port parts and device templates in `packages/library` were made for this project. No drawings, photos
or logos of manufacturers were used. No data from NetBox is included yet; it will be listed here when it is.
