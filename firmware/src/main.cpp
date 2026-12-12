#include <Arduino.h>
#include <DHT.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <atomic>
#include <esp_sntp.h>
#include <esp_timer.h>
#include <math.h>
#include <time.h>
#include "transport_policy.h"

#ifndef UPCLOUD_USE_HTTPS
#define UPCLOUD_USE_HTTPS 0
#endif
static_assert(UPCLOUD_USE_HTTPS == 0 || UPCLOUD_USE_HTTPS == 1,
              "UPCLOUD_USE_HTTPS must be 0 or 1");

#ifndef UPCLOUD_TEST_SKIP_SNTP
#define UPCLOUD_TEST_SKIP_SNTP 0
#endif
static_assert(UPCLOUD_TEST_SKIP_SNTP == 0 || UPCLOUD_TEST_SKIP_SNTP == 1,
              "UPCLOUD_TEST_SKIP_SNTP must be 0 or 1");
static_assert(!(UPCLOUD_USE_HTTPS && UPCLOUD_TEST_SKIP_SNTP),
              "HTTPS requires normal clock synchronization");

#if __has_include("config.local.h")
#include "config.local.h"
#else
#include "config.example.h"
#endif

#if UPCLOUD_USE_HTTPS
#if __has_include("cloud.local.h")
#include "cloud.local.h"
#else
#include "cloud.example.h"
#endif
extern const uint8_t cloudRootCa[] asm("_binary_certs_sectigo_e46_public_pem_start");
#endif

namespace {
constexpr uint8_t kSensorPin = 4;
constexpr uint32_t kSampleIntervalMs = 5000;
constexpr uint32_t kSendIntervalMs = 30000;
constexpr uint64_t kMaxSampleAgeMs = 6000;
constexpr uint32_t kWifiConnectTimeoutMs = 10000;
constexpr uint32_t kWifiRetryMs = 15000;
DHT sensor(kSensorPin, DHT22);
uint32_t lastSampleMs = 0;
std::atomic<bool> clockSynced{false};

struct Measurement {
  float temperatureC;
  float humidityPercent;
  uint64_t uptimeMs;
  char measuredAt[25];  // Empty until SNTP has actually synchronized.
  bool valid;
};
QueueHandle_t latestMeasurement = nullptr;

uint64_t uptimeMs() {
  return static_cast<uint64_t>(esp_timer_get_time()) / 1000;
}

void onTimeSynced(struct timeval *) {
  clockSynced.store(true);
}

bool validDeviceId(const char *value) {
  const size_t length = strlen(value);
  if (length == 0 || length > 64 || !isalnum(static_cast<unsigned char>(value[0]))) return false;
  for (size_t i = 0; i < length; ++i) {
    const char c = value[i];
    if (!((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
          (c >= '0' && c <= '9') || c == '_' || c == '-')) return false;
  }
  return true;
}

bool validConfiguration() {
  if (strlen(config::kWifiSsid) == 0 ||
      strlen(config::kDeviceKey) == 0 || !validDeviceId(config::kDeviceId)) return false;
#if UPCLOUD_USE_HTTPS
  if (!transportPolicy::validCloudHost(cloudConfig::kApiHost)) return false;
#else
  IPAddress address;
  if (!config::kAllowInsecureHttp || !address.fromString(config::kApiHost) || config::kApiPort == 0) return false;
  // M3 deliberately supports only explicit HTTP on private IPv4 LANs.
  if (!(address[0] == 10 || (address[0] == 172 && address[1] >= 16 && address[1] <= 31) ||
        (address[0] == 192 && address[1] == 168))) return false;
#endif
  for (const char *c = config::kDeviceKey; *c; ++c) {
    if (*c < 33 || *c > 126) return false;  // No whitespace or header injection.
  }
  return true;
}

void sendMeasurement(const Measurement &measurement) {
#if UPCLOUD_USE_HTTPS
  const time_t currentTime = time(nullptr);
  struct tm utc{};
  gmtime_r(&currentTime, &utc);
  if (!transportPolicy::tlsClockReady(clockSynced.load(), utc.tm_year)) {
    Serial.println("HTTPS send skipped: waiting for synchronized clock.");
    return;
  }
  WiFiClientSecure client;
  client.setCACert(reinterpret_cast<const char *>(cloudRootCa));
  client.setHandshakeTimeout(8);  // Seconds; no verification bypass or HTTP fallback.
  const String url = String("https://") + cloudConfig::kApiHost + ":443/api/v1/measurements";
#else
  WiFiClient client;
  // Numeric host prevents API DNS lookup. No redirects forwarding the key.
  const String url = String("http://") + config::kApiHost + ":" +
                     String(config::kApiPort) + "/api/v1/measurements";
#endif
  HTTPClient http;
  http.setConnectTimeout(UPCLOUD_USE_HTTPS ? 3000 : 1000);
  http.setTimeout(UPCLOUD_USE_HTTPS ? 5000 : 1500);
  http.setReuse(false);
  http.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
  if (!http.begin(client, url)) {
    Serial.println("HTTP: initialization failed; sample dropped.");
    return;
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Key", config::kDeviceKey);
  char timestamp[28];
  if (measurement.measuredAt[0]) snprintf(timestamp, sizeof(timestamp), "\"%s\"", measurement.measuredAt);
  else strcpy(timestamp, "null");
  char payload[384];
  snprintf(payload, sizeof(payload),
           "{\"deviceId\":\"%s\",\"temperatureC\":%.1f,\"humidityPercent\":%.1f,"
           "\"measuredAt\":%s,\"uptimeMs\":%llu}",
           config::kDeviceId, measurement.temperatureC, measurement.humidityPercent,
           timestamp, static_cast<unsigned long long>(measurement.uptimeMs));
  const int status = http.POST(reinterpret_cast<uint8_t *>(payload), strlen(payload));
  if (status > 0) {
    Serial.printf("HTTP status: %d | %s\n", status,
                  status == 202 ? "stored" : "rejected; sample dropped");
  } else {
    Serial.printf("HTTP connection error: %d; sample dropped.\n", status);
  }
  http.end();
}

// A single network worker isolates blocking HTTP/SNTP work from sensor timing.
// The one-slot mailbox holds only the latest sample, never an offline backlog.
void networkTask(void *) {
  if (!validConfiguration()) {
    Serial.println("Network disabled: check local settings for the selected transport profile.");
    vTaskDelete(nullptr);
    return;
  }
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(false);
  if (!UPCLOUD_TEST_SKIP_SNTP) sntp_set_time_sync_notification_cb(onTimeSynced);
  else Serial.println("TEST: SNTP disabled; clock remains unsynchronized.");
  bool connecting = false;
  bool connected = false;
  bool ntpStarted = false;
  uint32_t attemptStarted = 0;
  uint32_t nextAttempt = millis();
  uint32_t lastSend = millis();
  uint64_t lastAttemptedSample = 0;
  while (true) {
    const uint32_t now = millis();
    const bool online = WiFi.status() == WL_CONNECTED;
    if (online && !connected) {
      Serial.println("Wi-Fi connected.");
      connecting = false;
      if (!UPCLOUD_TEST_SKIP_SNTP && !ntpStarted) {
        configTime(0, 0, config::kNtpServer);
        ntpStarted = true;
        Serial.println("Clock: SNTP started; timestamps remain null until synchronization.");
      }
    }
    if (!online) {
      if (connected) {
        Serial.println("Wi-Fi disconnected; reconnect scheduled.");
        nextAttempt = now + kWifiRetryMs;
      }
      if (connecting && static_cast<uint32_t>(now - attemptStarted) >= kWifiConnectTimeoutMs) {
        WiFi.disconnect(false, false);
        connecting = false;
        nextAttempt = now + kWifiRetryMs;
        Serial.println("Wi-Fi connection timed out; retry in 15 seconds.");
      }
      if (!connecting && static_cast<int32_t>(now - nextAttempt) >= 0) {
        Serial.println("Wi-Fi connecting (10 second limit).");
        WiFi.begin(config::kWifiSsid, config::kWifiPassword);
        connecting = true;
        attemptStarted = now;
      }
    }
    connected = online;
    if (static_cast<uint32_t>(now - lastSend) >= kSendIntervalMs) {
      lastSend = now;
      Measurement measurement{};
      if (!online) {
        Serial.println("Send skipped: Wi-Fi unavailable.");
      } else if (xQueuePeek(latestMeasurement, &measurement, 0) != pdTRUE || !measurement.valid ||
                 uptimeMs() - measurement.uptimeMs > kMaxSampleAgeMs ||
                 measurement.uptimeMs == lastAttemptedSample) {
        Serial.println("Send skipped: no fresh valid measurement.");
      } else {
        lastAttemptedSample = measurement.uptimeMs;
        sendMeasurement(measurement);
      }
    }
    vTaskDelay(pdMS_TO_TICKS(50));
  }
}
}

void setup() {
  Serial.begin(115200);
  sensor.begin();
  Serial.println("\nupcloud sensor firmware 0.3.0 (M6 transport)");
  Serial.println(UPCLOUD_USE_HTTPS ? "Transport: verified HTTPS" : "Transport: explicit private LAN HTTP");
  Serial.println("Sensor: DHT22 / AM2302 | GPIO: 4 | Interval: 5000 ms");
  Serial.println("Serial: 115200 baud | Send interval: 30000 ms");
  latestMeasurement = xQueueCreate(1, sizeof(Measurement));
  if (latestMeasurement == nullptr ||
      xTaskCreate(networkTask, "network", UPCLOUD_USE_HTTPS ? 12288 : 8192, nullptr, 1, nullptr) != pdPASS) {
    Serial.println("Network unavailable: worker allocation failed. Sensor reading continues.");
  }
  lastSampleMs = millis();
}

void loop() {
  const uint32_t now = millis();
  if (static_cast<uint32_t>(now - lastSampleMs) < kSampleIntervalMs) {
    delay(10);
    return;
  }
  lastSampleMs = now;
  Measurement measurement{};
  measurement.humidityPercent = sensor.readHumidity();
  measurement.temperatureC = sensor.readTemperature();
  measurement.uptimeMs = uptimeMs();
  measurement.valid = isfinite(measurement.temperatureC) && isfinite(measurement.humidityPercent) &&
                      measurement.temperatureC >= -40.0f && measurement.temperatureC <= 80.0f &&
                      measurement.humidityPercent >= 0.0f && measurement.humidityPercent <= 100.0f;
  if (measurement.valid && clockSynced.load()) {
    const time_t sampledAt = time(nullptr);
    struct tm utc{};
    gmtime_r(&sampledAt, &utc);
    // Reject implausible pre-sync epochs even if the callback has fired.
    if (utc.tm_year >= 124 && utc.tm_year <= 199) {
      strftime(measurement.measuredAt, sizeof(measurement.measuredAt), "%Y-%m-%dT%H:%M:%SZ", &utc);
    }
  }
  // Invalid reads replace the mailbox too: an older success cannot mask a fault.
  if (latestMeasurement != nullptr) xQueueOverwrite(latestMeasurement, &measurement);
  if (!measurement.valid) {
    Serial.println("ERROR: Invalid DHT22 reading; no measurement. Retrying in 5 seconds.");
    return;
  }
  Serial.printf("Temperature: %.1f °C | Relative humidity: %.1f %%\n",
                measurement.temperatureC, measurement.humidityPercent);
}
