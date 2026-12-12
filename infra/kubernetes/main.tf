locals {
  namespace = "sensor-hub"
  labels    = { project = "sensor-hub", managed_by = "terraform" }
  origin    = var.expose_public ? "https://${data.kubernetes_service_v1.public_web[0].status[0].load_balancer[0].ingress[0].hostname}" : "https://setup.invalid"
  # Use verified pod resolvers directly: resolving a DNS server hostname at nginx
  # startup otherwise depends on a Service name this cluster does not provide.
  web_config_source = file("${path.module}/../../docker/nginx.public.conf")
  web_resolvers = join(" ", [for cidr in sort(tolist(var.dns_egress_cidrs)) :
    strcontains(cidr, ":") ? "[${cidrhost(cidr, 0)}]" : cidrhost(cidr, 0)
  ])
  web_config = replace(local.web_config_source, "resolver kube-dns.kube-system.svc.cluster.local ", "resolver ${local.web_resolvers} ")
}
resource "kubernetes_namespace_v1" "app" {
  metadata {
    name = local.namespace
    labels = merge(local.labels, {
      "pod-security.kubernetes.io/enforce"         = "restricted"
      "pod-security.kubernetes.io/enforce-version" = "v1.35"
    })
  }
  lifecycle { prevent_destroy = true }
}
resource "kubernetes_secret_v1" "pull" {
  metadata {
    name      = "registry-pull"
    namespace = kubernetes_namespace_v1.app.metadata[0].name
  }
  type = "kubernetes.io/dockerconfigjson"
  data_wo = { ".dockerconfigjson" = jsonencode({ auths = {
    (var.registry_host) = { auth = base64encode("k8s-puller:${var.registry_password}") }
  } }) }
  data_wo_revision = var.secret_revision
}
resource "kubernetes_secret_v1" "app" {
  metadata {
    name      = "app-settings"
    namespace = kubernetes_namespace_v1.app.metadata[0].name
  }
  data_wo = {
    POSTGRES_PASSWORD   = var.database_password
    DATABASE_URL        = "postgresql://upcloud:${var.database_password}@postgres:5432/upcloud"
    DEVICE_KEY          = var.device_key
    LOGIN_PASSWORD_HASH = var.login_password_hash
  }
  data_wo_revision = var.secret_revision
}
resource "kubernetes_storage_class_v1" "database" {
  metadata { name = "sensor-hub-standard-retain" }
  storage_provisioner    = "storage.csi.upcloud.com"
  reclaim_policy         = "Retain"
  volume_binding_mode    = "WaitForFirstConsumer"
  allow_volume_expansion = true
  parameters             = { tier = "standard" }
  lifecycle { prevent_destroy = true }
}
resource "kubernetes_persistent_volume_claim_v1" "database" {
  metadata {
    name      = "postgres-data"
    namespace = kubernetes_namespace_v1.app.metadata[0].name
  }
  spec {
    access_modes       = ["ReadWriteOnce"]
    storage_class_name = kubernetes_storage_class_v1.database.metadata[0].name
    resources { requests = { storage = "20Gi" } }
  }
  wait_until_bound = false
  lifecycle { prevent_destroy = true }
}
resource "kubernetes_service_v1" "postgres" {
  metadata {
    name      = "postgres"
    namespace = kubernetes_namespace_v1.app.metadata[0].name
  }
  spec {
    cluster_ip = "None"
    selector   = { app = "postgres" }
    port {
      port        = 5432
      target_port = 5432
    }
  }
}
resource "kubernetes_stateful_set_v1" "postgres" {
  metadata {
    name      = "postgres"
    namespace = kubernetes_namespace_v1.app.metadata[0].name
    labels    = local.labels
  }
  spec {
    service_name = kubernetes_service_v1.postgres.metadata[0].name
    replicas     = 1
    selector { match_labels = { app = "postgres" } }
    template {
      metadata { labels = { app = "postgres" } }
      spec {
        automount_service_account_token = false
        enable_service_links            = false
        node_selector                   = { "kubernetes.io/arch" = "amd64", "kubernetes.io/os" = "linux" }
        security_context {
          run_as_non_root = true
          run_as_user     = 999
          run_as_group    = 999
          fs_group        = 999
          seccomp_profile { type = "RuntimeDefault" }
        }
        container {
          name              = "postgres"
          image             = var.postgres_image
          image_pull_policy = "IfNotPresent"
          env {
            name  = "PGDATA"
            value = "/var/lib/postgresql/data/pgdata"
          }
          env {
            name  = "POSTGRES_USER"
            value = "upcloud"
          }
          env {
            name  = "POSTGRES_DB"
            value = "upcloud"
          }
          env {
            name = "POSTGRES_PASSWORD"
            value_from {
              secret_key_ref {
                name = kubernetes_secret_v1.app.metadata[0].name
                key  = "POSTGRES_PASSWORD"
              }
            }
          }
          env {
            name  = "TZ"
            value = "UTC"
          }
          resources {
            requests = { cpu = "250m", memory = "512Mi" }
            limits   = { cpu = "1000m", memory = "1024Mi" }
          }
          security_context {
            run_as_non_root            = true
            allow_privilege_escalation = false
            read_only_root_filesystem  = true
            capabilities { drop = ["ALL"] }
          }
          volume_mount {
            name       = "data"
            mount_path = "/var/lib/postgresql/data"
          }
          volume_mount {
            name       = "run"
            mount_path = "/var/run/postgresql"
          }
          volume_mount {
            name       = "tmp"
            mount_path = "/tmp"
          }
          readiness_probe {
            exec { command = ["pg_isready", "-U", "upcloud", "-d", "upcloud"] }
            period_seconds = 5
          }
          startup_probe {
            exec { command = ["pg_isready", "-U", "upcloud", "-d", "upcloud"] }
            period_seconds    = 5
            failure_threshold = 60
          }
        }
        volume {
          name = "data"
          persistent_volume_claim { claim_name = kubernetes_persistent_volume_claim_v1.database.metadata[0].name }
        }
        volume {
          name = "run"
          empty_dir { size_limit = "16Mi" }
        }
        volume {
          name = "tmp"
          empty_dir { size_limit = "16Mi" }
        }
      }
    }
  }
  depends_on = [kubernetes_network_policy_v1.database]
}
resource "kubernetes_job_v1" "migrate" {
  metadata {
    name      = "migrate-${substr(sha256(var.api_image), 0, 12)}"
    namespace = kubernetes_namespace_v1.app.metadata[0].name
  }
  spec {
    completions             = 1
    backoff_limit           = 0
    active_deadline_seconds = 180
    template {
      metadata { labels = { app = "migrate" } }
      spec {
        restart_policy                  = "Never"
        automount_service_account_token = false
        enable_service_links            = false
        node_selector                   = { "kubernetes.io/arch" = "amd64", "kubernetes.io/os" = "linux" }
        image_pull_secrets { name = kubernetes_secret_v1.pull.metadata[0].name }
        security_context {
          run_as_non_root = true
          run_as_user     = 1000
          run_as_group    = 1000
          seccomp_profile { type = "RuntimeDefault" }
        }
        container {
          name    = "migrate"
          image   = var.api_image
          command = ["node", "apps/api/dist/migrate-cli.js"]
          env {
            name = "DATABASE_URL"
            value_from {
              secret_key_ref {
                name = kubernetes_secret_v1.app.metadata[0].name
                key  = "DATABASE_URL"
              }
            }
          }
          resources {
            requests = { cpu = "100m", memory = "128Mi" }
            limits   = { cpu = "500m", memory = "256Mi" }
          }
          security_context {
            run_as_non_root            = true
            read_only_root_filesystem  = true
            allow_privilege_escalation = false
            capabilities { drop = ["ALL"] }
          }
        }
      }
    }
  }
  wait_for_completion = true
  timeouts { create = "5m" }
  depends_on = [kubernetes_stateful_set_v1.postgres, kubernetes_network_policy_v1.database_clients, kubernetes_network_policy_v1.dns]
}
resource "kubernetes_service_v1" "api" {
  metadata {
    name      = "api"
    namespace = kubernetes_namespace_v1.app.metadata[0].name
  }
  spec {
    selector = { app = "api" }
    port {
      port        = 3000
      target_port = 3000
    }
    type = "ClusterIP"
  }
}
resource "kubernetes_service_v1" "web" {
  metadata {
    name      = "web"
    namespace = kubernetes_namespace_v1.app.metadata[0].name
    annotations = var.expose_public ? {
      "service.beta.kubernetes.io/upcloud-load-balancer-config" = jsonencode({
        plan = "development"
        frontends = [{ name = "https", mode = "http", port = 443,
          tls_configs = [{ name = "needs-certificate" }]
        }]
        backends = [{ name = "https", properties = {
          health_check_type = "http", health_check_url = "/login.html", health_check_expected_status = 200
        } }]
      })
    } : {}
  }
  spec {
    selector = { app = "web" }
    type     = var.expose_public ? "LoadBalancer" : "ClusterIP"
    port {
      name        = "https"
      port        = 443
      target_port = 8080
    }
  }
  wait_for_load_balancer = var.expose_public
  lifecycle {
    # These are CCM-owned identity annotations, not desired LB configuration.
    # UpCloud explicitly requires retaining them during reconciliation.
    ignore_changes = [
      metadata[0].annotations["service.beta.kubernetes.io/upcloud-load-balancer-id"],
      metadata[0].annotations["service.beta.kubernetes.io/upcloud-load-balancer-name"],
    ]
    precondition {
      condition     = !var.expose_public || var.public_network_controls_verified
      error_message = "Julkinen Service vaatii erikseen varmennetut LB-verkkosäännöt ja NodePortien julkisen eston."
    }
  }
}
# A ClusterIP Service has no LB status yet. Read the resulting hostname only
# after the Service update and its wait_for_load_balancer have completed.
data "kubernetes_service_v1" "public_web" {
  count = var.expose_public ? 1 : 0
  metadata {
    name      = kubernetes_service_v1.web.metadata[0].name
    namespace = kubernetes_service_v1.web.metadata[0].namespace
  }
  depends_on = [kubernetes_service_v1.web]
  lifecycle {
    postcondition {
      condition     = try(length(trimspace(self.status[0].load_balancer[0].ingress[0].hostname)) > 0, false)
      error_message = "Julkinen origin vaatii valmistuneen kuormantasaajan hostnamen; bootstrap-osoitteeseen ei palata."
    }
  }
}
resource "kubernetes_config_map_v1" "web" {
  metadata {
    name      = "web-config"
    namespace = kubernetes_namespace_v1.app.metadata[0].name
  }
  data = { "default.conf" = local.web_config }
}
resource "kubernetes_deployment_v1" "app" {
  for_each = {
    api = { image = var.api_image, uid = 1000, port = 3000, probe_port = 3000, ready = "/health/ready", live = "/health/live", cpu = "100m", memory = "128Mi", cpu_limit = "500m", memory_limit = "256Mi" }
    web = { image = var.web_image, uid = 101, port = 8080, probe_port = 8081, ready = "/health/web", live = "/health/web", cpu = "25m", memory = "32Mi", cpu_limit = "200m", memory_limit = "64Mi" }
  }
  metadata {
    name      = each.key
    namespace = kubernetes_namespace_v1.app.metadata[0].name
  }
  spec {
    replicas = 1
    selector { match_labels = { app = each.key } }
    strategy {
      type = "RollingUpdate"
      rolling_update {
        max_surge       = "0"
        max_unavailable = "1"
      }
    }
    template {
      metadata {
        labels = { app = each.key }
        annotations = {
          # Preserve the API annotation to avoid an unrelated API rollout.
          "config-checksum" = sha256(each.key == "web" ? local.web_config : local.web_config_source)
          "secret-revision" = tostring(var.secret_revision)
        }
      }
      spec {
        automount_service_account_token  = false
        enable_service_links             = false
        node_selector                    = { "kubernetes.io/arch" = "amd64", "kubernetes.io/os" = "linux" }
        termination_grace_period_seconds = 15
        image_pull_secrets { name = kubernetes_secret_v1.pull.metadata[0].name }
        security_context {
          run_as_non_root = true
          run_as_user     = each.value.uid
          run_as_group    = each.value.uid
          fs_group        = each.value.uid
          seccomp_profile { type = "RuntimeDefault" }
        }
        container {
          name              = each.key
          image             = each.value.image
          image_pull_policy = "Always"
          resources {
            requests = { cpu = each.value.cpu, memory = each.value.memory }
            limits   = { cpu = each.value.cpu_limit, memory = each.value.memory_limit }
          }
          security_context {
            run_as_non_root            = true
            allow_privilege_escalation = false
            read_only_root_filesystem  = true
            capabilities { drop = ["ALL"] }
          }
          dynamic "env" {
            for_each = each.key == "api" ? {
              AUTH_MODE = "public", PUBLIC_ORIGIN = local.origin, LOGIN_USERNAME = var.login_username,
              HOST      = "0.0.0.0", PORT = "3000", STALE_AFTER_MS = "300000"
            } : {}
            content {
              name  = env.key
              value = env.value
            }
          }
          dynamic "env" {
            for_each = each.key == "api" ? toset(["DATABASE_URL", "DEVICE_KEY", "LOGIN_PASSWORD_HASH"]) : toset([])
            content {
              name = env.value
              value_from {
                secret_key_ref {
                  name = kubernetes_secret_v1.app.metadata[0].name
                  key  = env.value
                }
              }
            }
          }
          readiness_probe {
            http_get {
              path = each.value.ready
              port = each.value.probe_port
            }
            period_seconds  = 10
            timeout_seconds = 4
          }
          liveness_probe {
            http_get {
              path = each.value.live
              port = each.value.probe_port
            }
            period_seconds  = 15
            timeout_seconds = 4
          }
          startup_probe {
            http_get {
              path = each.value.live
              port = each.value.probe_port
            }
            period_seconds    = 5
            failure_threshold = 30
          }
          dynamic "volume_mount" {
            for_each = each.key == "web" ? [1] : []
            content {
              name       = "config"
              mount_path = "/etc/nginx/conf.d"
              read_only  = true
            }
          }
          dynamic "volume_mount" {
            for_each = each.key == "web" ? [1] : []
            content {
              name       = "tmp"
              mount_path = "/tmp"
            }
          }
        }
        dynamic "volume" {
          for_each = each.key == "web" ? [1] : []
          content {
            name = "config"
            config_map { name = kubernetes_config_map_v1.web.metadata[0].name }
          }
        }
        dynamic "volume" {
          for_each = each.key == "web" ? [1] : []
          content {
            name = "tmp"
            empty_dir { size_limit = "32Mi" }
          }
        }
      }
    }
  }
  depends_on = [kubernetes_job_v1.migrate, kubernetes_service_v1.api, kubernetes_network_policy_v1.web, kubernetes_network_policy_v1.api, kubernetes_network_policy_v1.dns]
}
