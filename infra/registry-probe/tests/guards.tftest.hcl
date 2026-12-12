# Synthetic values and a mock provider: no credentials or real Kubernetes API.
mock_provider "kubernetes" {}

variables {
  registry_host     = "example-00000000.upcloudcr.com"
  registry_password = "synthetic-only"
}

run "bounded_probe" {
  command = plan

  assert {
    condition     = kubernetes_namespace_v1.probe.metadata[0].name == "sensor-hub-registry-probe"
    error_message = "Testi ei saa käyttää sovelluksen tai järjestelmän nimiavaruutta."
  }
  assert {
    condition     = kubernetes_job_v1.probe.spec[0].completions == 1 && kubernetes_job_v1.probe.spec[0].backoff_limit == 0 && kubernetes_job_v1.probe.spec[0].active_deadline_seconds == 180
    error_message = "Kokeen pitää olla yksi rajattu ajo ilman Job-uusintoja."
  }
  assert {
    condition     = kubernetes_job_v1.probe.spec[0].template[0].spec[0].automount_service_account_token == false && kubernetes_secret_v1.pull.type == "kubernetes.io/dockerconfigjson"
    error_message = "Kontti ei tarvitse API-tokenia; erillinen pull-secret vaaditaan."
  }
  assert {
    condition     = kubernetes_job_v1.probe.spec[0].template[0].spec[0].container[0].image_pull_policy == "Always"
    error_message = "Kubeletin pitää tarkistaa digest rekisteristä. Always ei silti tyhjennä kerrosvälimuistia."
  }
}

run "reject_system_namespace" {
  command = plan
  variables {
    namespace = "kube-system"
  }
  expect_failures = [var.namespace]
}

run "restricted_container_security" {
  command = plan

  assert {
    condition = alltrue([
      for container in kubernetes_job_v1.probe.spec[0].template[0].spec[0].container :
      container.security_context[0].run_as_non_root == true &&
      container.security_context[0].allow_privilege_escalation == false &&
      contains(container.security_context[0].capabilities[0].drop, "ALL")
    ])
    error_message = "Kontin run_as_non_root pitää asettaa nimenomaisesti trueksi; poditason arvo ei korvaa kontin false-arvoa."
  }
  assert {
    condition     = kubernetes_namespace_v1.probe.metadata[0].labels["pod-security.kubernetes.io/enforce"] == "restricted"
    error_message = "Korjaus ei saa löysentää nimiavaruuden Pod Security -tasoa."
  }
}

run "reject_url_as_host" {
  command = plan
  variables {
    registry_host = "https://example-00000000.upcloudcr.com"
  }
  expect_failures = [var.registry_host]
}

run "reject_mutable_tag" {
  command = plan
  variables {
    image_digest = "latest"
  }
  expect_failures = [var.image_digest]
}
