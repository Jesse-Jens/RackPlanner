# Decisions

Small technical decisions, newest part last. Format: choice, then the reason.

## 2026-12-30: checkpoint 1

### Repository and tools

- **The repository is public for now.** The owner uses it for testing and will make it private later. Chapter 17 of the specification asks for a private repository, so nothing confidential may be pushed. The specification itself does name the company it was written for.
- **`SUPERPROMPT-rackplanner.md` moved to `docs/SPEC.md`**, as chapter 1 asks.
- **Node 26 LTS runs TypeScript directly.** No build step or extra runner for the server and the packages.
- **Biome instead of ESLint and Prettier.** The TypeScript plugin for ESLint does not support TypeScript 7 yet, and one tool does both jobs.
- **No `drei`.** Only a few helpers were needed, it brings a large dependency tree, and some parts load fonts from outside, which the security policy forbids.
- **Zustand for state, a small dictionary of our own for translations.** Two languages do not need a translation framework; the compiler checks that every text exists in both.
- **Development mode is set in `apps/server/development.env`** instead of in the command, so `pnpm dev` also works on Windows. The file contains no secrets.
- **CI follows later** (15.4). Lint, types, unit tests and browser tests already run with single commands.

### Data model

- **A wall outlet is an endpoint with two paired ports.** Tracing goes through it exactly like through a patch panel.
- **A cable end without a port means "not recorded yet".** That is different from a cable that is not there, and tracing says so.
- **Punch-down contacts have their own port type, `idc`.** The rear of a patch panel port is not an RJ45 socket.
- **Rack names are unique per site, ignoring case.** The site is repeated on the rack so the database can enforce it.
- **The audit log is append-only by database triggers and has no foreign keys.** It has to survive the removal of what it describes. Removing a customer (15.3) clears the before and after values and keeps who did what and when; the trigger allows exactly that change and no other. Approved by the owner.
- **Coordinates on a face are millimetres from the top-left of the chassis.** The same numbers work for 2D and 3D.
- **Port sizes are nominal** and shared by all models. They are not measurements of a product.
- **All templates have estimated depths and an approximate layout**, and the interface shows that.

### Placement and cables

- **Devices on a shelf share the U of the shelf.**
- **Cable length is the drawn route plus 200 mm, rounded up to a standard length.** Above 10 m in steps of 5 m.
- **A cable between two devices next to the same cable manager does not go through the side of the rack.** A cable that passes other devices does, also on its way to a brush panel.

### 3D

- **One mesh per kind of part (instancing) and one mesh of cables per rack.** Colour and state are data, so selecting does not rebuild anything.
- **Two levels of detail, for parts and for cables separately.** Cables are most of the triangles and stay simple for longer.
- **Own hit testing instead of testing triangles.** Fewer comparisons, and thin cables get a margin so they are easy to hit.
- **The selected path has a dark edge and frames around its ports.** Grey and white cables would disappear in the dimmed scene, and colour may not be the only sign.
- **The benchmark measures in development mode.** The specification asks for that. React is slower there than in the built version, so the selection time is on the safe side.

## 2026-12-30: part 2, signing in

- **Two listeners in one process, one for staff and one for customers, in both sign-in modes.** Staff routes do not exist on the customer port, so a mistake in the tunnel or in a role cannot open them. In local mode this is also the answer to the missing second host name (15.2). Approved by the owner.
- **With an address set, a request for another host name gets 404.** A tunnel that points to the wrong port then shows nothing instead of the wrong entrance.
- **Every API route has to declare who may use it.** The server does not start when one does not.
- **Accounts are looked up on every request**, also with Cloudflare Access. Blocking someone works at once.
- **Sessions are random tokens in a cookie, stored as a hash.** Twelve hours without use or seven days in total ends them.
- **One form for email, password and code, and one answer for every failure.** Nobody can find out which accounts exist. A code from the app works once.
- **An invitation is a one-time link with the token behind the `#`,** which browsers do not send to a server or proxy. Using it replaces all earlier ways to sign in, so it is also the way back after losing a phone.
- **Changes are only accepted when the browser says they come from our own page** (`Origin` or `Sec-Fetch-Site`). Together with `SameSite=Strict` no separate CSRF token is needed.
- **Passkeys need a name, not an address.** Use `localhost` instead of `127.0.0.1` to try local mode.
- **Secrets for the 6-digit codes are stored readable in the database.** The server needs them to check a code; encrypting them with a key next to the database adds nothing. Backups therefore have to be protected.
- **Translations are one table with both languages on a line.** A missing translation is an error of the compiler.

## 2026-12-31: part 3, customers, places and several racks

- **One kind of request for every change to a drawing: a command.** It lists the rows that are added, changed or removed, with their old values. The rules in `packages/core` check it in the browser and again on the server. A new action in the interface therefore needs no new route.
- **A command has an id and is carried out once.** After a lost connection the browser can send it again without doing it twice.
- **Every rack has a revision, and so has the drawing.** Two people can work in different racks of a customer at the same time. When they change the same rack, the second one sees both sides and chooses; nothing is overwritten silently.
- **Undo sends the opposite command.** It goes through the same checks and shows up in the audit log like any other change.
- **Changes that wait for a connection are kept in the browser (IndexedDB)**, only those changes and not the whole drawing. Signing out removes them. Working fully offline is not a goal (chapter 2).
- **Sizes of a new rack are never filled in.** The form refuses to save without the distance between the rails and offers to copy the sizes of another rack. Only the free cable space starts at 100 mm, as the specification says.
- **A rack, site or device is removed without asking when it is empty**, because it can be undone. With contents the app says what else will disappear. Removing a customer cannot be undone and asks to type the name.
- **The overview map is an ordinary SVG with a small layout of its own.** Lines between racks move up until their labels no longer touch. Next to it is the same content as a list.
- **The open rack and section are in the address**, so a link or a reload opens the same thing. The address contains ids, never the name of a customer.
- **Notes warn when they look like they contain a password or key** and still save. The check is a guess, so it cannot refuse.
- **The demo customer accounts only work in development mode.** They have no password, and the screen to choose one does not exist in production.

## 2026-12-31: part 4, model library and builder

### Library

- **A device in a rack has a copy of its model.** A correction in the library never changes a customer file by itself; the device panel offers the newer version and first asks what happens to cables whose port disappears. A depth that was measured on site and installed modules are kept.
- **Three origins: template, NetBox and own.** Templates can only be copied, NetBox models can be corrected in place and are then left alone by updates, own models are free. A model that is in a rack cannot be removed.
- **The list has summaries only.** 2,900 full models would be 4 MB; the browser gets the rest per model.
- **The data of NetBox is in the repository as one line per model**, converted from a fixed commit. The application fetches nothing while it runs, and a new commit gives a readable difference.
- **Models that cannot be drawn without overlap are left out** (15 of about 3,400), just like blades and devices without any wired port. Leaving them out is honest; a wrong drawing is not.
- **An unknown depth stays unknown.** `is_full_depth` is not a size. Sizes that come from the comments in NetBox or from search results get the depth source "reported by others, not checked", with the source next to it. "Datasheet" is only for a person who looked at one.
- **All converted models stay "approximate".** The manufacturers' sites could not be opened from the build environment, so the 14 models of paragraph 5.6 were compared with search results of their datasheets, not with the datasheets themselves.
- **Extra port types** (SFP56, QSFP56, QSFP-DD, OSFP, low voltage, other power, other) because NetBox devices have them. "Other" has a neutral shape.

### Modules

- **A module bay is a rectangle on the face; a module is arranged in it when it is installed.** NetBox does not say how large a module is. The ports get the id of the bay in their key, so the same module can be in two bays.
- **Any module that fits in the drawing can be installed.** Which module a device accepts is not public in a form that can be checked. Modules of the same series come first and the dialog says what is not checked.
- **There is no builder for own modules.** 14 general modules and about 900 of the chosen vendors cover the need; making the ports part of the device itself is the way out for the rest.

### Drawing and placing

- **Devices without rack units stand on a shelf or hang in a mounting kit.** In a kit they take the units they need, and a neutral plate is drawn around them.
- **Upright power strips hang beside the rear rails, one on each side**, and are checked against the height of the rack and the space to the rear door.
- **The builder places a new part in the first free spot.** Overlap and parts outside the face are shown and make the model a draft that cannot be placed.

### Database

- **Triggers are in `rules.sql` and are made again at every start.** SQLite can only change a CHECK by building the table again, which would drop its triggers without a word. Foreign keys are off during a migration and checked afterwards.

## 2026-12-31: part 5, fast entry

- **Quick entry is a section of its own** with an endpoint table and bulk patching. Both need the width of the screen, and both are one step for undo.
- **The preview runs the real code.** The table and bulk patching carry out the change on a throw-away copy and show the result, so the preview cannot promise something else than what happens.
- **A line with a mistake is skipped as a whole and stays in the table.** The other lines are saved. Half a line would leave cables that nobody knows are incomplete.
- **Pasting recognises headings in Dutch and English.** Without headings the cells go in from the chosen cell. An empty panel or switch means the one on the line above, as people write it in a spreadsheet.
- **The length of a new cable inside a row is calculated from its route** when it is left empty, and marked as calculated. Fixed cabling to a room stays unknown, because the building is not drawn.
- **Dragging uses pointer events**, because drag and drop of the browser does not work on touch screens. On a touch screen the grip starts dragging, so the list can still scroll. Everything that can be dragged can also be done with a form.
- **New devices get a short name such as SW2.** These names are typed in tables and printed on labels.
- **Favourites and recently used models are kept in the browser**, per device and not per user. They are a convenience and hold no customer data; nothing breaks when they are gone.
- **A shortcut presses the button that names it** (`aria-keyshortcuts`). It therefore does exactly what the button does and nothing when the button is not there. Shortcuts of one character can be turned off, for people who use speech input (WCAG 2.1.4).
- **Searching covers the open drawing**, with all sites, racks, ports, endpoints and cables of that customer. Existing network and design are separate drawings; one list with both would show everything twice.
- **Signing out with Cloudflare Access also removes waiting changes** and warns when there are any.

## 2026-12-31: part 6, port settings, VLANs and checks

- **The checks are plain functions over the drawing** (`packages/core/src/checks.ts`), without storage of their own. The browser runs them after every change; the largest test drawing (4,470 ports, 1,500 cables) takes about 20 ms.
- **Four levels: error, warning, point of attention and "cannot be checked".** Missing data never leads to "fine". When nothing is found the text says that the checks only use what was entered, and how many points could not be checked.
- **A finding that concerns many ports of a device is one finding.** 40 free ports that are on are one thing to do, not 40.
- **Accepting a finding is an ordinary command** with a reason, so it can be undone and is in the audit log. The server fills in the name of the person. The decision belongs to the situation: when that changes, for instance because another port joins, the finding comes back. Only the absence of 802.1X is decided per device.
- **"Solved" is recorded by the server** when a change makes a finding disappear, with the name and the finding as it was. Two things do not count: missing data that was filled in, and problems of something that was removed from the drawing.
- **The time of a decision comes from the browser**, because the change is made there and may be sent later. The audit log has the time of the server.
- **"Still to find out" lists what is recorded as unknown.** An empty serial number, MAC or IP address is not in it: many devices have none, and the list would be too long to work with. A free port only has to be known to be on or off.
- **The purpose of a VLAN decides what the security checks say**, not its name or number.
- **Endpoint kind "guest connection" was added** for the check on guests in a user VLAN. Cameras count as IoT there.
- **Settings of several ports: every field starts as "do not change".** A copied configuration leaves out the description, because that says what is behind that one port, and leaves PoE alone on ports that cannot supply it.
- **The filter works on the 3D view, the elevation and the table of cables together.** A selection goes first; the filter returns when the selection is cleared.
- **The report as PDF is part of part 10**, with the other exports.

## 2026-12-31: part 7, power and outage

- **Power follows the recorded cables** (`packages/core/src/power.ts`). A device with two supplies counts in full at both UPSes, because either side has to carry it alone when the other fails.
- **The sum of the maxima only warns; measured power can be an error.** Devices hardly ever use their maximum at the same time. Measured power is one number per device: for a UPS or power strip what it supplies, for anything else what it uses. Without a meter on the UPS the measured devices behind it are added up, with the number that is missing.
- **The limit for the warning is a setting of the installation**, 80% by default, and not of a customer. Settings are one row with a JSON value, so a new one needs no migration. Only administrators can change them and the audit log has the old and new value. The slack for calculated cable lengths is the second setting.
- **Two supplies on one group in the wall is no finding**, because the specification asks for the same UPS or power strip and many small sites have one group. The outage analysis does show the group.
- **An outage is worked out again from the wall and from the gateways** (`packages/core/src/outage.ts`), and compared with the situation without it. Double uplinks, LAGs, second gateways and double supplies need no rules of their own that way.
- **A port that was switched off carries nothing.** Counting it as a second path would promise a safety that is not there.
- **Without a recorded supply a device counts as always on**, and the screen says for how many that is so. "Still to find out" lists them.
- **An endpoint loses power when it gets PoE**, which is known from its recorded demand.
- **Something that only concerns one endpoint is not in the list of single points of failure**, except the connection to the provider. Nearly every patch cable would be in it otherwise. Panels are in it, although they rarely fail.
- **The analysis can be shown as a filter** in the 3D view, the elevation and the table of cables. The largest test drawing takes about 160 ms for the whole list, which only runs when the list is open.

## 2026-12-31: part 8, designs, differences and materials

- **A design is a full copy with ids of its own**, and every record remembers the very first record it came from, also in a copy of a copy. Two drawings of a customer can always be compared, however many designs were carried out in between.
- **A customer has one current drawing.** The database enforces that. Everything else is a design or in the archive. A design is always made from the current drawing, also when that is still empty.
- **The drawing a design was made from is stored with it**, compressed. Only that shows what changed in the current drawing afterwards. It is removed when the design is carried out.
- **Differences are shown as people see things**: settings and transceivers count as a change of the port, a cable that was replugged has moved, and the ports of a new device are not listed one by one. Something that moved and also changed counts as moved, with the changes written below it.
- **Nothing is merged.** When the current drawing changed after the design was made, the screen lists what is not in the design. Carrying out is only possible after ticking that this was seen, and the server refuses when either drawing is not the version that was on the screen.
- **After carrying out, the old drawing is in the archive and cannot be changed**, not by a waiting change from another browser either. That person sees what was not saved. It cannot be undone, because changes made after it would be lost without a word.
- **The date on which a rack was last checked goes along**, because that is about the rack itself. Accepted findings go along too: their key uses the first id. The list of solved findings stays with the old drawing.
- **New cables in a design get the status "planned"**, and so does a cable that is plugged in somewhere else. Carrying out sets them to "connected", unless the box is cleared.
- **In 3D everything that stays the same is grey.** Added is green, removed red, moved blue and changed amber, always with a sign and a word in the label and the list. What was removed is shown in the current situation, so nothing is drawn through each other.
- **The materials list compares object by object.** A cable that is replugged is not on it. What is left over is counted separately and not subtracted, because the tool cannot know whether it is good enough to use again. Calculated lengths are rounded up to a common size; cabling of the building is a group of its own.
- **The audit log is ordered by the order in which rows were added**, not by id, because ids within one millisecond have no fixed order.

## 2026-12-31: part 9, what the customer sees

- **The server builds the customer view from a list of fields per type** (`packages/core/src/customer-view.ts`). A new field is therefore hidden until somebody adds it to the list, and a test compares the list with one of its own. Finding notes, checks, the audit log or a name of staff in the view would need a change in two places.
- **When endpoints are hidden, the cables to them stay**, with an end that says "not part of this view". Leaving them out would show ports as free that are in use.
- **The ids in the view are those of the first record**, not of the current drawing. That way a selection, and later a QR code, still works after a design has been carried out.
- **Pausing keeps a complete copy of the released drawings**, and the fields are chosen when somebody reads it. So hiding IP addresses, or no longer sharing a design, works at once while the view is paused. Only changes to the drawings wait.
- **A message over the live connection only says which version there is.** The page then fetches the drawing through the same route as at the start, so there is one place that decides what a customer gets. After an interruption the page always starts with fetching, so there is no list of missed changes to keep.
- **The page reconnects by itself** instead of leaving that to the browser, which gives up after some errors. It waits 1, 3, 10 and then 30 seconds, sees 60 seconds of silence as a lost connection, and closes the connection while the page is hidden.
- **Access is checked again before every message**, and a session that ends closes its connections. An open live view counts as activity for the limit of 12 hours; the limit of 7 days stays.
- **A person can have 20 live connections**, so a forgotten script cannot take all of them.
- **An address that does not exist gives 404 to everybody**, also without signing in. The customer entrance does not reveal which addresses staff have.
- **The customer application is a page of its own** in the same build. Each entrance only serves its own page. It uses the parts of the staff application that show things; what is for staff only looks at one value in the store, and editing is impossible there whatever a component does.
- **"View as customer" uses the same page and the same answers of the server** as the customer, and first waits until the last change was saved.
- **Presenting works without a full screen too**, because browsers on an iPhone do not offer that. The top bar, elevation and filter go away and the text is larger.
- **The development server for customers has its own port, 5174**, next to 5173 for staff.

## 2026-12-31: part 10, exports, labels, photos and checks

- **Files are made on the server from the saved drawing**, so a customer gets a PDF from the same selected fields as the view on the screen. The file for a customer is built from that view, not from the drawing.
- **PDFKit makes the PDF files.** A browser on the server would make the container several times larger. IBM Plex Sans is put in the file from a package with ordinary TrueType files, because PDFKit cannot use the compressed web fonts for all characters.
- **Elevations in the PDF come from the same drawing instructions as the ones on the screen** (`packages/core/src/elevation.ts`).
- **A cell of a CSV file that could be a formula gets a `'` in front.** Besides `=`, `+`, `-` and `@` that also holds for a tab and a line break. Real numbers stay numbers. Dutch files have a semicolon and a decimal comma, English ones a comma and a point, which is what a spreadsheet in that language expects.
- **A step of the patch instruction is the status of the cable.** Ticking it off sets "planned" to "connected", so there is no second list that can differ, undo works and colleagues see it. A ticked step stays in its place until the list is asked for again.
- **A cable is listed once, at the panel or switch where somebody starts.** That is the patch panel, then the switch, from top to bottom.
- **Labels follow the notation of TIA-606 but do not claim to comply with it.** The code is room, rack, position and port, such as `1A.AD02-40:02`. The room code is a new field; without it the label starts with the rack and the screen says so.
- **The sizes of three common label sheets are included, and every size can be changed.** Avery publishes the size and number of labels, not the margins. Those were taken from comparable sheets or worked out by centring, so the screen advises to print a test sheet with outlines first.
- **The QR code holds an address with only the first id of the rack** (`/r/…`). It still works after a design was carried out, contains no name and asks to sign in. One label is for staff or for the customer, because they have different addresses.
- **Photos are decoded and encoded again as JPEG** at two sizes, at most 2,560 pixels. That removes EXIF, including the location, and anything hidden behind the image. The type comes from the contents, not from the name. Photos are files next to the database and are only served through a route that checks the customer.
- **A photo is of the rack and not of a drawing**, so it stays after a design was carried out. A customer only sees photos that were released one by one, and only when photos are switched on for that customer. While the view is paused only photos from before the pause are visible.
- **Whoever records a check is filled in by the server.** The date comes from the browser, like other changes. Removing and undoing gives back the check that was there.
- **The number of months between checks is one setting for all customers**, 12 by default.
- **A customer file is a ZIP with a version number**, JSON and photos. Accounts, the audit log and copies of drawings for the paused view are not in it. An import always makes a new customer with new ids; it never overwrites anything.
- **An import is checked completely before anything is stored.** Only expected names are read and never used as a path, sizes are counted while unpacking, photos are encoded again and the drawings go through the same checks as a change. One import runs at a time.
- **A hint under a field describes the field and is not part of its name**, so a screen reader does not read it as the name.

## 2026-12-31: part 11, container, backup, style and documentation

- **A backup is a folder with a copy of the database, the photos and a list of checksums.** `VACUUM INTO` gives a consistent copy while people work. Photos never change, so they are hard links and take no extra space.
- **A backup is only called a backup when it is complete**: it is written in another folder, checked and then renamed.
- **The application makes the backups itself** instead of cron in the container. It looks every ten minutes whether one is due, so a server that was off at night makes it when it starts.
- **An update first makes a backup and tries the migration on a copy.** When that fails the application does not start and the data is unchanged. A database from a newer version is refused.
- **A restore is a command on the server and not a button**, because it replaces the data of all customers. It refuses while the application runs, checks the backup first and keeps what was there. All sessions and invitations end, because the backup may contain ones that were withdrawn since.
- **Backups cannot be downloaded in the browser.** One stolen session of an administrator would otherwise be enough for all customers at once. The guide describes an encrypted copy with restic, which was tried including the way back to an empty server.
- **How long backups are kept is a setting in the application**, 30 days at first, because the text on deleting a customer has to give the right date.
- **Deleted data is overwritten in the database** (`secure_delete`), and the write-ahead log is emptied after a customer was deleted.
- **A logo is an image of pixels.** SVG can contain scripts. It is decoded and encoded again as PNG, at most 800 by 240 pixels. Everybody can fetch it, because the page to sign in shows it.
- **A colour has to be dark enough for white text**: a contrast of 4.5 for buttons and 7 for the top bar. Lighter colours are refused by the server too.
- **The container has the source code and no build of the server**, because Node runs TypeScript itself. It runs as user `node`, with a read-only file system, without capabilities, and only writes in `/data`.
- **In `docker-compose.yml` the application is in two networks.** The one it shares with the tunnel has no way out; the other is only there because the keys of Cloudflare Access have to be fetched. No port is published.
- **`invite` on the server makes a new link for an administrator who is locked out.** Whoever can run it can already read the database.
- **Packages with a known vulnerability are replaced with `overrides`** when the package that asks for them has no new version yet. That was needed for `glob` (through `@fastify/static`) and `esbuild` (through `drizzle-kit`, only for development).
- **Actions in CI are fixed by commit**, not by tag. Dependabot proposes new versions.

## 2026-12-31: part 12, final test, security check and cleaning up

- **A test reads the source code and fails when a table with customer data is used outside `src/db`**, when something makes an outgoing connection other than fetching the Access keys, or when a page puts in HTML from a string. The two exceptions, the accounts and the demo content, are named in the test.
- **The database part of a customer file moved to `src/db/customer-file.ts`** for that reason. `src/export/archive.ts` only reads and writes the ZIP.
- **In development `TRUST_PROXY` is ignored and the sign-in page for demo customers only answers on a loopback name.** Otherwise another website that points its name at 127.0.0.1 could open the development data in the browser of whoever is developing.
- **The running container was tried from outside, on a network without internet**: other host names, the other entrance, paths outside the web folder, no session, a made-up Access header, a foreign origin, a body that is too large and repeated attempts to sign in. All were refused. That was done once by hand; the automatic tests cover the same rules without a container.
- **What only a person can confirm is in `docs/ACCEPTANCE.md`**, with the steps. Points 1, 4 and 8 of chapter 19.2 are open until somebody did them.
- **The browser tests run in three parts in CI, with more time to wait there.** The first run on GitHub showed that its computers draw 3D several times slower. The limits that belong to a requirement, such as five seconds for the customer view, are the same everywhere.
- **The automatic test of the benchmark draws on a small canvas.** It only shows that the measurement works; a person measures the speed at 1080p.
- **The status says "waiting for connection" only after the browser stored the change.** A slow computer in CI showed that it said so a moment too early, and closing the page in that moment lost the change. When the browser cannot store anything, as in some private windows, the status says to keep the tab open and the browser asks before it closes.

## 2026-12-31: neutral names

- **The repository names no company that uses the application.** It is a tool for one company first and may become open source later, so the specification now speaks of an IT service provider. Name, logo and colours of a company belong in the settings, which are stored in the database and not in the repository.
