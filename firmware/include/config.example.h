#pragma once

namespace config {
constexpr char kWifiSsid[] = "";
constexpr char kWifiPassword[] = "";
constexpr char kDeviceId[] = "";  // Keep your chosen device identifier stable.
constexpr char kDeviceKey[] = "";
// Numeric private LAN IPv4 address of the Mac; never localhost or 0.0.0.0.
constexpr char kApiHost[] = "";
constexpr uint16_t kApiPort = 3000;
// Explicit opt-in: the key travels unencrypted. Trusted test LAN only.
constexpr bool kAllowInsecureHttp = false;
// Use an accessible NTP server. Failure leaves measuredAt=null.
constexpr char kNtpServer[] = "pool.ntp.org";
}
