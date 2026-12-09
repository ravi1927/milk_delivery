import * as Location from 'expo-location';

// Tirupati, the dairy's home city. Used when a pin starts from the town centre.
export const TIRUPATI = { latitude: 13.6288, longitude: 79.4192 };

export function parsePoint(latitude, longitude) {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { latitude: round6(lat), longitude: round6(lng) };
}

export function hasCoords(record) {
  return !!parsePoint(record?.latitude, record?.longitude);
}

export function nudge(point, direction) {
  const base = parsePoint(point?.latitude, point?.longitude) || { ...TIRUPATI };
  const step = 0.0007;
  const lngStep = step / Math.cos((base.latitude * Math.PI) / 180);
  const delta = { n: [step, 0], s: [-step, 0], e: [0, lngStep], w: [0, -lngStep] }[direction];
  if (!delta) return base;
  return parsePoint(base.latitude + delta[0], base.longitude + delta[1]);
}

export function geocodeQuery(address, areaName) {
  const specific = [address, areaName].map((part) => String(part || '').trim()).filter(Boolean);
  if (String(address || '').trim().length < 3) return '';
  return [...specific, 'India'].join(', ');
}

function indiaHit(country) {
  const text = String(country || '').toUpperCase();
  if (!text.trim()) return true;
  return text.includes('IN') || text.includes('INDIA');
}

async function searchNominatim(q) {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&countrycodes=in&q=${encodeURIComponent(q)}`;
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'DhaaraA2Milk/1.0 (delivery address pin)' },
  });
  if (!response.ok) throw new Error('Map search failed');
  const rows = await response.json().catch(() => []);
  if (!Array.isArray(rows)) return null;
  for (const row of rows) {
    const point = parsePoint(row.lat, row.lon);
    if (!point) continue;
    const addr = row.address || {};
    if (!indiaHit(addr.country_code || addr.country)) continue;
    const label = row.display_name || [addr.road, addr.suburb, addr.city || addr.town || addr.village, addr.state].filter(Boolean).join(', ');
    return { ...point, label };
  }
  return null;
}

async function searchPhoton(q) {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=5&lang=en`;
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('Map search failed');
  const body = await response.json().catch(() => ({}));
  const features = Array.isArray(body?.features) ? body.features : [];
  for (const feature of features) {
    const [lng, lat] = feature?.geometry?.coordinates || [];
    const point = parsePoint(lat, lng);
    if (!point) continue;
    const props = feature.properties || {};
    if (!indiaHit(`${props.countrycode || ''} ${props.country || ''}`)) continue;
    return { ...point, label: placeLabel(props) };
  }
  return null;
}

function placeBits(row) {
  if (!row) return '';
  return [row.name, row.street, row.district, row.city, row.region, row.postalCode]
    .map((part) => String(part || '').trim())
    .filter((part, index, list) => part && list.indexOf(part) === index)
    .join(', ');
}

async function searchDevice(q) {
  const hits = await Location.geocodeAsync(q);
  for (const hit of hits || []) {
    const point = parsePoint(hit?.latitude, hit?.longitude);
    if (!point) continue;
    let label = q.replace(/, India$/i, '');
    try {
      const rev = await Location.reverseGeocodeAsync(point);
      const row = rev?.[0];
      const country = `${row?.isoCountryCode || ''} ${row?.country || ''}`.toUpperCase();
      if (country.trim() && !country.includes('IN') && !country.includes('INDIA')) continue;
      const named = placeBits(row);
      if (named) label = named;
    } catch { /* keep the typed address as the label */ }
    return { ...point, label };
  }
  return null;
}

export async function geocodeAddress(address, areaName) {
  const q = geocodeQuery(address, areaName);
  if (!q) throw new Error('Enter the house, street, or landmark, then find it on the map.');
  let hit = null;
  let reached = false;
  try { hit = await searchDevice(q); reached = true; }
  catch { hit = null; }
  if (!hit) {
    try { hit = await searchNominatim(q); reached = true; }
    catch { hit = null; }
  }
  if (!hit) {
    try { hit = await searchPhoton(q); reached = true; }
    catch { hit = null; }
  }
  if (!hit && !reached) throw new Error('Could not reach the map search. Check the network, or drop the pin yourself.');
  if (!hit) throw new Error('No matching place. Add the area and city, drop the pin, or use your current location.');
  return hit;
}

export function directionsUrl({ latitude, longitude, address, areaName, name } = {}) {
  const point = parsePoint(latitude, longitude);
  if (point) return `https://www.google.com/maps/dir/?api=1&destination=${point.latitude},${point.longitude}&travelmode=driving`;
  const query = [address, areaName, name].map((part) => String(part || '').trim()).filter(Boolean).join(', ');
  if (!query) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(query)}&travelmode=driving`;
}

export function appleDirectionsUrl(latitude, longitude) {
  const point = parsePoint(latitude, longitude);
  if (!point) return null;
  return `http://maps.apple.com/?daddr=${point.latitude},${point.longitude}&dirflg=d`;
}

function placeLabel(props) {
  return [props.name, props.street, props.locality, props.city, props.state]
    .map((part) => String(part || '').trim())
    .filter((part, index, list) => part && list.indexOf(part) === index)
    .join(', ');
}

function round6(value) {
  return Math.round(value * 1e6) / 1e6;
}
