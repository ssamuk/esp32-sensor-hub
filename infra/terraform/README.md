# UpCloud-infrastruktuuri

Tämä Terraform-juuri hallitsee yksityisverkkoa, Development Kubernetes -klusteria ja worker-ryhmää. Se ei hallitse sovelluksen Kubernetes-resursseja tai rekisteripalvelua.

Tarkat versiot ja rajaukset ovat `versions.tf`-, `variables.tf`- ja lock-tiedostoissa. Esimerkkisijainti ei välttämättä vastaa olemassa olevaa ympäristöä: älä kopioi esimerkkiä paikallisten asetusten päälle. Yksi worker ei tarjoa korkeaa käytettävyyttä. Julkinen worker-verkko ei tarkoita, että sovellusportit saa avata internetiin; Kubernetes-API:n IP-suodatin ei suojaa NodePort-portteja.

## Tarkistukset

Projektin juuresta:

```sh
.tools/terraform/1.17.2/terraform -chdir=infra/terraform init
.tools/terraform/1.17.2/terraform -chdir=infra/terraform validate
.tools/terraform/1.17.2/terraform -chdir=infra/terraform test
```

Mock-testit käyttävät synteettisiä arvoja eivätkä osoita pilviresurssien toimivuutta. Oikea plan tarvitsee paikalliset asetukset ja rajatut UpCloud API -tunnukset. Älä tallenna tunnuksia lähdekoodiin tai tulosta debug-lokeja.

`tools/review-infra-plan.mjs` muodostaa suunnitelman ja rajatun yhteenvedon. Tarkista todellinen resurssi-, sijainti- ja kustannusmuutos ennen applyta. Älä uusi vanhaa plania muuttuneeseen ympäristöön.

## State ja resurssien elinkaari

State, planit, tfvars ja kubeconfig ovat yksityisiä ja Gitistä ohitettuja. Pidä eri Terraform-juurten statet erillään ja turvaa niiden varmuuskopiot. Kubeconfigia ei haeta Terraform-outputiksi. UKS:n hallitsema reititinkiinnitys jätetään palvelun omistukseen täsmällisellä ignore_changes-säännöllä.

Pilviresurssit laskuttavat myös käyttötaukojen aikana. Varmista ajantasaiset hinnat ja kiintiöt palveluntarjoajalta. Tuhoava plan pitää tarkistaa erikseen; klusterin purku voi katkaista sovelluksen ja jättää erikseen hallittuja rekisteri-, LB- tai levyresursseja. Tarkista resurssit hallintapaneelista purun jälkeen. Tämä ohje ei suorita purkua.
