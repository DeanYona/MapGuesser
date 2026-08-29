// Place search via Nominatim, used only to pick a practice area.

const URL_BASE = 'https://nominatim.openstreetmap.org/search';

export async function searchPlace(query, signal) {
  const url = `${URL_BASE}?format=jsonv2&limit=6&addressdetails=0&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Search failed (HTTP ${res.status})`);
  const rows = await res.json();

  return rows.map(r => {
    // Nominatim gives [minLat, maxLat, minLon, maxLon]; we want [s, w, n, e].
    const [s, n, w, e] = r.boundingbox.map(Number);
    const parts = r.display_name.split(',').map(x => x.trim());
    return {
      title: parts[0],
      subtitle: parts.slice(1).join(', '),
      kind: (r.type || r.category || '').replace(/_/g, ' '),
      bbox: [s, w, n, e],
    };
  });
}
