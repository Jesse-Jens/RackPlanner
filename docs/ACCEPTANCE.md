# Testen door een mens

Hoofdstuk 19.2 van `SPEC.md` heeft drie punten die geen enkele automatische test kan bevestigen. Hieronder
staat per punt wat je doet en wanneer het goed is. Alle gegevens zijn verzonnen.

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
