# Kehitys ja kokeilu ilman laitetta

## Vaatimukset ja ensikäynnistys

Docker sekä Compose v2, Node.js 24 ja vapaat portit 3000/8080. Lataa tai kloonaa repositorio valitsemaasi työhakemistoon. Komennot ajetaan sen juuresta; henkilökohtaisia absoluuttisia polkuja ei tarvita.

Uudessa puhtaassa työkopiossa:

```sh
node tools/setup-demo.mjs
docker compose up -d --build --wait
docker compose --profile simulator run --rm simulator
```

Avaa http://localhost:8080. Simulaattori lähettää viisi mittausta 30 sekunnin välein. Et tarvitse anturia tai firmware-käännöstä. Demoasetusten luoja kirjoittaa vain työhakemiston `.env`-tiedoston, luo kaksi erillistä satunnaista 32 tavun salaisuutta, käyttää yksityisiä tiedosto-oikeuksia ja kieltäytyy ylikirjoituksesta. Se ei lue tai muuta olemassa olevia API:n, simulaattorin tai firmwaren asetuksia.

Jos `.env` on jo olemassa, älä poista tai korvaa sitä demo-ohjeen vuoksi. Toimivassa ESP32-ympäristössä säilytä nykyinen DEVICE_KEY ja osoitteet. Tee riippumaton kokeilu eri puhtaassa työkopiossa. Vaihtoehtona täytä [.env.example](../.env.example)-mallin tyhjät salaisuusarvot paikallisesti editorissa. Älä julkaise salaisuuksia tai `docker compose config` -kokonaistulosta.

## Eristetty demo eri porteilla

Aja nämä vain uudessa puhtaassa työkopiossa. Komennot eivät käytä nykyisen toimivan ympäristön volumea:

```sh
node tools/setup-demo.mjs
API_PORT=13000 WEB_PORT=18080 docker compose -p sensor-hub-demo up -d --build --wait
API_PORT=13000 WEB_PORT=18080 docker compose -p sensor-hub-demo --profile simulator run --rm -e COUNT=3 simulator
```

Selain: http://localhost:18080. Tässä simulaattori käyttää kontin sisäistä api:3000-osoitetta; hostin vaihtoehtoinen portti ei vaikuta siihen. Lopeta samalla projektinimellä:

```sh
API_PORT=13000 WEB_PORT=18080 docker compose -p sensor-hub-demo down
```

Nimetty volume säilyy. **Tuhoava nollaus:** saman komennon `--volumes`-lisäys poistaa juuri tämän projektin mittaukset pysyvästi. Tavallinen käynnistys tai testaus ei tarvitse sitä. Älä pysäytä muita palveluita porttikonfliktin vuoksi.

## Kehityskomennot

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:browser -w @upcloud/web
npm run check:publication
```

Vite-kehitys: `npm run dev -w @upcloud/web`. Se välittää /api-haut paikalliseen porttiin 3000. API tarvitsee PostgreSQL-yhteyden ja migraatiot; ensisijainen kokonaisuus on Compose. [Operointiohje](OPERATIONS.md) kuvaa osoitteet, healthcheckit, migraatiot ja sulkeutumisen. Paikallinen HTTP ja ilman käyttäjäautentikointia olevat lukurajapinnat eivät sovellu suoraan internetiin.

Oikea PostgreSQL-testi omassa ympäristössä:

```sh
docker compose --env-file /dev/null -p sensor-hub-integration -f compose.integration.yaml up --build --abort-on-container-exit --exit-code-from integration
docker compose --env-file /dev/null -p sensor-hub-integration -f compose.integration.yaml down
```

Yhdistetty synteettinen ympäristökoe: `npm run test:compose`. Käyttää omaa projektia ja portteja 13000/18080; säilyttää testivolumen.

## CI

[Workflow](../.github/workflows/ci.yml) käyttää Node 24:ää, samoja npm-komentoja ja erillistä PostgreSQL service -tietokantaa. CI:n tunnukset ovat vain kertakäyttöisen testipalvelun kuvitteellisia arvoja; oikeita salaisuuksia ei tarvita. Selainkokeet käyttävät mockattua dataa. Käyttöoikeus on contents:read, checkout ei säilytä kirjoitustunnuksia. Ei deployta, image-julkaisua tai pilviyhteyksiä.

Firmware-job käyttää projektikohtaista virtuaaliympäristöä, lukittua PlatformIO-versiota ja nykyisiä platform/kirjastoversioita. Se kääntää kaikki kolme profiilia vain julkisilla esimerkkiasetuksilla. Ei flashausta tai fyysisiä testejä. Eristetty tarkistus `node tools/check-firmware.mjs` käyttää vain synteettisiä asetuksia eikä flashaa laitetta.

GitHub Actions ajaa application- ja firmware-jobit jokaiselle pushille ja pull requestille. Workflow ei tarvitse oikeita pilvitunnuksia eikä julkaise sovellusta pilveen.
