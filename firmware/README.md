# ESP32-firmware

DHT22/AM2302-anturia luetaan GPIO4:stä viiden sekunnin välein. Verkkotehtävä yrittää lähettää uusimman kelvollisen arvon 30 sekunnin välein. Sarjaportin nopeus on 115200 baud. Tarkista [laitteisto ja kytkentä](../docs/HARDWARE.md) ennen virran kytkemistä.

## Profiilit

| Profiili | Toiminta |
| --- | --- |
| `esp32doit-devkit-v1` | Paikallinen HTTP yksityiseen numeeriseen IPv4-osoitteeseen |
| `esp32doit-devkit-v1-no-sntp` | Paikallinen kylmäkäynnistystesti ilman kellon synkronointia |
| `esp32doit-devkit-v1-https` | Varmennettu HTTPS generoituun UpCloud LB -palvelinnimeen |

Työkaluketjun ja kirjastojen lukitut versiot ovat `platformio.ini`- ja `requirements.txt`-tiedostoissa. Board-profiili on testattu yhteensopivuusvalinta, ei fyysisen valmistajan tunnistus.

## Asetukset

Luo `include/config.local.h` julkisen `config.example.h`-mallin perusteella tai käytä uuden paikallisen ympäristön `tools/setup-local.mjs`-apuria. Apuohjelma ei ylikirjoita olemassa olevia asetuksia. Säilytä API:n ja laitteen yhteinen laiteavain.

Aseta paikallisesti Wi-Fi, deviceId, laiteavain, NTP-palvelin sekä LAN-API:n yksityinen IPv4 ja portti. `localhost` laitteessa tarkoittaa laitetta itseään. Paikallinen HTTP edellyttää nimenomaista `kAllowInsecureHttp=true`-valintaa ja kuljettaa avaimen salaamattomana.

HTTPS käyttää lisäksi `include/cloud.local.h`-tiedostoa mallin `cloud.example.h` mukaan. Se sisältää vain `cloudConfig::kApiHost`-palvelinnimen. Wi-Fi/laiteavain/NTP-asetukset tulevat edelleen config.local.h:sta. Älä tallenna asetuksia Git-repositorioon tai tulosta niitä lokiin.

## Käännös ja flashaus

Projektin juuresta:

```sh
python3 -m venv firmware/.venv
firmware/.venv/bin/python -m pip install -r firmware/requirements.txt
```

Firmware-hakemistossa, valitse profiili nimenomaisesti:

```sh
.venv/bin/pio run -e esp32doit-devkit-v1
PLATFORMIO_CORE_DIR="$PWD/.pio/core" .venv/bin/pio device list
```

Tarkista fyysinen laite ja portti ennen flashausta. Korvaa esimerkkiportti oman laitteen vahvistetulla portilla ja sulje monitori ennen uploadia:

```sh
.venv/bin/pio run -e esp32doit-devkit-v1 --target upload --upload-port /dev/cu.usbserial-EXAMPLE
PLATFORMIO_CORE_DIR="$PWD/.pio/core" .venv/bin/pio device monitor --port /dev/cu.usbserial-EXAMPLE --baud 115200 --encoding UTF-8
```

HTTPS:lle valitse `-e esp32doit-devkit-v1-https`. LAN-palautus tapahtuu kääntämällä ja flashaamalla normaali profiili säilytetyillä LAN-asetuksilla. Pelkkä asetustiedoston muutos levyllä ei muuta flashattua ohjelmaa.

## Toiminta ja rajaukset

Anturinluku ja verkkotyö ovat erillisissä FreeRTOS-tehtävissä. Yhden alkion postilaatikko ei ole offline-jono: vain uusin kelvollinen, enintään kuusi sekuntia vanha mittaus yritetään kerran. HTTP-redirectit ja automaattiset sovellustason uusinnat on estetty.

LAN-profiili voi lähettää `measuredAt=null` ennen kellon synkronoitumista. HTTPS odottaa SNTP-synkronointia ja uskottavaa UTC-kelloa. HTTPS varmentaa ketjun ja palvelinnimen versionhallittua Sectigo E46 -juurta vasten. `setInsecure()`-ohitusta tai HTTP-fallbackia ei ole. TLS-, TCP- ja vastausaikarajat ovat operaatiokohtaisia, eivät koko pyynnön absoluuttinen deadline.

`202 | stored` tarkoittaa API:n valmistunutta tietokantakirjoitusta. Epäonnistuneita lähetyksiä ei jonoteta. Lokit näyttävät tilat ja HTTP-koodit, eivät laiteavainta tai Wi-Fi-tietoja.

## Eristetty tarkistus

Projektin juuresta `node tools/check-firmware.mjs` kopioi nimetyt julkiset lähteet tilapäisprojektiin, muodostaa synteettiset asetukset ja kääntää kaikki kolme profiilia. Se ei lue varsinaisia paikallisia asetuksia tai build-artefakteja eikä käytä upload-kohdetta. GitHub Actions kääntää samat profiilit julkisilla esimerkkiasetuksilla. Onnistunut käännös ei korvaa fyysistä laitetestiä.
