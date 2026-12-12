variable "registry_host" {
  description = "Rekisterin koko palvelinnimi ilman protokollaa. Aseta paikallisesti, ei Gitiin."
  type        = string
  sensitive   = true

  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9-]*\\.upcloudcr\\.com$", var.registry_host))
    error_message = "Anna UpCloud-rekisterin palvelinnimi ilman https://-alkua, polkua tai porttia."
  }
}

variable "registry_password" {
  description = "Vain Read-oikeuden k8s-puller-salasana. Syötä piilotetusti ympäristöön; ei stateen tai planiin."
  type        = string
  sensitive   = true
  ephemeral   = true

  validation {
    condition     = length(var.registry_password) > 0
    error_message = "Pull-salasana ei saa olla tyhjä."
  }
}

variable "pull_secret_revision" {
  description = "Nosta arvoa vain pull-salasanan tarkoituksellisessa kierrossa."
  type        = number
  default     = 1

  validation {
    condition     = var.pull_secret_revision >= 1 && floor(var.pull_secret_revision) == var.pull_secret_revision
    error_message = "Revision pitää olla positiivinen kokonaisluku."
  }
}

variable "namespace" {
  description = "Koe on rajattu vain tähän omaan nimiavaruuteen."
  type        = string
  default     = "sensor-hub-registry-probe"

  validation {
    condition     = var.namespace == "sensor-hub-registry-probe"
    error_message = "Kokeen nimiavaruuden pitää olla sensor-hub-registry-probe."
  }
}

variable "image_digest" {
  description = "Macilta pushatun synteettisen testimagen manifest-digest. Ei latest-tagia."
  type        = string
  default     = "sha256:7c8af48285fe622675882e2ffbb57d1d63d47df20e92c6241a2dea18cf5a0a92"

  validation {
    condition     = can(regex("^sha256:[a-f0-9]{64}$", var.image_digest))
    error_message = "Anna sha256:-alkuinen 64-merkkinen heksadesimaalidigest."
  }
}
