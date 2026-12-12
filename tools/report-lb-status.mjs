// User-run read-only report. Never print hostnames, addresses or event messages.
import { pathToFileURL } from 'node:url';
export function summarizeLoadBalancer(input) {
  const items = input.items ?? [];
  const service = items.find(item => item.kind === 'Service' && item.metadata?.name === 'web');
  const reasons = new Set(['EnsuringLoadBalancer', 'EnsuredLoadBalancer', 'SyncLoadBalancerFailed', 'CreatingLoadBalancerFailed', 'UnAvailableLoadBalancer']);
  const events = items.filter(item => item.kind === 'Event' && item.involvedObject?.kind === 'Service' &&
    item.involvedObject?.name === 'web' && (!service?.metadata?.uid || item.involvedObject.uid === service.metadata.uid));
  const ingress = service?.status?.loadBalancer?.ingress ?? [];
  const eventText = event => [event.message, event.note].filter(value => typeof value === 'string').join(' ');
  return { readOnly: true, servicePresent: Boolean(service),
    serviceType: ['LoadBalancer', 'ClusterIP', 'NodePort'].includes(service?.spec?.type) ? service.spec.type : null,
    ingressCount: ingress.length, hostnamePresent: ingress.some(entry => Boolean(entry.hostname)),
    ipPresent: ingress.some(entry => Boolean(entry.ip)),
    events: events.map(event => ({ warning: event.type === 'Warning',
      textPresent: eventText(event).length > 0,
      reason: reasons.has(event.reason) ? event.reason : 'unrecognized',
      categories: Object.entries({ quota: /quota|limit exceeded|trial|resource.limit/i,
        authorization: /forbidden|unauthorized|permission|\b403\b|\b401\b/i,
        configuration: /invalid|unsupported|malformed|\b400\b|\b422\b/i,
        capacity: /capacity|not available|unavailable/i,
        network: /network|subnet|router/i,
        certificate: /certificate|\bTLS\b/i,
        requestDecode: /unmarshal|decode|json|parse|deserializ/i,
        lookup: /not found|does not exist|could not find|cannot find|unable to find/i,
        conflict: /conflict|already exists|\b409\b/i,
        timeout: /timeout|timed out|deadline/i,
        serverError: /\b50[0234]\b|internal server/i,
      }).filter(([_key, pattern]) => pattern.test(eventText(event))).map(([key]) => key),
      httpStatuses: [...new Set((eventText(event)).match(/\b(?:400|401|403|404|409|422|429|500|502|503|504)\b/g) ?? [])].map(Number),
      markers: ['annotation', 'frontend', 'backend', 'health_check', 'plan', 'zone', 'network', 'subnet',
        'router', 'node', 'port', 'protocol', 'tls_configs', 'certificate', 'credentials', 'token',
        'label', 'uuid', 'permission', 'connection', 'response', 'request', 'marshal', 'validate']
        .filter(marker => new RegExp(`\\b${marker}\\b`, 'i').test(eventText(event))),
    })) };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    let input = '';
    for await (const chunk of process.stdin) { input += chunk; if (input.length > 4 * 1024 * 1024) throw new Error('size'); }
    console.log(JSON.stringify(summarizeLoadBalancer(JSON.parse(input)), null, 2));
  } catch { console.error('LB-tilaa ei voitu luokitella; raakaa sisältöä ei tulostettu.'); process.exitCode = 1; }
}
