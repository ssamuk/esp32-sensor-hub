// Synthetic registry smoke test: no network requests, credentials or sensor data.
console.log(JSON.stringify({
  event: 'registry_probe',
  source: 'synthetic',
  ok: true,
  platform: process.platform,
  architecture: process.arch,
}));
