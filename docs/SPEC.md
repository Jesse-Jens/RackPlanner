# Superprompt: 3D-rackplanner

Je bouwt een webapplicatie waarin een IT-dienstverlener de netwerkkasten van klanten vastlegt en nieuwe netwerken ontwerpt, met een 3D-weergave waarin elke kabel van poort tot endpoint te volgen is. Dit document is de volledige specificatie. Bij tegenstrijdigheid met andere bronnen wint dit document.

Werknaam: `rackplanner`. De definitieve naam volgt en staat daarom op één plek in de configuratie (`APP_NAME`).

---

## 1. Zo werk je

1. Lees dit hele document voordat je code schrijft. Bewaar het als `docs/SPEC.md` en maak een korte `CLAUDE.md` met commando's, structuur en de regels uit hoofdstuk 2 en 15.
2. Bouw in de volgorde van hoofdstuk 20. **Stop na controlepunt 1** en vraag om akkoord. Werk daarna door tot het einde.
3. Neem kleine technische beslissingen zelf en noteer ze in `docs/DECISIONS.md` (datum, keuze, reden). Vraag alleen iets als een keuze de scope, beveiliging of licentie verandert.
4. Gebruik van elke dependency de huidige stabiele versie en lees de actuele documentatie. Ga niet af op versienummers of API's uit je geheugen.
5. Een onderdeel is pas klaar als de tests slagen, de build werkt en je het in de browser hebt bekeken. Meld eerlijk wat niet werkt of niet getest is.
6. Schrijf code, commits en technische documentatie in het Engels. De interface is Nederlands en Engels, met Nederlands als standaard.
7. Gebruik alleen verzonnen gegevens in voorbeelden, tests en screenshots. Nooit echte klantnamen, IP-adressen of sleutels.

---

## 2. Vaste besluiten

| Onderwerp         | Besluit                                                                          |
| ----------------- | -------------------------------------------------------------------------------- |
| Gebruik           | Eerst intern bij één IT-dienstverlener, later open source voor anderen           |
| Hoofdtaak         | Bestaande klantnetwerken vastleggen. Daarnaast nieuwe netwerken ontwerpen        |
| Indeling          | Eén klantdossier per klant, één gedeelde modellenbibliotheek                     |
| Rack              | 19 inch, 1U tot en met 52U, meerdere racks per klant                             |
| Zijden            | Voor- en achterkant, met controle op diepte                                      |
| 3D-modellen       | Zelf gegenereerd uit parameters. Geen CAD-bestanden, productfoto's of merklogo's |
| Poortconfiguratie | Alleen vastleggen. Geen commando's genereren, geen apparaten uitlezen            |
| Klantweergave     | Alleen-lezen, zelfde 3D, werkt automatisch bij                                   |
| Hosting           | Eén Docker-container met SQLite, online achter een Cloudflare Tunnel             |
| Licentie          | AGPL-3.0                                                                         |

**Niet bouwen:** monitoring, live status, SNMP, SSH naar apparaten, commandogeneratie, gelijktijdig samenwerken zoals in Google Docs, volledig offline werken, betalingen, 10-inch racks, import uit UniFi of andere systemen. Import komt later. Het datamodel houdt er rekening mee met de velden `mac`, `serial` en `external_id`.

---

## 3. Techniek

- **Taal:** TypeScript met `strict`, voor frontend en backend.
- **Structuur:** pnpm-monorepo.
- **Frontend:** React, Vite, Three.js via React Three Fiber.
- **Backend:** Node.js LTS met Fastify. De backend serveert ook de gebouwde frontend.
- **Database:** SQLite in WAL-modus met foreign keys aan, via Drizzle met migraties.
- **Validatie:** Zod-schema's in een gedeeld pakket, gebruikt door frontend en backend.
- **Tests:** Vitest voor logica en API, Playwright voor de browser.
- **Levering:** één multi-stage Dockerfile, voor amd64 en arm64.

```
apps/web          interface en 3D
apps/server       API, authenticatie, exports
packages/core     domeinlogica zonder framework: plaatsing, tracering, controles, kabelroutes
packages/schema   Zod-schema's en types
packages/library  basissjablonen, poortonderdelen, omgezette NetBox-data
tools/netbox      script dat NetBox-data omzet
docs/
```

`packages/core` bevat geen databasecode en geen React. Alle rekenregels staan daar één keer en zijn los te testen.

---

## 4. Datamodel

### 4.1 Hiërarchie

Klantdossier → tekening → locatie → ruimte → rackrij → rack → apparaat → poort. Kabels, endpoints en VLANs horen bij een tekening.

### 4.2 Objecten

| Object         | Belangrijkste velden                                                                                                                                                                                                                                                                                  |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `customer`     | naam, korte code, notities (intern), instellingen klantweergave                                                                                                                                                                                                                                       |
| `drawing`      | naam, soort (`existing` / `design`), `based_on_id`, gearchiveerd, revisie                                                                                                                                                                                                                             |
| `site`         | naam, adres                                                                                                                                                                                                                                                                                           |
| `room`         | naam, verdieping, notitie                                                                                                                                                                                                                                                                             |
| `rack_row`     | naam, volgorde                                                                                                                                                                                                                                                                                        |
| `rack`         | naam (uniek per locatie), positie in rij, hoogte in U, type (`wall` / `cabinet` / `open_frame`), breedte, buitendiepte, afstand tussen de stijlen, afstand stijl tot deur voor en achter, vrije kabelruimte (standaard 100 mm), nummering (`bottom_up` / `top_down`), laatst gecontroleerd op en door |
| `device_model` | zie hoofdstuk 5                                                                                                                                                                                                                                                                                       |
| `device`       | model, naam, montage (`front` / `rear` / `both` / `shelf` / `vertical_rear`), laagste U, legbord en x-positie, `mac`, `serial`, `external_id`, beheer-IP, notities, snapshot van het model                                                                                                            |
| `port`         | vast ID, apparaat, sleutel in het model, naam, soort, functie (`network` / `passthrough` / `power_in` / `power_out` / `console` / `other`), `paired_port_id`                                                                                                                                          |
| `port_config`  | aan/uit/onbekend, modus (`access` / `trunk` / `routed` / `onbekend`), native VLAN, toegestane VLANs of "alle", snelheid, PoE aan/uit, LAG-groep, 802.1X, omschrijving                                                                                                                                 |
| `transceiver`  | poort, soort (SR, LR, BX, RJ45-module), connector, snelheid                                                                                                                                                                                                                                           |
| `cable`        | label, soort, kleur, lengte in mm, lengtebron (`measured` / `calculated` / `unknown`), status (`planned` / `connected` / `tested` / `unknown`), notitie                                                                                                                                               |
| `cable_end`    | kabel, zijde A of B, `lane`, poort                                                                                                                                                                                                                                                                    |
| `endpoint`     | naam, soort, ruimte, MAC, IP, PoE-behoefte in watt, één of meer poorten                                                                                                                                                                                                                               |
| `vlan`         | nummer 1 t/m 4094, naam, subnet, kleur, doel (`management` / `users` / `guest` / `voice` / `iot` / `camera` / `other`)                                                                                                                                                                                |
| `photo`        | rack, zijde, datum, zichtbaar voor klant ja/nee                                                                                                                                                                                                                                                       |
| `audit_event`  | wie, wanneer, welk object, voor en na                                                                                                                                                                                                                                                                 |

### 4.3 Harde regels, afgedwongen in de database en de server

- Elk klantgebonden record heeft een `customer_id`. Verwijzingen tussen klanten zijn onmogelijk door samengestelde foreign keys.
- Een netwerkpoort heeft maximaal één kabel.
- Een kabel heeft één A- en één B-uiteinde. Alleen een breakoutkabel (bijvoorbeeld QSFP naar 4x SFP) mag meer B-uiteinden hebben, elk met een eigen `lane`.
- Een passieve poort bestaat uit twee poortrecords, voor en achter, gekoppeld via `paired_port_id`. Dat geldt voor patchpanelen en wandcontactdozen.
- De U-positie wordt altijd opgeslagen als de laagste U, geteld van onder. De nummering is alleen weergave.
- Maten zijn in millimeters: 1U is 44,45 mm, een 19-inch front is 482,6 mm breed.
- Poort-ID's veranderen nooit door hernoemen of verplaatsen.
- Een geplaatst apparaat bewaart een snapshot van zijn model. Wijzigt het bibliotheekmodel, dan toont de tool een voorstel tot bijwerken. Kabels op poorten die blijven bestaan, blijven gekoppeld. Verdwijnt een poort met een kabel, dan vraagt de tool eerst wat ermee moet gebeuren.

### 4.4 Onbekend is een geldige waarde

Bij het vastleggen ontbreekt vaak informatie. "Onbekend" is daarom iets anders dan "uit" of "leeg". Per rack en per klant is er een lijst **Nog uit te zoeken** met alles wat onbekend is. Controles melden bij onbekende gegevens "niet te controleren" en nooit "in orde".

---

## 5. Modellenbibliotheek en modelbouwer

### 5.1 Drie lagen

1. **Sjabloon:** een vorm zonder merk, bijvoorbeeld "24x RJ45 met 4x SFP rechts".
2. **Model:** sjabloon plus merk, type, poortspecificaties, stroomverbruik en diepte.
3. **Apparaat:** het exemplaar in een rack, met eigen naam, configuratie en kabels.

### 5.2 Modeldefinitie

De bouwer werkt met **poortblokken**, niet met totalen per apparaat. Voorbeeld:

```json
{
  "schema": 1,
  "vendor": "Voorbeeldmerk",
  "model": "SW-24P-4X",
  "category": "switch",
  "uHeight": 1,
  "widthMm": 442,
  "depthMm": 325,
  "depthSource": "datasheet",
  "backClearanceMm": 50,
  "color": "#c9ccd1",
  "ears": true,
  "elements": [{ "kind": "display", "face": "front", "xMm": 12, "yMm": 10, "wMm": 26, "hMm": 26 }],
  "blocks": [
    {
      "id": "copper",
      "face": "front",
      "portType": "rj45",
      "count": 24,
      "rows": 2,
      "clusterSize": 12,
      "clusterGapMm": 4,
      "numbering": "odd-top",
      "startNumber": 1,
      "namePattern": "Port {n}",
      "speedMbps": 1000,
      "poeWatts": 30,
      "alignX": "center",
      "alignY": "middle",
      "offsetXMm": 0,
      "offsetYMm": 0
    },
    {
      "id": "uplink",
      "face": "front",
      "portType": "sfp+",
      "count": 4,
      "rows": 1,
      "numbering": "sequential",
      "startNumber": 25,
      "namePattern": "SFP+ {n}",
      "speedMbps": 10000,
      "alignX": "right",
      "alignY": "middle",
      "offsetXMm": 0,
      "offsetYMm": 0
    }
  ],
  "moduleBays": [],
  "power": { "inlets": ["c14"], "maxWatts": 450, "poeBudgetWatts": 400 },
  "layoutStatus": "verified"
}
```

### 5.3 Opties in de bouwer

- **Behuizing:** hoogte in U, breedte, diepte, kleur, rackoren, display, ventilatie, schijfsleuven.
- **Blok:** voor- of achterkant, poortsoort, aantal, rijen, groepering, snelheid, PoE.
- **Positie:** links, midden of rechts, en boven, midden of onder, plus fijnafstelling in mm. Slepen op het voorbeeld werkt ook.
- **Nummering:** doorlopend, oneven boven of even boven, met startnummer en naampatroon.
- **Overig:** console, USB, managementpoort, stroominlaten, stroomuitgangen, modulesleuven.
- Direct 3D-voorbeeld, ongedaan maken, dupliceren, en import en export als JSON.
- Waarschuw als blokken overlappen of buiten het front vallen. Zo'n model is wel als concept op te slaan, maar niet te plaatsen.
- **Diepte is verplicht**, met "onbekend" als bewuste keuze.

### 5.4 Poortonderdelen

Maak eigen, eenvoudige 3D-vormen op ware grootte voor: RJ45, SFP/SFP+/SFP28, QSFP/QSFP28, LC-duplex, SC, ST, console (RJ45 en USB), USB-A, USB-C, C14, C20, C13, C19, Schuko, display, schijfsleuf, ventilator, keystone, kooimoer. Maak daarnaast stekkers voor RJ45 met tule, LC-duplex, SC, DAC en stroom.

### 5.5 Basissjablonen

| Hoogte      | Sjablonen                                                                                                                                                                                       |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1U actief   | Switch met 8, 16, 24 en 48x RJ45, elk zonder SFP en met 2 of 4x SFP; aggregatieswitch met 8, 16, 24 en 48x SFP+; gateway of firewall met 4, 8, 10 en 16 poorten; router; server                 |
| 1U passief  | Patchpaneel koper met 12, 16, 24 en 48; glaspaneel LC met 12, 24 en 48; glaspaneel SC met 12 en 24; kabelgeleider; doorvoerpaneel met borstel; blindplaat; legbord; PDU met 8x Schuko en 8x C13 |
| 2U          | UPS, server, NVR/NAS, grote firewall, patchpaneel met 48 poorten, blindplaat, lade                                                                                                              |
| 3U en 4U    | Server, NAS, UPS, lade                                                                                                                                                                          |
| 5U en hoger | Modulair chassis met insteekkaarten                                                                                                                                                             |
| 0U          | Verticale PDU voor de achterkant                                                                                                                                                                |
| Los         | Desktopapparaat voor op een legbord of in een rackmountkit, met 5, 8 en 10 poorten                                                                                                              |

### 5.6 NetBox-data

Bron: `https://github.com/netbox-community/devicetype-library` (CC0-1.0).

- `tools/netbox` leest een vastgelegde commit en zet `device-types` en `module-types` om naar het eigen formaat. De app haalt tijdens gebruik niets op.
- Neem in elk geval mee: Ubiquiti, HPE (inclusief Aruba), Cisco (inclusief Meraki), Fortinet, MikroTik, TP-Link, Netgear, Zyxel, Sophos, WatchGuard, Palo Alto Networks, Juniper, Dell, APC, Panduit, Synology en Generic. De lijst is instelbaar.
- NetBox kent wel poorten, soorten, PoE en U-hoogte, maar **geen poortposities** en **geen diepte in mm**. Het heeft alleen `is_full_depth`.
- Wijs per model automatisch een passend sjabloon toe en zet `layoutStatus` op `approximate`. De interface toont dan "indeling bij benadering". Een gebruiker controleert het en zet het op `verified`.
- Neem de map `elevation-images` niet op in de repository, build of container. De rechten op die foto's zijn onzeker.
- Cisco C9200 en C9300 hebben hun uplinks in losse modules. Modulesleuven moeten dus echt werken.

Controleer voor de eerste versie deze indelingen met de datasheet van de fabrikant en leg de bron vast: UDM-Pro, UDM-SE, USW-24-PoE, USW-Pro-24-PoE, USW-Pro-48-PoE, USW-Pro-Max-24-PoE, USW-Aggregation, Aruba 6100 24G en 48G PoE, Cisco C1300-24P-4G, FortiGate 60F en 100F, MikroTik CRS326-24G-2S+RM en CRS328-24P-4S+RM, TP-Link SG3428MP. Let op: de USW-Pro-Max-24-PoE heeft 24 poorten op één rij en TP-Link zet even nummers boven. Kun je een datasheet niet bereiken, laat de status dan op `approximate` en meld dat. Verzin geen maten.

Het project Rackward (`https://github.com/Bestbow35/rackward`, AGPL-3.0) heeft poortindelingen die bruikbaar kunnen zijn. Neem je iets over, controleer dan eerst de licentie, vermeld de bron in `THIRD_PARTY.md` en markeer het bestand.

---

## 6. Racks, zijden en diepte

### 6.1 Racks

- Hoogte vrij van 1U tot en met 52U, met snelkeuzes 6, 9, 12, 18, 22, 27, 42, 47 en 49U.
- Racks in dezelfde rij staan in 3D naast elkaar. Racks in een andere ruimte hebben een eigen 3D-weergave.
- Een overzichtskaart toont alle locaties, ruimtes en racks van de klant en de verbindingen ertussen.
- De racknaam is altijd zichtbaar, ook in 3D en op exports.

### 6.2 Voor- en achterkant

- Eén knop draait de kast 180 graden, in 3D en in 2D. De 2D-achterkant is een echt achteraanzicht, dus gespiegeld ten opzichte van voren.
- Een apparaat hangt aan de voorste stijlen, de achterste stijlen, beide, op een legbord of verticaal achterin.
- Een apparaat aan de achterste stijlen heeft zijn front naar achteren.

### 6.3 Dieptecontrole

Voor elke U waar voor en achter een apparaat hangt:

```
diepte_voor + diepte_achter + vrije_ruimte <= afstand_tussen_stijlen
vrije_ruimte = max(rack.vrije_kabelruimte, voor.backClearanceMm + achter.backClearanceMm)
```

- Een apparaat aan beide stijlen (`both`) blokkeert de hele diepte.
- Een los apparaat mag dieper zijn dan de stijlafstand, zolang het binnen de deur past. De tool meldt dat als waarschuwing.
- Is een diepte onbekend, dan is het resultaat "niet te controleren". Plaatsen mag, met waarschuwing.
- Klik op een lege U: toon de vrije diepte en filter de modellen op wat past.
- Een zijaanzicht toont de diepte van alle apparaten en markeert conflicten.

Testwaarden bij 740 mm tussen de stijlen en 100 mm vrije ruimte: 325 + 300 mm past (725), 325 + 480 mm past niet (905).

---

## 7. Kabels en tracering

### 7.1 Volledig pad

Een klik op een poort, kabel of endpoint toont het hele pad, bijvoorbeeld:

switchpoort → patchkabel → paneel voorkant → paneel achterkant → vaste kabel → wandcontactdoos → aansluitsnoer → endpoint

De tracering werkt vanaf elk punt in beide richtingen, over meerdere racks en ruimtes, en is beschermd tegen lussen. Bij elke stap staan poort, kabellabel, soort, lengte en configuratie.

### 7.2 Kabels in 3D

- De kabel is een vloeiende buis langs vaste routepunten: poort, kabelgeleider als die er is, zijgoot, poort. Geen fysicasimulatie.
- Van voor naar achter loopt de kabel langs de zijkant of door een doorvoerpaneel.
- Tussen racks in dezelfde rij loopt de kabel zichtbaar door.
- Staat het andere rack elders, dan verlaat de kabel de kast met een label, zoals "naar Magazijn achter, PP1 poort 03". Een klik springt naar de andere kant.
- Kabels op gelijke routes krijgen een kleine, vaste verschuiving, zodat ze niet door elkaar heen lopen en na herladen hetzelfde liggen.
- De berekende lengte is de routelengte plus instelbare speling, naar boven afgerond op 0,25 / 0,5 / 1 / 1,5 / 2 / 3 / 5 / 10 m. Vaste bekabeling naar endpoints heeft een handmatige lengte of "onbekend".

### 7.3 Aansluitcontrole

- Soort kabel, connector en poort moeten passen. LC-glas in een SFP-poort vraagt om een transceiver.
- Transceivers aan beide kanten moeten bij elkaar en bij het glastype passen.
- Een onmogelijke verbinding wordt geweigerd. Een ongebruikelijke geeft een waarschuwing.

---

## 8. 3D-weergave

- Bouw alle geometrie uit modeldefinities. Gebruik instancing voor poorten en herhaalde onderdelen, en vereenvoudigde weergave op afstand.
- Teken alleen opnieuw als er iets verandert (`frameloop="demand"`).
- **Selecteren:** de gekozen kabel met zijn hele pad licht op, de rest wordt gedimd. Beide uiteinden zijn uitvergroot te bekijken.
- **Filters:** VLAN, kabelsoort, PoE, status, apparaat, en "alleen problemen".
- **Labels:** poortnaam, hostnaam of endpoint, leesbaar bij inzoomen en verborgen op afstand.
- **Camera:** voor, achter, zijkant, vrij draaien en "zoom naar selectie".
- Kleur is nooit de enige aanduiding. VLAN en status zijn ook als tekst of patroon zichtbaar.
- Alles wat in 3D kan, is ook via 2D of een tabel te bereiken. Zonder WebGL werkt de rest van de app gewoon.
- Geef opgeruimde geometrie en texturen vrij, zodat het geheugen niet oploopt bij het wisselen van rack.

---

## 9. Snel invoeren

Invoersnelheid is een harde eis. Een kast met een gateway, een switch, een patchpaneel en 24 kabels met endpoints leg je vast **binnen 10 minuten**.

- Bewerken gebeurt in het 2D-aanzicht, met 3D ernaast. Beide delen dezelfde selectie.
- Slepen vanuit de bibliotheek, met favorieten en laatst gebruikt.
- **Bulk patchen:** "paneel 1 t/m 24 naar switch 1 t/m 24", met voorbeeld vooraf en keuze voor kleur, soort en label.
- **Endpointtabel:** plakken vanuit Excel, met een regel per patchpunt.
- Meerdere poorten tegelijk configureren. Configuratie kopiëren en plakken.
- Apparaten en hele racks dupliceren.
- Ongedaan maken en opnieuw uitvoeren, minimaal 50 stappen.
- Sneltoetsen met een overzicht onder `?`, en een zoekbalk over de hele klant op naam, MAC, IP, poort, label en VLAN.
- Goed te bedienen op een tablet. Aanraakdoelen zijn minimaal 44 px.

**Verbinding weg:** wijzigingen gaan als opdrachten met een uniek ID in een wachtrij in IndexedDB en worden daarna verstuurd. De server verwerkt elk ID maar één keer. De status "opgeslagen", "wacht op verbinding" of "conflict" is altijd zichtbaar. Verwijder lokale klantdata bij uitloggen.

**Gelijktijdig wijzigen:** elk rack heeft een revisienummer. Is het intussen veranderd, dan krijgt de gebruiker te zien wat er verschilt en kiest hij zelf. Niets wordt stil overschreven.

---

## 10. Bestaand en ontwerp

- Een tekening is `existing` of `design`.
- Van een bestaande tekening maak je een ontwerpkopie. Elk object onthoudt zijn herkomst.
- Een verschillenscherm toont wat is toegevoegd, verwijderd, verplaatst en gewijzigd, in een lijst en gekleurd in 3D.
- Bij "ontwerp uitgevoerd" wordt het ontwerp de bestaande tekening en gaat de oude naar het archief. Is de bestaande tekening intussen gewijzigd, dan toont de tool dat eerst. Voeg niet automatisch samen.

---

## 11. Controles en analyses

### 11.1 Technisch

- Dubbele U-positie, dieptegebrek, dubbele racknaam, dubbel IP-adres of dubbele MAC binnen een tekening.
- PoE: het totaal per switch tegenover het budget, en per poort de behoefte tegenover het maximum.
- Trunks: verschil in toegestane VLANs of native VLAN tussen beide kanten.
- Patchpaneelpoort zonder achterkant, of vaste kabel zonder endpoint.

### 11.2 Beveiliging

- Ongebruikte poort die aanstaat.
- VLAN 1 in gebruik voor gebruikers of beheer.
- Trunk die alle VLANs toelaat.
- Beheer-VLAN op een accesspoort naar een werkplek of wandcontactdoos.
- Gebruikerspoort zonder 802.1X, als aandachtspunt.
- Gast- of IoT-endpoint in een gebruikers- of beheer-VLAN.

Elke melding heeft een ernst, uitleg, vindplaats en de status `open`, `geaccepteerd met reden` of `opgelost`. Er is een PDF-rapport om met de klant te bespreken. Vermeld daarin dat het op ingevoerde gegevens is gebaseerd en niet op een scan.

### 11.3 Stroom

- Stroom is echte bekabeling: apparaat → PDU → UPS → stopcontact of groep.
- Tel het maximale en, als bekend, het gemeten vermogen op per PDU en UPS. Waarschuw instelbaar vanaf 80%.
- Waarschuw als beide voedingen van een apparaat op dezelfde PDU of UPS uitkomen.

### 11.4 Uitvalanalyse

Kies een apparaat, kabel, PDU of UPS en zie welke apparaten en endpoints hun verbinding met de gateway of hun stroom verliezen. Houd rekening met LAG's, dubbele uplinks en dubbele voedingen. Toon ook alle enkelvoudige zwakke punten van het netwerk. Vermeld dat het de fysieke verbindingen betreft en dat failover op protocolniveau niet wordt gesimuleerd.

---

## 12. Klantweergave

De klant ziet dezelfde 3D-weergave, maar kan niets wijzigen.

### 12.1 Wat de klant kan

- Rack draaien, zoomen, voor- en achterkant bekijken.
- Klikken op een poort, kabel, apparaat of endpoint en het hele pad volgen.
- Zoeken, filteren en tussen racks wisselen.
- PDF downloaden, als dat voor deze klant aanstaat.
- Goed te gebruiken op laptop, tablet en telefoon, met een rustige interface zonder bewerkknoppen.

### 12.2 Automatisch bijwerken

- Wijzigingen zijn zonder herladen zichtbaar, binnen 5 seconden, via server-sent events. Stuur elke 25 seconden een heartbeat en haal na een verbroken verbinding de gemiste wijzigingen op.
- Camera en selectie blijven staan bij een update.
- De klant ziet "Bijgewerkt op" met datum en tijd.
- **Pauzeren:** een medewerker kan de klantweergave per klant pauzeren tijdens een grote wijziging. De klant ziet dan de laatst vrijgegeven versie, tot iemand op "Vrijgeven" klikt.

### 12.3 Wat de klant te zien krijgt

- Alleen het eigen dossier en alleen de bestaande tekening. Een ontwerp is pas zichtbaar na uitdrukkelijk delen.
- Interne notities, de lijst "Nog uit te zoeken", beveiligingsmeldingen, auditlog en namen van medewerkers zijn nooit zichtbaar.
- Per klant instelbaar, standaard uit: IP-adressen, MAC-adressen, serienummers, foto's. Per klant instelbaar, standaard aan: VLANs, poortconfiguratie, endpoints.
- **De server stelt de klantgegevens samen op basis van een lijst met toegestane velden.** Verborgen velden worden niet meegestuurd. Ze alleen in de interface verbergen is niet genoeg. Een nieuw veld is standaard onzichtbaar.

### 12.4 Demo en toegang

- Een knop **Bekijk als klant** toont in de beheeromgeving precies wat de klant ziet, via dezelfde server-endpoints.
- Een presentatiemodus op volledig scherm, geschikt voor een beamer.
- De klant logt in met een persoonlijk account. Er zijn geen openbare links.
- Accounts zijn per direct in te trekken. Ook openstaande live verbindingen worden dan verbroken.

---

## 13. Vastleggen op locatie en export

- Per rack: "gecontroleerd" met datum, naam en foto. Een klantoverzicht toont welke racks langer dan een instelbare periode niet zijn gecontroleerd, standaard 12 maanden.
- **Patchinstructie:** één genummerde stap per kabel, gesorteerd per paneel, met van, naar, soort, kleur, lengte, endpoint en configuratie. In de app vink je stappen af en licht de kabel op in 3D.
- **Materiaallijst** bij een ontwerp: apparaten, modules, transceivers, patchkabels per soort, lengte en kleur, en panelen.
- **PDF:** voor- en achteraanzicht, patchlijst, VLAN-overzicht en materiaallijst.
- **CSV** van apparaten, kabels, poorten, endpoints en materiaal. Voorkom formule-injectie door cellen die beginnen met `=`, `+`, `-` of `@` veilig te maken.
- **Labels:** eigen patroon, en een formaat volgens TIA-606 zoals `1A.AD02-40:02`. Labelvellen als PDF.
- **QR-code** per rack, die naar het rack in de app leidt. Inloggen blijft verplicht en de QR-code bevat geen klantnaam.
- **Dossier-export en -import** als één ZIP met versienummer, voor back-up en overdracht.

---

## 14. Rollen

| Rol            | Rechten                                                          |
| -------------- | ---------------------------------------------------------------- |
| Beheerder      | Alles, inclusief gebruikers, klanten verwijderen en instellingen |
| Technicus      | Klanten, tekeningen en bibliotheek bewerken                      |
| Lezer (intern) | Alles bekijken, niets wijzigen                                   |
| Klant          | Alleen de klantweergave van gekoppelde dossiers                  |

---

## 15. Beveiliging

De app bevat complete netwerktekeningen van klanten. Dat is waardevolle informatie voor een aanvaller. Deze eisen zijn niet onderhandelbaar.

### 15.1 Inloggen

`AUTH_MODE` heeft twee waarden:

- **`cloudflare-access`** (online): Cloudflare Access met Entra ID en MFA. De server controleert bij elk verzoek handtekening, issuer, audience en geldigheid van het Access-token. Vertrouw nooit alleen op een header met een e-mailadres. Onbekende gebruikers krijgen geen toegang.
- **`local`** (hobbyisten): eigen accounts met passkey, of wachtwoord plus TOTP. Gebruik een onderhouden bibliotheek en schrijf geen eigen cryptografie. De eerste beheerder wordt aangemaakt met een eenmalige code uit de containerlog.

### 15.2 Twee ingangen

- Beheer en klantweergave krijgen elk een eigen hostnaam en Access-applicatie, bijvoorbeeld `rack.` en `klant.`. Zo kan beheer extra eisen krijgen, zoals een IP-lijst of WARP, zonder klanten buiten te sluiten.
- Op de klanthostnaam bestaan alleen de alleen-lezen klant-endpoints. Beheer-endpoints geven daar 404, ook voor een beheerder.
- De rechten in de app gelden altijd, los van wat Cloudflare doet.

### 15.3 Scheiding en gegevens

- Alle toegang tot klantdata loopt via één laag die `customer_id` verplicht. Vreemde ID's geven 404.
- Geen velden voor wachtwoorden, wifi-sleutels, SNMP-community's of API-sleutels. Lijkt een notitie zo'n geheim te bevatten, dan waarschuwt de app.
- Auditlog van wijzigingen, exports, inlogpogingen en wijzigingen in rechten. Zonder geheimen en niet aan te passen via de app.
- Een klant is volledig te verwijderen, inclusief foto's. Vermeld in de interface wanneer hij ook uit de back-ups verdwijnt.

### 15.4 Techniek

- Strikte Content Security Policy zonder externe bronnen. Lettertypen en scripts komen uit de eigen container.
- Veilige cookies, CSRF-bescherming op wijzigingen, limieten op verzoeken en grootte van uploads.
- Foto's: controleer het echte bestandstype, codeer opnieuw, verwijder EXIF en geef ze alleen via een gecontroleerd endpoint.
- ZIP-import: bescherm tegen padmanipulatie en zip-bommen, en valideer alles voordat er iets wordt opgeslagen.
- Container draait zonder root, met alleen-lezen bestandssysteem behalve `/data`.
- Geen telemetrie en geen uitgaande verbindingen, behalve het ophalen van de Access-sleutels.
- CI met controle op dependencies en geheimen.

---

## 16. Hosting

- `docker-compose.yml` voor online gebruik: app en `cloudflared` op een intern netwerk, zonder gepubliceerde poorten.
- `docker-compose.local.yml` voor hobbyisten: app op `127.0.0.1`, met uitleg over een reverse proxy met HTTPS.
- Data in één volume `/data`: database, foto's en back-ups.
- Dagelijkse, consistente SQLite-back-up samen met de foto's, met instelbare bewaartijd. Lever een herstelcommando en test het herstel automatisch.
- Beschrijf hoe een versleutelde kopie buiten de server komt.
- `/healthz` voor gezondheid, zonder gevoelige informatie.
- Migraties draaien bij het starten, na een automatische back-up. Mislukt een migratie, dan start de app niet.
- `docs/DEPLOY-CLOUDFLARE.md`: stappen voor tunnel, twee Access-applicaties, Entra ID, MFA en IP-lijst. Leg uit dat een IP-lijst bij `Require` hoort en niet als `Bypass`, omdat bypass de login overslaat.

---

## 17. Open source

- AGPL-3.0 in `LICENSE`, en een link naar de broncode in de interface.
- `THIRD_PARTY.md` met NetBox en alle overgenomen onderdelen.
- Huisstijl via instellingen: naam, logo en kleuren. Geen naam, logo of gegevens van een bedrijf dat de app gebruikt in de code of repository.
- `README.md` met uitleg, screenshots van de demo en installatie in minder dan 5 minuten.
- `CONTRIBUTING.md` met uitleg over het toevoegen van een model: bron verplicht, geen productfoto's.
- De repository blijft privé tot de eigenaar akkoord geeft. Publiceer niets zelf.

---

## 18. Prestaties

- Meetpunt: drie racks van 49U naast elkaar, 120 apparaten en 1.500 kabels.
- Doel op een gewone kantoorlaptop met geïntegreerde grafische kaart, 1080p: minimaal 45 beelden per seconde bij draaien, selecteren binnen 100 ms.
- Eerste weergave van een gemiddeld rack binnen 3 seconden.
- Maak een pagina `/dev/benchmark` die deze situatie genereert en meet, alleen in ontwikkelmodus. Een headless browser zegt niets over een echte grafische kaart, dus vraag de gebruiker om de meting op eigen hardware.

---

## 19. Acceptatie en tests

### 19.1 Verplichte automatische tests

- Plaatsing en diepte, inclusief de testwaarden uit 6.3, onbekende diepte en een apparaat aan beide stijlen.
- Tracering door patchpaneel, wandcontactdoos, meerdere racks, breakout en een lus.
- Elke controle uit hoofdstuk 11, met een geval dat wel en een dat niet afgaat.
- Uitvalanalyse met LAG en dubbele voeding.
- Isolatie: probeer voor **elk** endpoint data van een andere klant te lezen en te wijzigen. De test faalt als een nieuw endpoint niet is opgenomen.
- Klantweergave: vergelijk het volledige antwoord met de toegestane velden. Controleer dat verborgen gegevens ook niet in SSE-berichten, PDF of foutmeldingen staan.
- Access-token: ongeldige handtekening, verkeerde audience, verlopen en ontbrekend.
- Dubbel verstuurde opdracht en gelijktijdige wijziging.
- Export gevolgd door import levert hetzelfde dossier op.
- Back-up en herstel.

### 19.2 De app is klaar als

1. De referentiekast uit hoofdstuk 9 binnen 10 minuten is ingevoerd door een persoon.
2. Een klik op een willekeurig endpoint het juiste pad tot de gateway toont.
3. Een switch voorin en een UPS achterin correct wordt geaccepteerd of geweigerd.
4. Iemand die de kast niet kent, hem kan patchen met alleen de patchinstructie.
5. Een wijziging binnen 5 seconden in de klantweergave staat, zonder herladen.
6. Een klant aantoonbaar niets kan wijzigen en geen andere klant kan zien.
7. Een nieuwe installatie met `docker compose up` werkt volgens de documentatie.
8. De benchmark het doel haalt op de laptop van de gebruiker.

Punten 1, 4 en 8 vragen om een mens. Lever daarvoor een korte testinstructie en claim ze niet zelf als behaald.

---

## 20. Bouwvolgorde

### Controlepunt 1: één echt rack

Repository, datamodel, `packages/core`, poortonderdelen en een handvol sjablonen. Daarna één 42U-rack met een gateway, twee switches, twee patchpanelen, 48 kabels en een UPS achterin. Voor- en achterkant, dieptecontrole, volledige tracering, selectie en de benchmark. Draait lokaal, met een vaste testgebruiker die alleen in ontwikkelmodus bestaat.

**Stop hier.** Geef de startinstructie, screenshots van voor- en achterkant, de testresultaten en je twijfels. Wacht op akkoord.

### Daarna, zonder tussenstop

2. Inloggen in beide modi, rollen, klantscheiding, auditlog.
3. Klantdossiers, locaties, meerdere racks, overzichtskaart, kabels tussen racks.
4. Modelbouwer, alle sjablonen, NetBox-omzetting, modulesleuven.
5. Snel invoeren: bulk patchen, plakken uit Excel, sneltoetsen, wachtrij bij verbindingsverlies.
6. Poortconfiguratie, VLANs, technische en beveiligingscontroles.
7. Stroom en uitvalanalyse.
8. Bestaand en ontwerp, verschillen, materiaallijst.
9. Klantweergave met live updates, pauzeren, "Bekijk als klant" en presentatiemodus.
10. Export, labels, QR, foto's en controledatum.
11. Docker, tunnel, back-up en herstel, documentatie.
12. Volledige test, beveiligingscontrole en opruimen.

Commit per afgerond onderdeel. Geef aan het einde van elk onderdeel een korte update: wat werkt, wat getest is en wat openstaat.

---

## 21. Demo-inhoud

Maak met één commando een demo-omgeving met verzonnen gegevens:

- **Voorbeeldbakkerij:** één wandkast van 12U, gateway, 24-poorts switch, patchpaneel, 3 access points, 4 camera's en 8 werkplekken.
- **Voorbeeldlogistiek:** twee racks van 42U naast elkaar in de serverruimte en één van 12U in het magazijn, verbonden met glas. Inclusief een switch en UPS aan de achterkant, dubbele uplinks, een paar bewuste fouten voor de controles en een gedeeld ontwerp voor uitbreiding.
- Voor elke klant een klantaccount, alleen in de demo.

Gebruik alleen IP-adressen uit de documentatiereeksen `192.0.2.0/24`, `198.51.100.0/24` en `203.0.113.0/24`.

---

## 22. Begin nu

1. Bevestig in maximaal tien regels wat je gaat bouwen, en noem tegenstrijdigheden of risico's die je in dit document ziet.
2. Controleer de lokale omgeving: Node, pnpm, Docker en Git.
3. Maak de takenlijst voor controlepunt 1 en begin met bouwen.
