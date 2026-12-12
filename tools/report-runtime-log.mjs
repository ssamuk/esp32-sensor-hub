// Run by the user on piped runtime logs. Prints known markers only, never raw lines.
import { pathToFileURL } from 'node:url';
export function summarizeRuntimeLog(text) {
  const knownEvents = new Set(['migration_failed', 'migrations_complete', 'database_connection_lost']);
  const events = new Set();
  for (const line of text.split('\n')) {
    try { const value = JSON.parse(line); if (knownEvents.has(value.event)) events.add(value.event); } catch { /* No raw line output. */ }
  }
  const patterns = {
    databaseAuthentication: /password authentication failed|\b28P01\b/i,
    databaseAccessRule: /no pg_hba.conf entry|\b28000\b/i,
    databaseMissing: /database .* does not exist|\b3D000\b/i,
    databaseRoleMissing: /role .* does not exist/i,
    dnsFailure: /ENOTFOUND|EAI_AGAIN|name resolution|no such host|host not found in resolver/i,
    connectionRefused: /ECONNREFUSED|connection refused/i,
    connectionTimeout: /ETIMEDOUT|timeout exceeded when trying to connect|connection timeout|query read timeout/i,
    moduleMissing: /ERR_MODULE_NOT_FOUND|Cannot find module|Cannot find package/i,
    permissionDenied: /EACCES|permission denied/i,
    filesystemReadOnly: /EROFS|read-only file system/i,
    architectureMismatch: /exec format error/i,
    migrationMismatch: /Migraatiotila ei vastaa lähdekoodia/i,
  };
  return { readOnly: true, knownEvents: [...events], categories: Object.entries(patterns)
    .filter(([_category, pattern]) => pattern.test(text)).map(([category]) => category),
  nginxMarkers: {
    resolverHostNotFound: /host not found in resolver/i.test(text),
    entrypointConfigReadOnly: /(?:can not|cannot) modify.*read-only file system/i.test(text),
    fatalReadOnly: /(?:\[emerg\]|\[alert\]).*(?:read-only file system|EROFS)/i.test(text),
  },
  databaseMarkers: { ready: /database system is ready to accept connections/i.test(text),
    listeningIpv4: /listening on IPv4 address/i.test(text), listeningIpv6: /listening on IPv6 address/i.test(text) } };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    let input = '';
    for await (const chunk of process.stdin) { input += chunk; if (input.length > 4 * 1024 * 1024) throw new Error('size'); }
    console.log(JSON.stringify(summarizeRuntimeLog(input), null, 2));
  } catch { console.error('Lokia ei voitu luokitella; raakaa sisältöä ei tulostettu.'); process.exitCode = 1; }
}
