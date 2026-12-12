variable "zone" {
  description = "Helsingin tai Lontoon sijainti. Tarkista tilin ja kokeilun luontioikeus ennen applyta."
  type        = string
  default     = "fi-hel2"

  validation {
    condition     = contains(["fi-hel1", "fi-hel2", "uk-lon1"], var.zone)
    error_message = "Valitse fi-hel1, fi-hel2 tai uk-lon1 ja varmista tilikohtainen luontioikeus."
  }
}

variable "name_prefix" {
  description = "Ympäristön nimien yhteinen, tilillä yksilöllinen alkuosa."
  type        = string
  default     = "sensor-hub-learning"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,31}$", var.name_prefix))
    error_message = "Käytä 3–32 pientä ASCII-kirjainta, numeroa tai yhdysmerkkiä; aloita kirjaimella."
  }
}

variable "worker_plan" {
  description = "Ensimmäiseen kokeiluun 4 GiB; pienempi koko vasta resurssitarpeen mittaamisen jälkeen."
  type        = string
  default     = "STARTER-2xCPU-4GB"

  validation {
    condition     = contains(["STARTER-1xCPU-2GB", "STARTER-2xCPU-2GB", "STARTER-2xCPU-4GB"], var.worker_plan)
    error_message = "Tässä oppimisympäristössä sallitaan vain kolme dokumentoitua Starter-kokoa."
  }
}

variable "worker_count" {
  description = "Aluksi yksi worker; kaksi vain erikseen hyväksyttyihin trialin häiriöharjoituksiin."
  type        = number
  default     = 1

  validation {
    condition     = contains([1, 2], var.worker_count)
    error_message = "Workerien määrän tulee olla 1 tai 2."
  }
}

variable "kubernetes_version" {
  description = "API:sta ennen luontia vahvistettava minor-versio. 1.35 sopii nykyisen kubectl 1.34:n ±1-minor-rajaan."
  type        = string
  default     = "1.35"

  validation {
    condition     = can(regex("^1\\.(34|35)$", var.kubernetes_version))
    error_message = "Valitse tässä vaiheessa 1.34 tai 1.35; päivitä työkalu-/versiosuunnitelma ennen uudempaa versiota."
  }
}

variable "network_cidr" {
  description = "Kuvitteellinen oletus, ei kotiverkon osoite. Tarkista päällekkäisyydet omiin VPN-/LAN-verkkoihin."
  type        = string
  default     = "172.20.50.0/24"

  validation {
    condition = can(cidrnetmask(var.network_cidr)) && can(regex(
      "^172\\.(2[0-9]|30)\\.[0-9]{1,3}\\.0/24$", var.network_cidr
    ))
    error_message = "Käytä /24-verkkoa alueelta 172.20–172.30; muut alueet vaativat verkkoarvion päivityksen."
  }
}

variable "api_allowed_cidrs" {
  description = "Omat julkiset IPv4-osoitteet CIDR-muodossa, tavallisesti yksi /32. Ei henkilökohtaisia osoitteita Gitiin."
  type        = set(string)
  sensitive   = true

  validation {
    condition = length(var.api_allowed_cidrs) >= 1 && length(var.api_allowed_cidrs) <= 4 && alltrue([
      for cidr in var.api_allowed_cidrs : can(cidrnetmask(cidr)) &&
      try(tonumber(split("/", cidr)[1]) >= 24 && tonumber(split("/", cidr)[1]) <= 32, false) &&
      !can(regex("^(0\\.|10\\.|127\\.|169\\.254\\.|172\\.(1[6-9]|2[0-9]|3[01])\\.|192\\.168\\.|(22[4-9]|2[3-5][0-9])\\.)", cidr))
    ])
    error_message = "Anna 1–4 julkista IPv4-CIDR:iä /24–/32. Älä avaa API:a koko internetiin tai käytä LAN-osoitetta."
  }
}
