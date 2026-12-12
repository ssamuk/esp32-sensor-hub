# Sovellus Kubernetesissa

Tämä Terraform-juuri hallitsee `sensor-hub`-nimiavaruutta, API:a, webiä, PostgreSQL:ää, migraatio-Jobia, asetuksia, verkkopolitiikkoja ja 20 GiB:n PVC:tä. Klusteri hallitaan erikseen juuressa `infra/terraform`.

## Rakenne

- API/web-imaget ja PostgreSQL lukitaan digesteihin; worker-alusta on linux/amd64.
- Migraatio-Job valmistuu ennen sovelluksen käynnistystä.
- PostgreSQL ja API käyttävät ClusterIP-palveluita. Julkisessa tilassa webin Service muodostaa Development Load Balancerin ja TLS-varmenteen.
- nginx rajaa julkiset reitit ja välittää session tarkistuksen API:lle. Health- ja sisäisiä tarkistusreittejä ei julkaista.
- Verkkopolitiikat rajaavat DNS:n, tietokannan ja sovellusten välisen liikenteen. Resolverit on sovitettava todelliseen klusteriin.
- PVC:n luokka käyttää Retain-käytäntöä ja tuhosuojausta. Podin poistuminen ei ole lupa poistaa PVC:tä tai levyä.

## Tarkistukset ja plan

```sh
.tools/terraform/1.17.2/terraform -chdir=infra/kubernetes init
.tools/terraform/1.17.2/terraform -chdir=infra/kubernetes validate
.tools/terraform/1.17.2/terraform -chdir=infra/kubernetes test
```

Kopioi `terraform.tfvars.example` vain uuteen ympäristöön ja täytä julkiset asetukset paikallisesti. Oikeat imaget, rekisteripalvelin, verkko ja DNS-valitsimet ovat ympäristökohtaisia. Älä korvaa olemassa olevia asetuksia esimerkillä.

Salaisuudet annetaan vain ephemeral-muuttujilla `TF_VAR_registry_password`, `TF_VAR_database_password`, `TF_VAR_device_key` ja `TF_VAR_login_password_hash`. Rekisterin pull-salasana on Read-tunnuksen arvo. Pilvitietokannan salasana on erillinen 64-merkkinen hex-arvo; säilytä olemassa oleva salasana. PostgreSQL ei vaihda alustetun roolin salasanaa pelkästä POSTGRES_PASSWORD-ympäristömuuttujan muutoksesta.

Secretit käyttävät write-only-kenttiä. `secret_revision` muutetaan vain tarkoituksellisessa asetusten kierrossa. Vaikka salaisuussyötteet eivät tallennu näihin write-only-kenttiin statessa, state ja plan sisältävät muita yksityisiä ympäristötietoja.

```sh
TERRAFORM_BIN="$PWD/.tools/terraform/1.17.2/terraform" node tools/review-app-plan.mjs
```

Apuri tallentaa yksityisen planin ja näyttää rajatun yhteenvedon, ei suorita applyta. Tarkista kaikki muutokset ennen soveltamista. Julkinen tila edellyttää todellisten worker-palomuuri-, IPv4/IPv6- ja NodePort-rajausten tarkistamista; varmennusmuuttuja ei itsessään toteuta palomuuria. CCM:n identiteettiannotaatioita ei poisteta käsin.

## Operointi

Käytä ympäristölle erillistä KUBECONFIGia. `tools/report-app-status.mjs` ja `tools/report-lb-status.mjs` näyttävät rajatut tilaraportit ilman raakalokeja. API:n readiness tarkistaa tietokannan; liveness pysyy käytettävissä DB-katkossakin.

PostgreSQL-podin uudelleenluonti samalla PVC:llä säilyttää datan testatussa kokoonpanossa. Tämä ei korvaa varmuuskopioita tai palautustestiä. Tuhoavia PVC-, namespace- tai worker-toimia ei pidä käyttää tavalliseen vianrajaamiseen. Yksi worker ja yksi DB-replika eivät ole HA-ratkaisu.
