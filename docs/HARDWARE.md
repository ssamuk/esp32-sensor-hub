# Laitteisto ja kytkentä

Fyysisellä testilaitteella on varmennettu lämpötilan ja ilmankosteuden lukeminen sekä HTTP-lähetys. Julkinen dokumentti ei sisällä alkuperäisiä valokuvia, sarjanumeroita, MAC-osoitteita tai kotiverkon tietoja. Alkuperäiset laitteistokuvat on rajattu Gitistä pois.

## Komponentit

| Osa | Vahvistettu tieto | Rajaus |
| --- | --- | --- |
| ESP32-kehityskortti | ESP32-D0WD-V3 revision v3.1, 40 MHz; CP2102-USB-silta | Valmistaja ja tarkka korttimalli eivät ole vahvistettuja |
| Anturi | DHT22/AM2302-tyyppinen kolminapainen testimoduuli | Tarkka moduulimalli, sen sähköiset tiedot ja ylösveto avoimia |
| PlatformIO-profiili | esp32doit-devkit-v1 on toiminut raportoiduissa kokeissa | Yhteensopivuusprofiili, ei fyysisen valmistajan tunnistus |
| OLED | Ei käytössä | Ei toteutettu |

## Kytkentätaulukko

Firmware lukee GPIO4:ää viiden sekunnin välein. Tämä taulukko kuvaa testijärjestelyn tavoitetta; toimiva mittaus ei korvaa sähköisten tietojen tarkistamista omalle moduulille.

| Anturin merkintä | Kortin merkintä | Huomio |
| --- | --- | --- |
| + | 3V3 | Varmista oman moduulin 3,3 V:n tuki |
| out | P4 / GPIO4 | Varmista pinnivastaavuus ja tarvittava ylösveto |
| − | GND | Yhteinen maa |

Vahvista kortti, moduuli, pinnit, jännitteet ja kytkentä ennen virran kytkemistä. Älä syötä ESP32:n datalinjaan 5 V:n tasoa. Tee kytkentämuutokset kaikki virtalähteet irrotettuina. Moduulin täsmällistä valmistajadokumenttia ei ole saatu; yleinen DHT22-ohje ei vahvista yksittäisen moduulin rakennetta.

## Lähteet

- [PlatformIO: DOIT ESP32 DEVKIT V1](https://docs.platformio.org/en/latest/boards/espressif32/esp32doit-devkit-v1.html)
- [Espressif32 6.12.0 manifesti](https://github.com/platformio/platform-espressif32/blob/v6.12.0/platform.json)
- [Adafruit DHT: yleiset anturitiedot](https://learn.adafruit.com/dht/overview)
- [Adafruit DHT 1.4.7](https://github.com/adafruit/DHT-sensor-library/tree/1.4.7)

Fyysisessä testissä anturinluku ja tiedonsiirto toimivat. Tämä ei poista komponenttien tunnistuksen tai sähköisten rajojen tarkistamisen tarvetta toisessa kokoonpanossa.
