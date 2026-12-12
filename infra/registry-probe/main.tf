locals {
  labels = {
    app        = "registry-probe"
    project    = "sensor-hub"
    managed_by = "terraform"
  }
}

resource "kubernetes_namespace_v1" "probe" {
  metadata {
    name = var.namespace
    labels = merge(local.labels, {
      "pod-security.kubernetes.io/enforce"         = "restricted"
      "pod-security.kubernetes.io/enforce-version" = "v1.35"
    })
  }
}

resource "kubernetes_secret_v1" "pull" {
  metadata {
    name      = "registry-pull"
    namespace = kubernetes_namespace_v1.probe.metadata[0].name
    labels    = local.labels
  }

  type = "kubernetes.io/dockerconfigjson"
  data_wo = {
    ".dockerconfigjson" = jsonencode({
      auths = {
        (var.registry_host) = {
          auth = base64encode("k8s-puller:${var.registry_password}")
        }
      }
    })
  }
  data_wo_revision = var.pull_secret_revision
}

resource "kubernetes_job_v1" "probe" {
  metadata {
    name      = "registry-probe"
    namespace = kubernetes_namespace_v1.probe.metadata[0].name
    labels    = local.labels
  }

  spec {
    completions             = 1
    parallelism             = 1
    backoff_limit           = 0
    active_deadline_seconds = 180

    template {
      metadata {
        labels = local.labels
      }
      spec {
        restart_policy                  = "Never"
        automount_service_account_token = false
        enable_service_links            = false
        node_selector = {
          "kubernetes.io/arch" = "amd64"
          "kubernetes.io/os"   = "linux"
        }

        image_pull_secrets {
          name = kubernetes_secret_v1.pull.metadata[0].name
        }

        security_context {
          run_as_non_root = true
          run_as_user     = 1000
          run_as_group    = 1000
          seccomp_profile {
            type = "RuntimeDefault"
          }
        }

        container {
          name              = "probe"
          image             = "${var.registry_host}/registry-probe@${var.image_digest}"
          image_pull_policy = "Always"

          resources {
            requests = { cpu = "25m", memory = "32Mi" }
            limits   = { cpu = "100m", memory = "128Mi" }
          }

          security_context {
            # Explicitly set this at container level; false overrides the Pod setting.
            run_as_non_root            = true
            allow_privilege_escalation = false
            read_only_root_filesystem  = true
            capabilities {
              drop = ["ALL"]
            }
          }
        }
      }
    }
  }

  wait_for_completion = true
  timeouts {
    create = "4m"
    delete = "2m"
  }
}
