# Mittaussimulaattori

Kevyt TypeScript-ohjelma lähettää saman [mittausrajapinnan](../../docs/API.md) kautta kuin ESP32. Käytössä ovat juuren npm-workspacet ja yhteinen lockfile, Node 24.x. Rakenna projektin juuresta `npm run build`.

Paikalliset asetukset luodaan yhdessä API:n kanssa komennolla `node tools/setup-local.mjs`, ellei niitä ole jo luotu. Muokkaa `tools/simulator/.env`-tiedostoa editorissa. Älä laita avainta komentoriville.

| Muuttuja | Tarkoitus |
| --- | --- |
| `API_URL` | Oletuksena Macin loopback-rajapinta `/api/v1/measurements` |
| `DEVICE_KEY` | Sama paikallinen avain kuin API:ssa |
| `DEVICE_ID` | Oletus `simulator-01`; säilytä valittu tunniste |
| `ALLOW_INSECURE_HTTP` | `true` sallii salaamattoman HTTP:n luotetussa testiverkossa |
| `COUNT` | 1–1000 lähetystä, oletus 1; väli 30 sekuntia |
| `UNSYNCED_CLOCK` | `true` lähettää `measuredAt=null` |

Aja juuresta `npm run simulate`, kun API on käynnissä. Simulaattorin oletusosoite on localhostissa, koska se ajetaan Macissa. Laitteen osoite on eri asia. Lähetyksen aikakatkaisu on kolme sekuntia; uudelleenohjauksia ei seurata. Simulaattori tulostaa HTTP-statuksen ja vastaanottoajan, ei avainta. Virhe tuottaa epäonnistuneen exit-koodin.

## Docker Compose

Ensisijainen paikallinen kokonaisuus on [Compose-ympäristö](../../docs/OPERATIONS.md). Käynnistä simulaattori erikseen `docker compose --profile simulator run --rm simulator`. Kontissa API_URL on palvelunimi `http://api:3000/api/v1/measurements`, ei Macin localhost. 202 tarkoittaa nyt valmistunutta PostgreSQL-tallennusta.

Olemassa olevia paikallisia .env-tiedostoja ei korvata eikä setup-local-skriptiä ajeta olemassa olevassa ympäristössä uudelleen. `npm run smoke` vaatii nyt erillisen TEST_DATABASE_URL-asetuksen, jonka tietokannan nimi päättyy `_test`; se ei lue paikallisia salaisuustiedostoja. Suositeltu koko ympäristön automaattikoe on `npm run test:compose`, joka muodostaa omat synteettiset asetuksensa.
