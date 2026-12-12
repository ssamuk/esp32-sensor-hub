// User-run read-only handshake: single proposed firmware trust anchor, no credentials or HTTP payload.
import { connect } from 'node:tls';
import { X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
export const expectedRootFingerprint = 'C9:0F:26:F0:FB:1B:40:18:B2:22:27:51:9B:5C:A2:B5:3E:2C:A5:B3:BE:5C:F1:8E:FE:1B:EF:47:38:0C:53:83';
export function validCloudHost(host) {
  return typeof host === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.upcloudlb\.com$/.test(host);
}
export function validateRoot(pem) {
  const certificate = new X509Certificate(pem);
  if (!certificate.ca || certificate.fingerprint256 !== expectedRootFingerprint || !certificate.verify(certificate.publicKey)) throw new Error('root');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const host = process.env.SENSOR_HUB_HOST;
    if (!validCloudHost(host)) throw new Error('host');
    const ca = await readFile(new URL('../firmware/certs/sectigo-e46.public.pem', import.meta.url), 'utf8');
    validateRoot(ca);
    await new Promise((resolve, reject) => {
      const socket = connect({ host, port: 443, servername: host, ca, rejectUnauthorized: true,
        minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' });
      socket.setTimeout(15000, () => socket.destroy(new Error('timeout')));
      socket.once('error', reject);
      socket.once('secureConnect', () => {
        if (!socket.authorized || socket.getProtocol() !== 'TLSv1.2') { socket.destroy(); reject(new Error('verification')); return; }
        socket.destroy(); resolve();
      });
    });
    console.log(JSON.stringify({ readOnly: true, tls12: true, hostnameAndChainVerified: true,
      trustAnchor: 'Sectigo Public Server Authentication Root E46', credentialsSent: false, firmwareTested: false }, null, 2));
  } catch {
    console.error('TLS 1.2 -tarkistus E46-juurella epäonnistui. Hostnamea tai raakaa virhettä ei tulostettu. Ei varmenteen ohitusta tai tunnusten lähettämistä.');
    process.exitCode = 1;
  }
}
