# Arkkitehtuuri

Järjestelmä kerää ESP32:n lämpötila- ja kosteusmittaukset PostgreSQL:ään ja näyttää ne React-käyttöliittymässä. Simulaattori käyttää samaa rajapintaa kuin laite.

## Paikallinen ympäristö

```mermaid
flowchart LR
    Sensor[Anturi] --> ESP[ESP32]
    ESP -->|HTTP + laiteavain| API[Fastify]
    Simulator[Simulaattori] --> API
    Browser[Selain] --> Web[nginx / React]
    Web --> API
    API --> DB[(PostgreSQL)]
    Migration[Migraatiot] --> DB
```

Docker Compose käynnistää tietokannan, migraatiokontin, API:n ja webin. Tietokannan porttia ei julkaista hostille. Paikallinen HTTP-tila on tarkoitettu luotettuun lähiverkkoon; lukurajapinnat eivät tässä tilassa vaadi kirjautumista.

## Pilviympäristö

ESP32:n HTTPS-profiili lähettää varmennettua TLS-yhteyttä käyttäen Development Load Balancerille. Liikenne kulkee yksityiseen nginx-webpalveluun, ClusterIP-API:in ja PostgreSQL:ään. Selain käyttää yhden käyttäjän kirjautumista ja palvelinpuolen sessiota.

Kolme Terraform-juurta ovat erillisiä:

| Juuri | Vastuu |
| --- | --- |
| `infra/terraform` | Verkko, Kubernetes-klusteri ja worker-ryhmä |
| `infra/registry-probe` | Erillinen synteettinen image-pull-testi |
| `infra/kubernetes` | Sovellus, migraatiot, verkkopolitiikat, Secretit ja PVC |

Rekisteri hallitaan erikseen hallintapaneelissa. Kubernetesin CCM luo Load Balancerin Servicen perusteella ja CSI tietokantalevyn PVC:n perusteella. Samoja resursseja ei hallita rinnakkain kahdessa Terraform-juuressa. Yksi worker ja yksi tietokantareplika eivät tarjoa korkeaa käytettävyyttä.

## Tiedon eheys ja häiriöt

API palauttaa 202 vasta valmistuneen tietokantakirjoituksen jälkeen. Migraatiot käyttävät transaktioita, lukkoa ja tarkistussummia. Readiness tarkistaa tietokannan ja skeeman; liveness ei riipu tietokannasta.

Firmware lukee anturia viiden sekunnin ja yrittää lähettää uusimman kelvollisen arvon 30 sekunnin välein. Verkkotyö tehdään erillisessä FreeRTOS-tehtävässä. Yhden alkion postilaatikko ei ole offline-jono: epäonnistuneet lähetykset pudotetaan.

`measuredAt` on laitteen UTC-aika tai paikallisessa profiilissa null, kun kello ei ole synkronoitunut. `receivedAt` muodostetaan API:ssa. Historia ja laitteen tuoreus perustuvat vastaanottoaikaan. Tietokannan bigint-tunnisteet palautetaan JSON:ssa merkkijonoina.

Käyttöliittymä hakee tiedot 15 sekunnin välein ja säilyttää ladatun datan API-katkossa vanhentuneeksi merkittynä. Sivun uudelleenlataus ei käytä pysyvää selainvälimuistia. Kuvaajien rinnalla on mittaustaulukko.

Lisätiedot: [API](docs/API.md), [käyttö](docs/OPERATIONS.md), [firmware](firmware/README.md).
