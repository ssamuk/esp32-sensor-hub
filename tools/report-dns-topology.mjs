// Run by the user on kube-system pods/services/EndpointSlices. Never prints addresses or names.
import { pathToFileURL } from 'node:url';
export function summarizeDnsTopology(list) {
  if (!Array.isArray(list?.items)) throw new Error('resource list required');
  const items = list.items.filter(item => item.metadata?.namespace === 'kube-system');
  const service = items.find(item => item.kind === 'Service' && item.metadata?.name === 'kube-dns');
  const pods = items.filter(item => item.kind === 'Pod' && item.metadata?.labels?.['k8s-app'] === 'kube-dns');
  const uids = new Set(pods.map(pod => pod.metadata?.uid).filter(Boolean));
  const slices = items.filter(item => item.kind === 'EndpointSlice' && item.metadata?.labels?.['kubernetes.io/service-name'] === 'kube-dns');
  const endpoints = slices.flatMap(slice => slice.endpoints ?? []);
  return { readOnly: true, servicePresent: Boolean(service),
    serviceSelectorMatchesPolicyLabel: service?.spec?.selector?.['k8s-app'] === 'kube-dns',
    matchingPodCount: pods.length,
    matchingReadyPodCount: pods.filter(pod => pod.status?.conditions?.some(condition => condition.type === 'Ready' && condition.status === 'True')).length,
    endpointSliceCount: slices.length, endpointCount: endpoints.length,
    endpointsWithPodReference: endpoints.filter(endpoint => endpoint.targetRef?.kind === 'Pod').length,
    endpointsWithoutPodReference: endpoints.filter(endpoint => endpoint.targetRef?.kind !== 'Pod').length,
    endpointsMatchingAllowedPod: endpoints.filter(endpoint => uids.has(endpoint.targetRef?.uid)).length,
    addressTypes: [...new Set(slices.map(slice => slice.addressType).filter(value => ['IPv4', 'IPv6', 'FQDN'].includes(value)))],
    dnsPorts: (service?.spec?.ports ?? []).filter(port => port.port === 53 && ['TCP', 'UDP'].includes(port.protocol))
      .map(port => ({ port: 53, protocol: port.protocol })),
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    let input = '';
    for await (const chunk of process.stdin) { input += chunk; if (input.length > 8 * 1024 * 1024) throw new Error('size'); }
    console.log(JSON.stringify(summarizeDnsTopology(JSON.parse(input)), null, 2));
  } catch { console.error('DNS-topologiaa ei voitu raportoida; raakaa sisältöä ei tulostettu.'); process.exitCode = 1; }
}
