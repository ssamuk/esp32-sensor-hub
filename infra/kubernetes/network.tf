resource "kubernetes_network_policy_v1" "default_deny" {
  metadata {
    name      = "default-deny"
    namespace = kubernetes_namespace_v1.app.metadata[0].name
  }
  spec {
    pod_selector {}
    policy_types = ["Ingress", "Egress"]
  }
}
resource "kubernetes_network_policy_v1" "dns" {
  metadata {
    name      = "dns"
    namespace = kubernetes_namespace_v1.app.metadata[0].name
  }
  spec {
    pod_selector {}
    policy_types = ["Egress"]
    egress {
      dynamic "to" {
        # Only the iteration keys lose sensitivity; addresses remain sensitive values.
        for_each = nonsensitive(toset([for index in range(length(var.dns_egress_cidrs)) : tostring(index)]))
        content {
          ip_block { cidr = tolist(var.dns_egress_cidrs)[tonumber(to.value)] }
        }
      }
      dynamic "to" {
        # Service DNAT selects the backend's pod identity, not the resolver VIP.
        for_each = nonsensitive(toset([for index in range(length(var.dns_backend_selectors)) : tostring(index)]))
        content {
          namespace_selector {
            match_labels = { "kubernetes.io/metadata.name" = var.dns_backend_selectors[tonumber(to.value)].namespace }
          }
          pod_selector {
            match_labels = var.dns_backend_selectors[tonumber(to.value)].pod_labels
          }
        }
      }
      ports {
        port     = "53"
        protocol = "UDP"
      }
      ports {
        port     = "53"
        protocol = "TCP"
      }
    }
  }
}
resource "kubernetes_network_policy_v1" "database" {
  metadata {
    name      = "database-ingress"
    namespace = kubernetes_namespace_v1.app.metadata[0].name
  }
  spec {
    pod_selector { match_labels = { app = "postgres" } }
    policy_types = ["Ingress"]
    ingress {
      from {
        pod_selector {
          match_expressions {
            key      = "app"
            operator = "In"
            values   = ["api", "migrate"]
          }
        }
      }
      ports {
        port     = "5432"
        protocol = "TCP"
      }
    }
  }
  depends_on = [kubernetes_network_policy_v1.default_deny]
}
resource "kubernetes_network_policy_v1" "database_clients" {
  metadata {
    name      = "database-egress"
    namespace = kubernetes_namespace_v1.app.metadata[0].name
  }
  spec {
    pod_selector {
      match_expressions {
        key      = "app"
        operator = "In"
        values   = ["api", "migrate"]
      }
    }
    policy_types = ["Egress"]
    egress {
      to {
        pod_selector { match_labels = { app = "postgres" } }
      }
      ports {
        port     = "5432"
        protocol = "TCP"
      }
    }
  }
}
resource "kubernetes_network_policy_v1" "api" {
  metadata {
    name      = "api-ingress"
    namespace = kubernetes_namespace_v1.app.metadata[0].name
  }
  spec {
    pod_selector { match_labels = { app = "api" } }
    policy_types = ["Ingress"]
    ingress {
      from {
        pod_selector { match_labels = { app = "web" } }
      }
      ports {
        port     = "3000"
        protocol = "TCP"
      }
    }
  }
}
resource "kubernetes_network_policy_v1" "web" {
  metadata {
    name      = "web"
    namespace = kubernetes_namespace_v1.app.metadata[0].name
  }
  spec {
    pod_selector { match_labels = { app = "web" } }
    policy_types = ["Ingress", "Egress"]
    ingress {
      from {
        ip_block { cidr = var.lb_backend_cidr }
      }
      ports {
        port     = "8080"
        protocol = "TCP"
      }
    }
    egress {
      to {
        pod_selector { match_labels = { app = "api" } }
      }
      ports {
        port     = "3000"
        protocol = "TCP"
      }
    }
  }
}
