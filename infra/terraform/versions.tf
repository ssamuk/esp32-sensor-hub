terraform {
  required_version = ">= 1.17.2, < 1.18.0"

  required_providers {
    upcloud = {
      source  = "UpCloudLtd/upcloud"
      version = "= 5.49.1"
    }
  }
}

# Authentication is read from UPCLOUD_TOKEN, or UPCLOUD_USERNAME/UPCLOUD_PASSWORD.
# No credentials or kubeconfig are passed through Terraform variables or outputs.
provider "upcloud" {}
