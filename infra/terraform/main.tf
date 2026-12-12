locals {
  labels = {
    project     = "sensor-hub"
    environment = "learning"
    managed_by  = "terraform"
  }
}

resource "upcloud_network" "cluster" {
  name   = "${var.name_prefix}-network"
  zone   = var.zone
  labels = local.labels

  ip_network {
    address = var.network_cidr
    dhcp    = true
    family  = "IPv4"
  }

  # UKS attaches its managed router; do not detach it on the next plan.
  lifecycle {
    ignore_changes = [router]
  }
}

resource "upcloud_kubernetes_cluster" "learning" {
  name                    = "${var.name_prefix}-cluster"
  zone                    = var.zone
  network                 = upcloud_network.cluster.id
  plan                    = "dev-md"
  version                 = var.kubernetes_version
  control_plane_ip_filter = var.api_allowed_cidrs
  private_node_groups     = false
  fetch_kubeconfig        = false
  storage_encryption      = "data-at-rest"
  upgrade_strategy_type   = "manual"
  labels                  = local.labels
}

resource "upcloud_kubernetes_node_group" "workers" {
  cluster            = upcloud_kubernetes_cluster.learning.id
  name               = "workers"
  plan               = var.worker_plan
  node_count         = var.worker_count
  anti_affinity      = true
  storage_encryption = "data-at-rest"
  labels             = local.labels
}
