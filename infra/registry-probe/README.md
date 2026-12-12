# Rekisterin image-pull-testi

Erillinen Terraform-juuri luo `sensor-hub-registry-probe`-nimiavaruuden, pull-Secretin ja yhden synteettisen Jobin olemassa olevaan klusteriin. Se ei luo klusteria, workeria, rekisteripalvelua, levyä tai julkista porttia.

Job käyttää digestillä lukittua linux/amd64-imagea, non-root-käyttäjää, read-only-juuritiedostojärjestelmää ja RuntimeDefault-seccompia. API-tokenia ei mountata konttiin. Registry hallitaan erikseen palveluntarjoajan hallintapaneelissa.

```sh
.tools/terraform/1.17.2/terraform -chdir=infra/registry-probe init
.tools/terraform/1.17.2/terraform -chdir=infra/registry-probe validate
.tools/terraform/1.17.2/terraform -chdir=infra/registry-probe test
```

Oikea plan tarvitsee paikalliset julkiset asetukset ja `TF_VAR_registry_password`-muuttujassa rekisterin Read-tunnuksen salaisuuden. `tools/review-registry-probe-plan.mjs` näyttää rajatun yhteenvedon, eikä suorita applyta. `tools/report-registry-probe.mjs` erottaa Jobin kokonaiskeston image-pull-tapahtumista. Välimuistista saatu image ei ole kylmän siirron suorituskykymittaus.

State ja planit pidetään yksityisinä ja erillään muista Terraform-juurista. Purku koskee vain tämän juuren kolmea resurssia; tarkista tuhoava plan ennen applyta. Probe-resurssien purku ei poista rekisteripalvelua tai sen laskutusta.
