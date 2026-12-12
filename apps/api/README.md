# Paikallinen mittaus-API

Fastify + TypeScript, Node 24.x ja node-postgres-yhteyspooli. API tallentaa kelvolliset mittaukset PostgreSQL:ään ennen 202-vastausta. Lukurajapinnat tarjoavat laitteiden uusimmat mittaukset, palvelimen laskeman yhteystilan ja rajatun vastaanottoaikaan perustuvan historian.

Ensisijainen käyttö: [Docker Compose ja operointi](../../docs/OPERATIONS.md). Sopimus: [API.md](../../docs/API.md).

Ilman kontteja tarvitaan paikallisesti asetetut `DEVICE_KEY` ja `DATABASE_URL`, oletuksena `HOST=0.0.0.0`, `PORT=3000`, `STALE_AFTER_MS=300000`. Lisää DATABASE_URL-arvo paikalliseen `apps/api/.env`-tiedostoon muuttamatta avainta. Älä kopioi uutta esimerkkiä vanhan tiedoston päälle.

```zsh
npm ci
npm run build
npm run migrate -w @upcloud/api
npm run api
```

API ei käynnisty puuttuvaan tai väärään migraatiotilaan. Migraatiot ajetaan erillisellä komennolla. Liveness: `/health/live`, readiness: `/health/ready`. Liveness toimii tietokantakatkossakin. Virheet eivät sisällä tietokannan sisäisiä tietoja. SIGTERM/Ctrl+C sulkee HTTP-palvelimen ja poolin.

ESP32:n osoite on Macin yksityinen numeerinen IPv4 ja hostille julkaistu API-portti, oletuksena 3000. `localhost` ESP32:ssa tarkoittaa ESP32:ta. Selvitä käytetty verkkoliitäntä `networksetup -listallhardwareports`-komennolla ja sen IPv4 esimerkiksi `ipconfig getifaddr en0` vain, jos käytetty Device on en0. Macin ja ESP32:n pitää olla samassa saavutettavassa lähiverkossa. VPN tai asiakaseristys voi estää liikenteen. Reitittimen porttiohjausta ei tehdä.

Paikallinen HTTP välittää avaimen salaamattomana. Lukurajapinnat ovat ilman käyttäjäautentikointia. Käytä vain luotetussa paikallisverkossa; julkinen tila vaatii erilliset HTTPS- ja sessionhallinta-asetukset. Selain ei käytä laiteavainta.
