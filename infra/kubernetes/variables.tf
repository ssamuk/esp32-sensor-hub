variable "api_image" {
  type = string
  validation {
    condition     = can(regex("^[a-z0-9.-]+\\.upcloudcr\\.com/[a-z0-9/_-]+@sha256:[a-f0-9]{64}$", var.api_image))
    error_message = "API-imagen tulee olla UpCloud Registryssä digestillä lukittu image."
  }
}
variable "web_image" {
  type = string
  validation {
    condition     = can(regex("^[a-z0-9.-]+\\.upcloudcr\\.com/[a-z0-9/_-]+@sha256:[a-f0-9]{64}$", var.web_image))
    error_message = "Web-imagen tulee olla UpCloud Registryssä digestillä lukittu image."
  }
}
variable "postgres_image" {
  type = string
  validation {
    condition     = can(regex("^postgres:17-bookworm@sha256:[a-f0-9]{64}$", var.postgres_image))
    error_message = "Lukitse PostgreSQL 17 bookworm manifest-digestillä ennen plania."
  }
}
variable "registry_host" {
  type      = string
  sensitive = true
  validation {
    condition     = can(regex("^[a-z0-9-]+\\.upcloudcr\\.com$", var.registry_host))
    error_message = "Anna pelkkä rekisterin upcloudcr.com-palvelinnimi."
  }
}
variable "registry_password" {
  type      = string
  sensitive = true
  ephemeral = true
  validation {
    condition     = length(var.registry_password) > 0
    error_message = "Read-käyttäjän salasana tarvitaan vain paikalliseen syötteeseen."
  }
}
variable "database_password" {
  type      = string
  sensitive = true
  ephemeral = true
  validation {
    condition     = can(regex("^[a-f0-9]{64}$", var.database_password))
    error_message = "Käytä satunnaista 32 tavun hex-salasanaa; ei nykyisen paikallisen kannan salasanaa."
  }
}
variable "device_key" {
  type      = string
  sensitive = true
  ephemeral = true
  validation {
    condition     = length(trimspace(var.device_key)) > 0
    error_message = "Syötä olemassa oleva laiteavain yksityisesti, älä vaihda firmwarea tämän vuoksi."
  }
}
variable "login_username" {
  type    = string
  default = "operator"
  validation {
    condition     = can(regex("^[A-Za-z0-9_-]{1,64}$", var.login_username))
    error_message = "Käyttäjätunnuksessa sallitaan 1–64 ASCII-kirjainta, numeroa, alaviivaa tai yhdysmerkkiä."
  }
}
variable "login_password_hash" {
  type      = string
  sensitive = true
  ephemeral = true
  validation {
    condition     = can(regex("^scrypt\\$[a-f0-9]{32}\\$[a-f0-9]{128}$", var.login_password_hash))
    error_message = "Syötä projektin salasanatyökalulla luotu scrypt-tiiviste, ei salasanaa."
  }
}
variable "secret_revision" {
  type    = number
  default = 1
  validation {
    condition     = var.secret_revision >= 1 && floor(var.secret_revision) == var.secret_revision
    error_message = "Secretin revision on positiivinen kokonaisluku; kasvata arvoa vain hallitussa päivityksessä."
  }
}
variable "expose_public" {
  description = "False oletuksena. True luo maksullisen Development LB:n vain erikseen hyväksytyllä planilla."
  type        = bool
  default     = false
}
variable "public_network_controls_verified" {
  description = "Vahvistetaan ennen julkista plania: LB:n backend-lähdeverkko ja workerin julkisten NodePortien esto. Ei toteuta palomuuria."
  type        = bool
  default     = false
}
variable "lb_backend_cidr" {
  description = "LB:n saman sijainnin SDN-verkon CIDR; tarkista paikallisesti M5:n verkosta, ei julkista IP:tä."
  type        = string
  default     = "172.20.50.0/24"
  validation {
    condition     = can(cidrnetmask(var.lb_backend_cidr)) && try(tonumber(split("/", var.lb_backend_cidr)[1]) >= 24, false)
    error_message = "Rajaa LB:n yksityinen backend-verkko vähintään /24-tarkkuuteen."
  }
}

variable "dns_egress_cidrs" {
  description = "Podin resolv.confista paikallisesti vahvistetut DNS-palvelimet; vain tarkat /32 tai /128, ei yleistä egress-avausta."
  type        = set(string)
  sensitive   = true
  validation {
    condition = length(var.dns_egress_cidrs) >= 1 && length(var.dns_egress_cidrs) <= 3 && alltrue([
      for cidr in var.dns_egress_cidrs : can(cidrhost(cidr, 0)) &&
      (strcontains(cidr, ":") ? endswith(cidr, "/128") : endswith(cidr, "/32"))
    ])
    error_message = "Anna 1–3 todellista DNS-palvelimen tarkkaa /32- tai /128-osoitetta paikallisesta podin asetuksesta."
  }
}

variable "dns_backend_selectors" {
  description = "Ciliumin todellisista DNS-backend-identiteeteistä paikallisesti poimitut namespace/pod-valitsimet."
  type = list(object({
    namespace  = string
    pod_labels = map(string)
  }))
  sensitive = true
  validation {
    condition = length(var.dns_backend_selectors) >= 1 && length(var.dns_backend_selectors) <= 3 && alltrue([
      for selector in var.dns_backend_selectors : can(regex("^[a-z0-9][a-z0-9-]{0,62}$", selector.namespace)) &&
      length(selector.pod_labels) >= 1 && length(selector.pod_labels) <= 3 && alltrue([
        for key, value in selector.pod_labels : contains(["k8s-app", "app.kubernetes.io/name", "app"], key) &&
        can(regex("^[A-Za-z0-9_.-]{1,63}$", value)) && can(regex("dns", lower(value)))
      ])
    ])
    error_message = "DNS-backend vaatii 1–3 täsmällistä namespace- ja DNS-podivalitsinta; tyhjä tai yleinen valitsin ei kelpaa."
  }
}
