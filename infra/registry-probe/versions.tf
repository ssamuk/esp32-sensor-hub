terraform {
  required_version = ">= 1.17.2, < 1.18.0"

  required_providers {
    kubernetes = {
      source  = "hashicorp/kubernetes"
      version = "= 3.2.1"
    }
  }
}

# Use this project's separate London kubeconfig, never the default global context.
provider "kubernetes" {
  config_path = "${path.module}/../../.kube/london.yaml"
}
