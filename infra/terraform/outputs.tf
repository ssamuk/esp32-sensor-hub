output "cluster_id" {
  description = "Klusterin tunniste; ei yhteystietoja tai kubeconfigia."
  value       = upcloud_kubernetes_cluster.learning.id
}

output "network_id" {
  description = "Klusterin yksityisverkon tunniste."
  value       = upcloud_network.cluster.id
}

output "configuration" {
  description = "Ei-salainen konfiguraatioyhteenveto. Ei kustannuskatto tai kapasiteettilupaus."
  value = {
    zone               = var.zone
    control_plane_plan = "dev-md"
    kubernetes_version = var.kubernetes_version
    worker_plan        = var.worker_plan
    worker_count       = var.worker_count
    private_workers    = false
  }
}
