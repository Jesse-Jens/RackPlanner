# Acceptatie

Hoofdstuk 19.2 van `SPEC.md` noemt acht punten waarop de app klaar is. Vijf ervan controleren automatische tests
bij elke wijziging. **Punten 1, 4 en 8 vragen om een mens en zijn nog niet gedaan.**

| Punt | Wat                                                    | Stand                | Waaruit dat blijkt                                                                  |
| ---- | ------------------------------------------------------ | -------------------- | ----------------------------------------------------------------------------------- |
| 1    | Referentiekast binnen 10 minuten ingevoerd             | **door een mens**    | Alleen dat de stappen werken: `entry.spec.ts`                                       |
| 2    | Klik op een endpoint toont het pad tot de gateway      | test slaagt          | `demo.test.ts` voor elk endpoint van de demo, `rack.spec.ts` in de browser          |
| 3    | Switch voorin en UPS achterin goed beoordeeld          | test slaagt          | `placement.test.ts`, en op de server in `commands.test.ts`                          |
| 4    | Patchen met alleen de patchinstructie                  | **door een mens**    | Alleen dat de stappen werken: `export.spec.ts`                                      |
| 5    | Wijziging binnen 5 seconden bij de klant               | test slaagt          | `view.spec.ts`, met twee browsers op één computer                                   |
| 6    | Klant kan niets wijzigen en geen ander zien            | test slaagt          | `api.test.ts` en `view.test.ts` proberen elk endpoint                               |
| 7    | Nieuwe installatie met `docker compose up`             | test slaagt op Linux | `container.ts` in CI, op een schone computer. Windows en macOS zijn niet geprobeerd |
| 8    | Benchmark haalt het doel op de laptop van de gebruiker | **door een mens**    | Alleen dat de meting werkt: `benchmark.spec.ts`                                     |

Hieronder staat per punt voor een mens wat je doet en wanneer het goed is. Alle gegevens zijn verzonnen.

## Punt 1: de referentiekast binnen 10 minuten

Een gateway, een switch, een patchpaneel en 24 kabels met endpoints. Laat dit doen door iemand die de app
één keer eerder heeft gezien. Zet een timer.

1. Maak een klant aan en voeg een rack van 12U toe: 600 mm breed, 800 mm diep, 700 mm tussen de stijlen.
2. Open het rack. Sleep **Gateway 8x RJ45, 2x SFP+** naar U12, **Switch 24x RJ45, 4x SFP+** naar U10 en
   **Patch panel 24x RJ45** naar U8. Ze heten daarna GW1, SW1 en PP1.
3. Klik op poort 1 van GW1, druk op `C`, klik op poort 24 van SW1 en kies **Sluit aan**.
4. Open `docs/examples/endpoints.csv` in Excel of LibreOffice. Kopieer alles, met de kolomkoppen.
5. Ga naar **Invoeren**, klik in de eerste cel van de tabel en plak. Kies **Sla 24 regels op**.
6. Druk op `/`, typ `PC-17` en druk op Enter. Het pad loopt van PC-17 via WCD-17, PP1 en SW1 naar GW1.

Goed als stap 1 tot en met 6 samen minder dan 10 minuten duren, zonder hulp. Test het ook een keer zonder
het voorbeeldbestand, door de 24 regels zelf te typen. Schrijf op waar iemand vastliep.

## Punt 4: patchen met alleen de patchinstructie

Laat dit doen door iemand die de kast niet kent. Je hebt een echte kast of proefopstelling nodig met een switch, een
patchpaneel en minstens 12 patchkabels in de kleuren en lengtes van de tekening.

1. Leg de opstelling vast in RackPlanner, met een label per kabel. Laat minstens één kabel naar een andere kast of
   een ander paneel lopen, en gebruik niet alleen poort 1 op 1.
2. Zet de status van alle patchkabels op **Gepland** en haal ze uit de kast.
3. Geef de ander een telefoon of tablet met **Export > Patchinstructie**, of de pdf ervan op papier. Zeg er verder
   niets bij en beantwoord geen vragen over de kast.
4. De ander sluit de kabels aan en vinkt elke stap af.
5. Loop daarna elke kabel na met **Verbindingen**.

Goed als elke kabel op de juiste poorten zit en de ander niets heeft hoeven vragen. Doe het één keer op het scherm en
één keer met de pdf. Schrijf op bij welke stap iemand twijfelde.

## Punt 8: de snelheid op een kantoorlaptop

Een browser zonder grafische kaart zegt niets over de snelheid, dus dit kan alleen op echte hardware. Gebruik een
laptop met geïntegreerde grafische kaart, aan de stroom, met een scherm van 1920 bij 1080.

1. Start de ontwikkelversie: `pnpm install` en `pnpm dev`. Het adres hieronder bestaat alleen daar.
2. Sluit andere zware programma's en zet de browser op volledig scherm.
3. Open <http://127.0.0.1:5173/dev/benchmark> en start de meting. Laat het venster zichtbaar en raak de muis niet aan.
4. De pagina bouwt drie racks van 49U met 120 apparaten en 1.500 kabels en geeft per doel aan of het is gehaald.

Goed als het draaien minimaal 45 beelden per seconde haalt, selecteren binnen 100 ms gebeurt en een gemiddeld rack binnen
3 seconden in beeld staat. Doe de meting drie keer. Noteer het type laptop en grafische kaart en de browser, want
een ander apparaat geeft een andere uitkomst.

## Ook met de hand

Deze dingen kan een test hier niet nagaan:

- **Labels:** druk eerst een proefvel af op gewoon papier met "Randen afdrukken" aan, en houd het achter een echt labelvel. De
  marges van de vellen zijn niet door de fabrikant gepubliceerd.
- **Cloudflare:** volg `DEPLOY-CLOUDFLARE.md` één keer helemaal. De controle van de tokens is alleen getest met zelfgemaakte
  sleutels, niet met een echt Cloudflare-account.
- **Maten van apparaten:** de meeste komen uit NetBox of uit openbare opgaven en staan als "bij benadering". Meet na
  voordat je iets bestelt op grond van de dieptecontrole.
