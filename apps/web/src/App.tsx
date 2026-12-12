import { Session } from './Session';
import { useEffect, useState } from 'react';

export interface Measurement { id: string; deviceId: string; temperatureC: number; humidityPercent: number; measuredAt: string | null; receivedAt: string; uptimeMs: number }
export interface Device { deviceId: string; status: 'online' | 'stale'; latest: Measurement }
export interface Devices { devices: Device[]; checkedAt: string; staleAfterMs: number }
interface History { deviceId: string; measurements: Measurement[]; truncated: boolean; from: string; to: string; limit: number }
const number = new Intl.NumberFormat('fi-FI', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const date = new Intl.DateTimeFormat('fi-FI', { dateStyle: 'short', timeStyle: 'medium' });
const time = new Intl.DateTimeFormat('fi-FI', { hour: '2-digit', minute: '2-digit' });
const formatDate = (value: string) => date.format(new Date(value));

async function get<T>(path: string, signal: AbortSignal): Promise<T> {
  const result = await fetch(path, { signal, headers: { Accept: 'application/json' } });
  if (result.status === 401) window.location.replace('/login.html');
  if (!result.ok) throw new Error('API-haku epäonnistui.');
  return await result.json() as T;
}

export function DeviceList({ data, selected, onSelect, unavailable }: { data: Devices; selected: string; onSelect(id: string): void; unavailable: boolean }) {
  if (data.devices.length === 0) return <div className="empty"><h2>Ei vielä mittauksia</h2><p>Laitteet ilmestyvät tähän, kun ensimmäinen mittaus on tallennettu.</p></div>;
  return <ul className="devices">{data.devices.map(device => <li key={device.deviceId}>
    <button className={`device ${selected === device.deviceId ? 'selected' : ''}`} onClick={() => onSelect(device.deviceId)} aria-pressed={selected === device.deviceId}>
      <span className="device-top"><strong>{device.deviceId}</strong><span className={`badge ${device.status}`}>{device.status === 'online' ? 'Yhteydessä' : 'Ei tuoretta dataa'}</span></span>
      <span className="readings"><span><span className="caption">Lämpötila</span><span className="value">{number.format(device.latest.temperatureC)}<small> °C</small></span></span><span><span className="caption">Kosteus</span><span className="value">{number.format(device.latest.humidityPercent)}<small> %</small></span></span></span>
      <span className="caption">Viimeisin vastaanotto</span><time dateTime={device.latest.receivedAt}>{formatDate(device.latest.receivedAt)}</time>
      {unavailable && <span className="outdated">Näytetyt tiedot ovat vanhentuneita. Yhteystilaa ei voida varmistaa.</span>}
      {device.latest.measuredAt === null && <span className="clock-note">Laitteen kello ei ollut synkronoitu. Mittausaika puuttuu.</span>}
    </button>
  </li>)}</ul>;
}

function Chart({ measurements, field, label, unit, from, to }: { measurements: Measurement[]; field: 'temperatureC' | 'humidityPercent'; label: string; unit: string; from: string; to: string }) {
  const values = measurements.map(m => m[field]);
  const low = field === 'humidityPercent' ? Math.max(0, Math.floor(Math.min(...values) - 5)) : Math.floor(Math.min(...values) - 1);
  const high = field === 'humidityPercent' ? Math.min(100, Math.ceil(Math.max(...values) + 5)) : Math.ceil(Math.max(...values) + 1);
  const start = Date.parse(from); const end = Date.parse(to);
  const x = (m: Measurement) => 50 + (Date.parse(m.receivedAt) - start) / Math.max(1, end - start) * 600;
  const y = (m: Measurement) => 165 - (m[field] - low) / Math.max(1, high - low) * 135;
  return <figure className={`chart ${field}`}><figcaption>{label} <span>{unit}</span></figcaption>
    <svg viewBox="0 0 680 220" role="img" aria-label={`${label}, ${measurements.length} mittausta vastaanottoajan mukaan. Tarkat arvot ovat mittaustaulukossa.`}>
      {[low, (low + high) / 2, high].map((v, i) => <g key={i}><line x1="50" x2="650" y1={165 - i * 67.5} y2={165 - i * 67.5} className="grid"/><text x="42" y={169 - i * 67.5} textAnchor="end">{number.format(v)}</text></g>)}
      <polyline fill="none" stroke="currentColor" strokeWidth="2.5" points={measurements.map(m => `${x(m)},${y(m)}`).join(' ')}/>
      {measurements.length === 1 && <circle cx={x(measurements[0]!)} cy={y(measurements[0]!)} r="4" fill="currentColor"/>}
      <text x="50" y="205">{time.format(new Date(from))}</text><text x="350" y="205" textAnchor="middle">{time.format(new Date((start + end) / 2))}</text><text x="650" y="205" textAnchor="end">{time.format(new Date(to))}</text>
    </svg></figure>;
}

export function Dashboard({ data, selected, onSelect, unavailable }: { data: Devices; selected: string; onSelect(id: string): void; unavailable: boolean }) {
  return <section aria-labelledby="devices-heading"><div className="section-heading"><h2 id="devices-heading">Laitteet</h2><span>{data.devices.length} laitetta</span></div><DeviceList data={data} selected={selected} onSelect={onSelect} unavailable={unavailable}/></section>;
}

export function App() {
  const [data, setData] = useState<Devices>();
  const [selected, setSelected] = useState('');
  const [error, setError] = useState(false);
  const [history, setHistory] = useState<History>();
  const [historyError, setHistoryError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const result = await get<Devices>('/api/v1/devices', AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]));
        if (controller.signal.aborted) return;
        setData(result); setError(false);
        setSelected(previous => result.devices.some(d => d.deviceId === previous) ? previous : result.devices[0]?.deviceId ?? '');
      } catch { if (!controller.signal.aborted) setError(true); }
      finally { if (!controller.signal.aborted) timer = setTimeout(() => { void poll(); }, 15000); }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    setHistoryError(false);
    async function poll() {
      try {
        const result = await get<History>(`/api/v1/devices/${encodeURIComponent(selected)}/measurements`, AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]));
        if (!controller.signal.aborted) { setHistory(result); setHistoryError(false); }
      } catch { if (!controller.signal.aborted) setHistoryError(true); }
      finally { if (!controller.signal.aborted) timer = setTimeout(() => { void poll(); }, 15000); }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [selected]);
  const visibleHistory = history?.deviceId === selected ? history : undefined;
  return <><header className="header"><a className="brand" href="#main"><span aria-hidden="true" className="brand-icon">◉</span> Tilannekeskus</a><Session/><span className="local-label">Mittausseuranta</span></header>
    <main id="main"><div className="intro"><p className="eyebrow">KODIN MITTAUKSET</p><h1>Olosuhteet yhdellä silmäyksellä</h1><p>Lämpötila ja ilmankosteus laitteiltasi. Tiedot päivittyvät 15 sekunnin välein.</p></div>
      {error && <div role="alert" className="notice error"><strong>Palvelimeen ei saada yhteyttä.</strong> {data ? 'Aiemmat tiedot säilyvät näkyvissä vanhentuneina. Laitteiden yhteystilaa ei voida varmistaa.' : 'Mittauksia ei voida hakea.'} Yhteyttä yritetään uudelleen automaattisesti.</div>}
      {!data && !error && <p role="status">Haetaan laitteita…</p>}
      {data && <Dashboard data={data} selected={selected} onSelect={setSelected} unavailable={error}/>}
      {selected && <section className="history" aria-labelledby="history-heading"><div className="section-heading"><div><p className="eyebrow">{selected}</p><h2 id="history-heading">Viimeiset 24 tuntia</h2></div><span className="period">Vastaanottoajan mukaan</span></div>
        <p className="muted">Ajat näytetään selaimen paikallisessa aikavyöhykkeessä. Historia perustuu palvelimen vastaanottoaikaan.</p>
        {historyError && <p role="alert" className="notice error">Historian päivitys epäonnistui. {visibleHistory ? 'Aiemmin haettu historia on vanhentunut.' : 'Historiaa ei voida näyttää.'} Uusi yritys tehdään automaattisesti.</p>}
        {!visibleHistory && !historyError && <p role="status">Haetaan historiaa…</p>}
        {visibleHistory && <>{visibleHistory.truncated && <p className="notice" role="status">Historia on rajattu uusimpaan {visibleHistory.limit} mittaukseen. Kaikkia aikavälin pisteitä ei näytetä.</p>}
          {visibleHistory.measurements.length === 0 ? <p className="empty">Viimeisen 24 tunnin ajalta ei ole mittauksia.</p> : <>
            {visibleHistory.measurements.some(m => m.measuredAt === null) && <p className="notice">Osasta mittauksia puuttuu mittausaika, koska laitteen kello ei ollut synkronoitu. Ne näkyvät vastaanottoajan kohdalla.</p>}
            <div className="charts"><Chart measurements={visibleHistory.measurements} field="temperatureC" label="Lämpötila" unit="°C" from={visibleHistory.from} to={visibleHistory.to}/><Chart measurements={visibleHistory.measurements} field="humidityPercent" label="Suhteellinen ilmankosteus" unit="%" from={visibleHistory.from} to={visibleHistory.to}/></div>
            <details><summary>Mittaukset taulukkona ({visibleHistory.measurements.length})</summary><div className="table-scroll"><table><caption>{selected}: mittaukset vastaanottoajan mukaan</caption><thead><tr><th scope="col">Vastaanotto</th><th scope="col">Lämpötila</th><th scope="col">Kosteus</th><th scope="col">Mittausaika</th></tr></thead><tbody>{visibleHistory.measurements.map(m => <tr key={m.id}><td>{formatDate(m.receivedAt)}</td><td>{number.format(m.temperatureC)} °C</td><td>{number.format(m.humidityPercent)} %</td><td>{m.measuredAt ? formatDate(m.measuredAt) : 'Puuttuu: kello ei ollut synkronoitu'}</td></tr>)}</tbody></table></div></details>
          </>}</>}
      </section>}
      <footer>Yhteydessä = mittaus vastaanotettu viimeisen {data ? new Intl.NumberFormat('fi-FI').format(data.staleAfterMs / 60000) : '5'} minuutin aikana. Vastaanoton puuttuminen voi johtua anturista tai verkkoyhteydestä.</footer>
    </main></>;
}
