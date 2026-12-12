#pragma once
#include <cstring>

namespace transportPolicy {
inline bool validCloudHost(const char *host) {
  constexpr char suffix[] = ".upcloudlb.com";
  const size_t length = std::strlen(host);
  const size_t suffixLength = sizeof(suffix) - 1;
  if (length <= suffixLength || length > suffixLength + 63 ||
      std::strcmp(host + length - suffixLength, suffix) != 0) return false;
  const size_t labelLength = length - suffixLength;
  for (size_t i = 0; i < labelLength; ++i) {
    const char c = host[i];
    const bool alphaNumeric = (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9');
    if (!alphaNumeric && !(c == '-' && i > 0 && i + 1 < labelLength)) return false;
  }
  return true;
}
inline bool tlsClockReady(bool synchronized, int yearSince1900) {
  return synchronized && yearSince1900 >= 124 && yearSince1900 <= 199;
}
}
