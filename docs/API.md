# Mittausrajapinta

Dokumentin esimerkkitunnisteet ja -ajat ovat kuvitteellisia.

## Tallennus

`POST /api/v1/measurements`, `Content-Type: application/json`, `X-Device-Key: <paikallinen avain>`. Avainta ei vielä sidota yksittäiseen deviceId-arvoon. Avainta ei lokiteta tai viedä selaimeen.

| Kenttä | Sopimus |
| --- | --- |
| `deviceId` | 1–64 merkkiä: ensimmäinen ASCII-kirjain tai numero, muut lisäksi `_` tai `-` |
| `temperatureC` | Äärellinen JSON-luku −40…80 |
| `humidityPercent` | Äärellinen JSON-luku 0…100 |
| `measuredAt` | Todellinen UTC-kalenteriaika `YYYY-MM-DDTHH:mm:ssZ`, valinnaisesti 1–3 desimaalin sekuntiosa; tai `null` |
| `uptimeMs` | Kokonaisluku 0…9 007 199 254 740 991 |

Kaikki kentät pakollisia, ylimääräiset hylätään. Ei merkkijonojen automaattista numeromuunnosta. Enimmäisrunko 1024 tavua. API muodostaa `receivedAt`-ajan itse ennen tietokantakirjoitusta; laitteen mittausaikaa ei korvata vastaanottoajalla.

**202 tarkoittaa valmistunutta PostgreSQL-tallennusta.** Vastaus säilyy muodossa `{"receivedAt":"2026-11-29T12:00:00.000Z"}`. `measurement_received` lokitetaan vasta onnistuneen kirjoituksen jälkeen. 202 ei takaa varmuuskopiota. Jos vastaus katoaa kirjoituksen jälkeen, laite ei tiedä onnistuiko tallennus; idempotenssia tai automaattista uudelleenlähetystä ei ole.

| Status | Merkitys |
| --- | --- |
| 202 | Tallennettu |
| 400 | Virheellinen sisältö tai historiarajaus |
| 401 | Puuttuva tai väärä laiteavain |
| 413 | Liian suuri runko |
| 415 | Sisältötyyppiä ei tueta |
| 503 | Tietokanta tai palvelu ei ole tilapäisesti käytettävissä |

Tietokantavirheiden sisäisiä tietoja ei palauteta. Tietokannan `bigint`-id palautetaan desimaalimerkkijonona. `uptimeMs` tallennetaan `bigint`-tyyppiin mutta rajataan turvalliseen JSON-kokonaislukualueeseen ja palautetaan numerona. `measured_at` ja `received_at` ovat `timestamptz`; JSON-aika on UTC.

## Laitteet

`GET /api/v1/devices` palauttaa `{checkedAt, staleAfterMs, devices:[{deviceId,status,latest}]}`. `latest` sisältää payloadin kentät sekä `id`- ja `receivedAt`-kentät. Uusin valitaan järjestyksessä `receivedAt DESC, id DESC`. Laitteet ovat deviceId-järjestyksessä. Erillistä laiterekisteriä ei ole.

Palvelin arvioi tilan kyselyhetkellä: `online`, jos vastaanotosta on enintään `staleAfterMs` (oletus 300000 ms), muuten `stale`. Käyttöliittymä esittää ”Yhteydessä” / ”Ei tuoretta dataa”. Tämä ei erottele anturivikaa verkkokatkosta. Testit voivat injektoida palvelimen ajan.

## Historia

`GET /api/v1/devices/:deviceId/measurements?from=...&to=...&limit=...`

- Oletus `to` on palvelimen nykyhetki ja `from` 24 tuntia ennen `to`-arvoa. Jos vain `from` annetaan, `to` on nykyhetki.
- UTC-muoto validoidaan samoin kuin mittausaika. `from <= to`, enintään seitsemän päivää. Rajat ovat sisällyttäviä.
- `limit` on 1–5000, oletus 2000. Tuntemattomat ja toistuvat parametrit hylätään.
- Palautetaan uusimmat enintään `limit` pistettä aikaväliltä, esitysjärjestyksessä `receivedAt ASC, id ASC`. Sama vastaanottoaika ratkaistaan numeerisella tietokanta-id:llä.
- Vastaus `{deviceId,from,to,limit,order,measurements,truncated}`. `truncated=true` ilmoittaa, että kaikkia pisteitä ei palautettu. Käyttöliittymä näyttää tästä huomautuksen. Ei hiljaista leikkausta.
- Tuntematon laite tai tyhjä aikaväli palauttaa 200 ja tyhjän listan.

**Lukurajapinnat ovat paikallisessa kehitysversiossa ilman käyttäjäautentikointia.** Käytä vain luotetussa lähiverkossa. Julkinen tila käyttää HTTPS:ää ja sessionhallintaa. Selain ei käytä laiteavainta.

## Healthcheckit

`GET /health/live`: 200 `{status:"ok"}`, ei tietokantariippuvuutta.

`GET /health/ready`: 200 `{status:"ok"}` vain, jos tietokantayhteys, mittaustaulu ja version mukainen migraatiotila toimivat; muuten 503 `{status:"unavailable"}`. Kyselyillä on rajatut aikakatkaisut. Readiness ei ole anturin healthcheck.

## Julkinen tila

AUTH_MODE=public suojaa GET-lukurajapinnat palvelinpuolen sessiolla. AUTH_MODE=local on oletus ja säilyttää paikallisen käytön ilman käyttäjäkirjautumista; tätä tilaa ei avata internetiin. Julkinen tila vaatii HTTPS PUBLIC_ORIGIN-, LOGIN_USERNAME- ja LOGIN_PASSWORD_HASH-asetukset sekä migraation 002.

- POST /api/v1/auth/login: JSON username/password, tarkka Origin, 200 ja Secure/HttpOnly/SameSite=Lax/__Host-cookie. Väärä tunnus/salasana 401, väärä Origin 403, raja 429, DB-virhe 503. Enintään viisi yritystä minuutissa ja yksi samanaikainen varmennus yhden prosessin muistissa; restart nollaa rajan.
- GET /api/v1/auth/session: julkisessa tilassa vaatii session ja palauttaa enabled/username/csrfToken. Paikallisessa tilassa vain enabled=false. Vastauksia ei saa välimuistittaa.
- POST /api/v1/auth/logout: session lisäksi Origin ja x-csrf-token; mitätöi session ja tyhjentää cookien.
- GET /internal/session-check: vain julkisen tilan sisäiselle nginx-auth_requestille; 204 tai 401, DB-virhe 503. Ei julkista välitystä.

Uusi login korvaa aiemman session. Tunnisteesta vain SHA-256-tiiviste tietokantaan; enimmäiskesto 12 h. Käyttäjän/salasanatiivisteen vaihto mitätöi aiemman principalin. POST /api/v1/measurements käyttää edelleen vain nykyistä x-device-key-sopimusta, payloadia ja tallennuksen jälkeistä 202-vastausta. Selaincookie ei oikeuta laitekirjoitukseen eikä laiteavain lukurajapintoihin.
