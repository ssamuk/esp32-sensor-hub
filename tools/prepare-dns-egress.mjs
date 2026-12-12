// Run by the user on a pod's /etc/resolv.conf. Never prints resolver addresses.
import { isIP } from 'node:net';
import { realpathSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
export function dnsEgressSettings(input) {
  const addresses = [...new Set([...input.matchAll(/^\s*nameserver\s+([^\s#]+)/gm)].map(match => match[1]))];
  if (addresses.length < 1 || addresses.length > 3 || addresses.some(address => !isIP(address) || address.includes('%'))) {
    throw new Error('invalid resolvers');
  }
  return { dns_egress_cidrs: addresses.map(address => `${address}/${isIP(address) === 4 ? 32 : 128}`) };
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.umask(0o077);
  try {
    let input = '';
    for await (const chunk of process.stdin) { input += chunk; if (input.length > 65536) throw new Error('size'); }
    const settings = dnsEgressSettings(input);
    await writeFile(new URL('../infra/kubernetes/dns.auto.tfvars.json', import.meta.url), JSON.stringify(settings, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ created: true, resolverCount: settings.dns_egress_cidrs.length, addressesPrinted: false, terraformExecuted: false }));
  } catch {
    console.error('DNS-asetuksia ei luotu. Syötteen pitää olla podin resolv.conf; olemassa olevaa tiedostoa ei lueta tai ylikirjoiteta. Arvoja ei tulostettu.');
    process.exitCode = 1;
  }
}
