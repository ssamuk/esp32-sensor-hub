# No UpCloud API calls: the provider is mocked. Real plan remains a separate gate.
mock_provider "upcloud" {}

variables {
  api_allowed_cidrs = ["203.0.113.10/32"]
}

run "learning_defaults" {
  command = plan

  assert {
    condition     = upcloud_kubernetes_cluster.learning.plan == "dev-md" && !upcloud_kubernetes_cluster.learning.fetch_kubeconfig
    error_message = "Development-klusteri ei saa hakea kubeconfigia stateen."
  }

  assert {
    condition     = upcloud_kubernetes_node_group.workers.node_count == 1 && upcloud_kubernetes_node_group.workers.plan == "STARTER-2xCPU-4GB"
    error_message = "Ensimmäinen oppimiskokoonpano on yksi 4 GiB:n worker."
  }
}

run "reject_open_api" {
  command = plan
  variables {
    api_allowed_cidrs = ["0.0.0.0/0"]
  }
  expect_failures = [var.api_allowed_cidrs]
}

run "trial_london" {
  command = plan
  variables {
    zone = "uk-lon1"
  }
  assert {
    condition     = upcloud_network.cluster.zone == "uk-lon1" && upcloud_kubernetes_cluster.learning.zone == "uk-lon1"
    error_message = "Verkon ja klusterin pitää käyttää samaa Lontoon sijaintia."
  }
}

run "reject_empty_allowlist" {
  command = plan
  variables {
    api_allowed_cidrs = []
  }
  expect_failures = [var.api_allowed_cidrs]
}

run "reject_overlapping_network" {
  command = plan
  variables {
    network_cidr = "172.31.240.0/24"
  }
  expect_failures = [var.network_cidr]
}

run "reject_unbudgeted_scale" {
  command = plan
  variables {
    worker_count = 3
  }
  expect_failures = [var.worker_count]
}
