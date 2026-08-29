// Difficulty ladders. Each level adds a tier of smaller features on top of the
// previous one, so level N always contains everything from level N-1.

export const MODES = {
  streets: {
    label: 'Streets',
    noun: 'street',
    nounPlural: 'streets',
    levels: [
      { name: 'Arteries',   classes: ['motorway', 'trunk', 'primary'],
        desc: 'Motorways and the main roads that carry traffic through the area.' },
      { name: 'Main roads', classes: ['secondary'],
        desc: 'Adds the secondary roads linking neighbourhoods and suburbs.' },
      { name: 'Local links',classes: ['tertiary'],
        desc: 'Adds tertiary roads — the through-streets inside a neighbourhood.' },
      { name: 'Residential',classes: ['residential', 'unclassified'],
        desc: 'Adds every ordinary residential street. This is where it gets real.' },
      { name: 'Everything',  classes: ['living_street', 'pedestrian', 'service', 'track', 'road'],
        desc: 'Every named way, down to alleys, lanes and pedestrian streets.' },
    ],
    // Points per road class — smaller roads are worth more.
    points: {
      motorway: 5, trunk: 5, primary: 6, secondary: 8, tertiary: 11,
      residential: 15, unclassified: 15, living_street: 18, pedestrian: 18,
      service: 20, track: 20, road: 15,
    },
    // Soft ceiling on the practice area (km²) before we warn about load times.
    maxArea: [400000, 120000, 40000, 6000, 1200],
  },

  places: {
    label: 'Towns & cities',
    noun: 'place',
    nounPlural: 'places',
    levels: [
      { name: 'Cities',   classes: ['city'],
        desc: 'Only the major cities of the region.' },
      { name: 'Towns',    classes: ['town'],
        desc: 'Adds towns — the places you would see on a road atlas.' },
      { name: 'Villages', classes: ['village'],
        desc: 'Adds villages. Rural areas get dense here.' },
      { name: 'Hamlets',  classes: ['hamlet', 'suburb'],
        desc: 'Adds hamlets and named suburbs inside the cities.' },
      { name: 'Everything',classes: ['neighbourhood', 'quarter', 'locality', 'isolated_dwelling', 'borough'],
        desc: 'Every named settlement, neighbourhood and locality on the map.' },
    ],
    points: {
      city: 5, town: 8, village: 12, hamlet: 16, suburb: 14,
      neighbourhood: 18, quarter: 18, locality: 20, isolated_dwelling: 22, borough: 12,
    },
    maxArea: [2000000, 800000, 200000, 40000, 8000],
  },
};

/** All OSM classes included at (1-based) `level` for a mode. */
export function classesFor(mode, level) {
  const out = [];
  for (let i = 0; i < level; i++) out.push(...MODES[mode].levels[i].classes);
  return out;
}

export function pointsFor(mode, cls) {
  return MODES[mode].points[cls] ?? 10;
}

/** Which level a class first appears at — used to group the progress list. */
export function tierOf(mode, cls) {
  const levels = MODES[mode].levels;
  for (let i = 0; i < levels.length; i++) if (levels[i].classes.includes(cls)) return i + 1;
  return levels.length;
}

export function maxAreaFor(mode, level) {
  return MODES[mode].maxArea[level - 1];
}
