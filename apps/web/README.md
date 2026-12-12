# Tilannekeskuksen käyttöliittymä

React + Vite + TypeScript. Suomenkielinen, mobiiliin mukautuva laitelista ja 24 tunnin mittaushistoria. Lämpötila ja kosteus näytetään erillisissä SVG-kuvaajissa, tarkat arvot myös taulukkona. Ajat ovat selaimen paikallista aikaa, luvut suomalaisessa muodossa.

`npm run dev -w @upcloud/web` käynnistää kehityspalvelimen; `/api` välitetään paikalliselle API:lle porttiin 3000. `npm run build -w @upcloud/web` muodostaa staattisen tuotantobuildin. Compose käyttää nginx-välitystä samassa originissa. Build ei sisällä Macin IP:tä tai laiteavainta.

Pollausväli on 15 sekuntia, hakujen aikakatkaisu viisi sekuntia. API-katkossa vanha data säilyy näkyvissä ja merkitään vanhentuneeksi. Palvelimen määrittämä laitteen tila erotetaan API:n hakuhäiriöstä. Historian pisteiden rajaus ja puuttuva mittausaika selitetään näkyvästi.

Renderöintitestit: `npm test -w @upcloud/web`. Selainkokeet (tyhjä tila, näyttäminen, valinta, API-katko ja mobiilin leveys): `npm run test:browser -w @upcloud/web`. Asenna tarvittaessa projektin Playwright-selain `npx playwright install chromium` (ei järjestelmänlaajuisia asennuksia).

Koko ympäristö: [käyttöohje](../../docs/OPERATIONS.md).
