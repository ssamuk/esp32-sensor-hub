# Paikallinen käyttö

Uusi laitteeton demo ja sen omat satunnaisasetukset: [DEVELOPMENT.md](DEVELOPMENT.md). Olemassa olevan ESP32-ympäristön avainta ei vaihdeta demo-ohjeen vuoksi.

## Käynnistys

Tarvitset Dockerin ja Compose v2:n. Älä aja vanhaa paikallista Node-API:a ja Compose-API:a samassa portissa. Jos portti on varattu, älä pysäytä tuntemattomia palveluita: valitse toinen portti ja päivitä firmware tarvittaessa alla kuvatusti.

1. Avaa projektin juuri. Luo juureen `.env` mallin `.env.example` perusteella **vain, jos tiedostoa ei jo ole**. Säilytä nykyiset `apps/api/.env`, `tools/simulator/.env` ja `firmware/include/config.local.h` muuttamattomina.
2. Täytä juuren `.env` editorissa. Aseta `POSTGRES_PASSWORD` satunnaiseksi heksadesimaalisalasanaksi (esimerkiksi salasananhallinnan generaattorilla). Kopioi `DEVICE_KEY` nykyisestä API:n asetuksesta paikallisesti editorissa; älä generoi laiteavainta uudelleen. Tyhjät arvot estävät Composen käynnistyksen. Älä julkaise `.env`-tiedostoa tai `docker compose config` -tulostetta, joka voi sisältää salaisuuksia.
3. Käynnistä:

```zsh
docker compose up -d --build --wait
docker compose ps
curl --fail http://127.0.0.1:3000/health/live
curl --fail http://127.0.0.1:3000/health/ready
```

Avaa selaimessa **http://localhost:8080**. Ilman mittauksia näet tyhjän tilan. Laitteet ilmestyvät ensimmäisen tallennuksen jälkeen. Käyttöliittymä hakee tiedot 15 sekunnin välein. Laitteen yhteystila perustuu palvelimen vastaanottoaikaan ja on tuore enintään viisi minuuttia vastaanotosta. Anturivikaa ja verkkovikaa ei voida erottaa pelkän vastaanoton puuttumisesta.

Kontit käynnistyvät järjestyksessä: tietokannan healthcheck → migraation onnistunut päättyminen → API:n readiness → web. Migraatiot on ajettava myös versiopäivityksessä `docker compose up -d --build --wait` -komennolla. Migraatiovirhe estää API:n normaalin käynnistymisen. API tarkistaa migraatiotilan myös omassa käynnistyksessään.

## Osoitteet

| Käyttäjä | Osoite |
| --- | --- |
| Selain Macissa | `http://localhost:8080`; frontend käyttää suhteellisia `/api/v1/...`-osoitteita |
| Selain lähiverkossa | `http://<Macin lähiverkon IPv4>:8080` |
| ESP32 | `http://<Macin lähiverkon IPv4>:3000/api/v1/measurements` |
| Web-kontin proxy | `http://api:3000` |
| Compose-simulaattori | `http://api:3000/api/v1/measurements` |
| API ja migraatiokontti | `db:5432` Compose-verkon sisällä |

API julkaistaan oletuksena porttiin 3000, joten nykyinen firmware-URL säilyy, jos Macin IP pysyy samana. `kApiHost` on Macin numeerinen yksityinen IPv4. `localhost` tarkoittaa ESP32:ssa ESP32:ta. PostgreSQL-porttia ei julkaista hostille. Lukurajapinnat ovat ilman käyttäjäautentikointia: käytä vain luotetussa paikallisverkossa, älä tee reitittimen porttiohjauksia. Julkinen Kubernetes-tila käyttää erillistä HTTPS- ja kirjautumiskokoonpanoa. Laiteavainta ei viedä frontend-buildiin.

Jos API-portti on varattu, aseta juuren `.env`-tiedostossa esimerkiksi `API_PORT=3001`. ESP32 tarvitsee silloin `kApiPort=3001` ja normaalin firmwaren käännöksen/flashauksen paikallisesti. Kontin sisäinen portti ja selaimen suhteelliset osoitteet eivät muutu. `WEB_PORT` muuttaa vain selaimen porttia. Macin verkkoyhteyden vaihtuessa tarkista IP uudelleen. VPN ja eri liitäntöjen reititys voivat vaikuttaa yhteyteen.

## Simulaattori ja käyttö

```zsh
docker compose --profile simulator run --rm simulator
# Sama todellinen tallennus, mutta mittausaika puuttuu:
docker compose --profile simulator run --rm -e UNSYNCED_CLOCK=true simulator
docker compose logs --tail=100 api migrate web
```

Simulaattorin oletus on viisi mittausta 30 sekunnin välein. Juuren `SIMULATOR_COUNT` voi olla 1–1000. `202` takaa, että PostgreSQL-kirjoitus on valmistunut. Mittaukset eivät ole pelkkiä lokimerkintöjä. Tietokantavirhe palauttaa 503:n eikä muodosta onnistumislokia. Firmware ei jonota tai lähetä pudonneita mittauksia uudelleen.

## Pysäytys, säilyminen ja migraatiot

```zsh
docker compose stop
# tai kontit ja projektiverkko pois, data säilyy:
docker compose down
# Käynnistys samaan dataan:
docker compose up -d --wait
```

Nimetty `measurements`-volume säilyttää datan. Älä vaihda Compose-projektin nimeä, jos haluat käyttää samaa volumea. Ei automaattista datan poistoa. Versionhallittu SQL on `apps/api/migrations/`; ajuri käyttää transaktiota, migraatiolukkoa ja tarkistussummia. Älä muokkaa jo ajettua migraatiota: lisää uusi numeroitu SQL-tiedosto. Epäonnistunut transaktio perutaan. Migraatiokontin voi ajaa erikseen:

```zsh
docker compose run --rm migrate
```

Liveness ei tarvitse tietokantaa. Readiness tarkistaa tietokantakyselyt, mittaustaulun ja täsmällisen migraatiotilan. Poolin yhteydenmuodostusraja on 1,5 s, kyselyn palvelinraja 2 s ja asiakasraja 2,5 s; readiness tekee kaksi rajattua kyselyä. Tilapäinen tietokantakatko ei sulje API-prosessia. Poolin idle-virheet lokitetaan ilman sisäisiä virhetietoja, ja seuraava kysely voi muodostaa uuden yhteyden. SIGTERM sulkee HTTP-palvelimen ja poolin kahdeksan sekunnin sulkeutumisrajalla.

### Tuhoava nollaus — vain tarkoituksella

**Seuraava komento poistaa tämän Compose-projektin tietokantavolumen ja kaikki sen mittaukset pysyvästi. Se ei kuulu tavalliseen käynnistykseen tai tarkistukseen.**

```zsh
docker compose down --volumes
```

## Kehitys ilman kontteja

`npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`. Paikallinen API tarvitsee nyt myös `DATABASE_URL`-asetuksen. Lisää se itse editorissa nykyiseen `apps/api/.env`-tiedostoon korvaamatta muita arvoja; aja `npm run migrate -w @upcloud/api` ja `npm run api`. Tietokanta pitää tarjota erikseen, koska Compose ei julkaise sen porttia oletuksena. Älä muuta tietokannan tuotantoasetuksia testien vuoksi.

Vite-kehityspalvelin: `npm run dev -w @upcloud/web`. Sen `/api`-proxy osoittaa `127.0.0.1:3000`:een. Tuotantobuildin proxy on nginx-kontissa.
