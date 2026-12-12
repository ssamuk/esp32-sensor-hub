# Riippuvuudet ja lisenssit

Projektin oma koodi käyttää MIT-lisenssiä. Lisenssiteksti on juuren [LICENSE](../LICENSE)-tiedostossa. Riippuvuuksien omat ehdot säilyvät erillisinä: MIT-valinta ei muuta esimerkiksi Arduino-ESP32:n LGPL-ehtoja.

MIT sallii koodin käytön, muuttamisen ja jakamisen myös kaupallisesti. Lisenssi- ja tekijänoikeusilmoitus on säilytettävä jaettavissa kopioissa tai olennaisissa osissa. Koodi annetaan ilman takuuta. [Alkuperäinen MIT-teksti](https://opensource.org/license/mit).

## npm-riippuvuudet

Aiempi riippuvuustarkistus perustui package-lock.json-tiedoston kaikkien 232 version sisältävän pakettimerkinnän lisenssimetadataan. Kymmenen merkinnän puuttuva tieto täydennettiin asennettujen pakettien omista package.json-tiedostoista. Optional-/alustapakettien metadata kuuluu lukuun, vaikka niitä kaikkia ei asenneta tälle koneelle. Tämä on metadatatarkistus, ei jokaisen lähdetiedoston oikeudellinen auditointi.

| Lisenssi | Pakettimerkintöjä |
| --- | --- |
| MIT | 194 |
| Apache-2.0 | 16 |
| BSD-3-Clause | 6 |
| BSD-2-Clause | 6 |
| ISC | 9 |
| BlueOak-1.0.0 | 1 |

Keskeiset suorat riippuvuudet: Fastify, pg, React, React DOM ja Vite ovat MIT-lisensoituja; TypeScript ja Playwright Apache-2.0-lisensoituja. Tarkat versiot ovat package.json- ja package-lock.json-tiedostoissa.

Poikkeava transitiivinen lisenssi on **minimatch 10.2.6: BlueOak-1.0.0**, tarkistettu asennetun paketin metadatasta ja LICENSE.md-tiedoston olemassaolosta. Se ei ole sama lisenssi kuin projektin MIT-lisenssi; säilytä sen ehdot mahdollisissa jakelupaketeissa. Muut havaitut npm-lisenssit olivat yllä lueteltuja sallivia lisenssejä. Tuntemattomaksi jäänyttä npm-lisenssimetadataa ei ollut tämän tarkistuksen lopussa.

## Firmware, työkalut ja kontit

| Riippuvuus | Havaittu lisenssi / rajaus |
| --- | --- |
| [DHT sensor library 1.4.7](https://github.com/adafruit/DHT-sensor-library/blob/1.4.7/license.txt) | MIT |
| [Adafruit Unified Sensor 1.1.15](https://github.com/adafruit/Adafruit_Sensor/blob/1.1.15/LICENSE.txt) | Apache-2.0 |
| [Arduino-ESP32 2.0.17](https://github.com/espressif/arduino-esp32/blob/2.0.17/LICENSE.md) | LGPL-2.1; erityisesti huomioitava firmwarebinäärien jakelussa |
| PlatformIO ja sen lataama SDK/työkaluketju | Työkaluketju sisältää erikseen lisensoituja komponentteja; koko SDK:n tiedostokohtaista lisenssiauditointia ei tehty |
| Node-, PostgreSQL- ja nginx-kontit | Sisältävät upstreamin lisäksi käyttöjärjestelmäpaketteja eri lisenssein; imagien täyttä lisenssi-inventaariota ei tehty |

Arduino-ESP32:n LGPL-ehdot eivät katoa oman koodin MIT-valinnalla. Tarkista lisenssi-, lähdekoodi- ja uudelleenlinkitysehdot ennen valmiiden firmwarebinäärien jakelua. Repositorio ei sisällä binäärejä, kontti-imageja tai kolmannen osapuolen lähdekoodikopioita. Riippuvuudet ladataan niiden omista jakeluista; upstreamin lähteitä tai dokumentteja ei ole kopioitu tähän repositorioon.

Tarkista lisenssimetadata uudelleen riippuvuuksien päivittyessä.

## Rajatun registry-proben Kubernetes-provider

HashiCorp Kubernetes provider 3.2.1 on lukittu infra/registry-probe-juuren lock-tiedostoon. Lisenssi MPL-2.0 tarkistettiin providerin virallisesta [version 3.2.1 LICENSE-tiedostosta](https://github.com/hashicorp/terraform-provider-kubernetes/blob/v3.2.1/LICENSE). Providerin lähdekoodia ei kopioitu projektiin eikä binääriä lisätä Git-jakeluun; tämä ei muuta projektin MIT-lisenssiä. Kubernetes-providerin testiresurssit eivät ole UpCloud-providerin natiivia Managed Registry -tukea.
