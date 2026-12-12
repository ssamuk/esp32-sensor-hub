mock_provider "kubernetes" {
  mock_data "kubernetes_service_v1" {
    defaults = {
      status = [{ load_balancer = [{ ingress = [{ hostname = "lb-synthetic.example.invalid", ip = "" }] }] }]
    }
  }
}
variables {
  # Tests must not inherit the user's live public-mode flags from terraform.tfvars.
  expose_public                    = false
  public_network_controls_verified = false
  dns_backend_selectors            = [{ namespace = "example-dns", pod_labels = { "k8s-app" = "kube-dns" } }]
  dns_egress_cidrs                 = ["192.0.2.53/32"]
  api_image                        = "example-00000000.upcloudcr.com/api@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  web_image                        = "example-00000000.upcloudcr.com/web@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  postgres_image                   = "postgres:17-bookworm@sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
  registry_host                    = "example-00000000.upcloudcr.com"
  registry_password                = "synthetic-only"
  database_password                = "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"
  device_key                       = "test-device-key-only"
  login_password_hash              = "scrypt$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa$bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
}
run "internal_by_default" {
  command = plan
  assert {
    condition     = kubernetes_service_v1.web.spec[0].type == "ClusterIP" && kubernetes_service_v1.api.spec[0].type == "ClusterIP"
    error_message = "Sisäinen valmistelu ei saa luoda julkista palvelua tai LB:tä."
  }
  assert {
    condition     = kubernetes_persistent_volume_claim_v1.database.spec[0].resources[0].requests.storage == "20Gi" && kubernetes_storage_class_v1.database.reclaim_policy == "Retain"
    error_message = "Tietokanta tarvitsee erillisen säilytettävän levyn."
  }
  assert {
    condition     = kubernetes_job_v1.migrate.wait_for_completion && kubernetes_job_v1.migrate.spec[0].backoff_limit == 0
    error_message = "Migraation pitää onnistua ennen API-päivitystä."
  }
  assert {
    condition = length(kubernetes_network_policy_v1.dns.spec[0].egress[0].ports) == 2 && alltrue([
      for port in kubernetes_network_policy_v1.dns.spec[0].egress[0].ports : port.port == "53"
    ])
    error_message = "DNS-sallinta saa avata vain UDP/TCP-portin 53."
  }
  assert {
    condition = anytrue([
      for peer in kubernetes_network_policy_v1.dns.spec[0].egress[0].to :
      try(peer.namespace_selector[0].match_labels["kubernetes.io/metadata.name"] == "example-dns" &&
      peer.pod_selector[0].match_labels["k8s-app"] == "kube-dns", false)
    ])
    error_message = "DNS-säännön pitää yhdistää backendin tarkka namespace ja podimerkintä samaan kohteeseen."
  }
  # Provider 3.2.1 declares replicas as String, not Number.
  assert {
    condition     = alltrue([for deployment in kubernetes_deployment_v1.app : deployment.spec[0].replicas == "1"])
    error_message = "API:n ja webin replikoiden määrän tulee olla merkkijono 1 providerin skeeman mukaan."
  }
  assert {
    condition     = alltrue([for deployment in kubernetes_deployment_v1.app : deployment.spec[0].template[0].spec[0].automount_service_account_token == false])
    error_message = "API- ja web-podit eivät saa automaattisesti palvelutilin API-tokenia."
  }
  assert {
    condition = alltrue([for deployment in kubernetes_deployment_v1.app :
      deployment.spec[0].template[0].spec[0].container[0].security_context[0].run_as_non_root == true &&
      deployment.spec[0].template[0].spec[0].container[0].security_context[0].allow_privilege_escalation == false
    ])
    error_message = "API:n ja webin konttien tulee käyttää non-root-tilaa ilman oikeuksien korotusta."
  }
}
run "reject_public_without_network_review" {
  command = plan
  variables { expose_public = true }
  expect_failures = [kubernetes_service_v1.web]
}
run "public_https_candidate" {
  command = plan
  variables {
    expose_public                    = true
    public_network_controls_verified = true
  }
  assert {
    condition     = kubernetes_service_v1.web.spec[0].type == "LoadBalancer" && kubernetes_service_v1.web.spec[0].port[0].port == 443 && kubernetes_service_v1.web.spec[0].port[0].target_port == "8080"
    error_message = "Julkinen palvelu käyttää vain HTTPS-porttia ja sisäistä HTTP-backendiä."
  }
  assert {
    condition     = jsondecode(kubernetes_service_v1.web.metadata[0].annotations["service.beta.kubernetes.io/upcloud-load-balancer-config"]).plan == "development" && jsondecode(kubernetes_service_v1.web.metadata[0].annotations["service.beta.kubernetes.io/upcloud-load-balancer-config"]).frontends[0].tls_configs[0].name == "needs-certificate"
    error_message = "CCM-konfiguraation tulee valita Development ja automaattinen TLS-varmenne."
  }
  assert {
    condition     = kubernetes_service_v1.api.spec[0].type == "ClusterIP" && kubernetes_service_v1.postgres.spec[0].cluster_ip == "None"
    error_message = "API ja PostgreSQL eivät saa erillistä julkista palvelua."
  }
}
run "web_uses_verified_resolvers" {
  command = plan
  variables { dns_egress_cidrs = ["2001:db8::53/128", "192.0.2.53/32"] }
  assert {
    condition     = strcontains(kubernetes_config_map_v1.web.data["default.conf"], "resolver 192.0.2.53 [2001:db8::53] valid=10s ipv6=off;") && !strcontains(kubernetes_config_map_v1.web.data["default.conf"], "kube-dns.kube-system.svc.cluster.local")
    error_message = "Nginxin tulee käyttää vahvistettuja resolveriosoitteita IPv6-hakasulkuineen."
  }
  assert {
    condition     = kubernetes_deployment_v1.app["web"].spec[0].template[0].metadata[0].annotations["config-checksum"] == sha256(kubernetes_config_map_v1.web.data["default.conf"]) && kubernetes_deployment_v1.app["api"].spec[0].template[0].metadata[0].annotations["config-checksum"] == sha256(file("../../docker/nginx.public.conf"))
    error_message = "Webin checksum seuraa renderöityä konfiguraatiota; API:n checksum säilyy ennallaan."
  }
}
run "reject_mutable_image" {
  command = plan
  variables { api_image = "example-00000000.upcloudcr.com/api:latest" }
  expect_failures = [var.api_image]
}
run "reject_plain_password" {
  command = plan
  variables { login_password_hash = "synthetic-plain-password" }
  expect_failures = [var.login_password_hash]
}
run "reject_open_backend_network" {
  command = plan
  variables { lb_backend_cidr = "0.0.0.0/0" }
  expect_failures = [var.lb_backend_cidr]
}

run "reject_broad_dns_egress" {
  command = plan
  variables { dns_egress_cidrs = ["192.0.2.0/24"] }
  expect_failures = [var.dns_egress_cidrs]
}

run "reject_empty_dns_backend_selector" {
  command = plan
  variables { dns_backend_selectors = [{ namespace = "example-dns", pod_labels = {} }] }
  expect_failures = [var.dns_backend_selectors]
}
