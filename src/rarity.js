// Modèle de rareté WikiMasters, d'après les sources publiques (voir README) :
// rareté = vues mensuelles de l'article Wikipédia FR. Seuils non publiés officiellement :
// ils sont configurables et vérifiables avec « Calibrer » (comparaison avec ce que le jeu affiche).

export const TIERS = [
  { id: 'C', name: 'Commune', min: 0 },
  { id: 'PC', name: 'Peu commune', min: 50 },
  { id: 'R', name: 'Rare', min: 250 },
  { id: 'SR', name: 'Super rare', min: 1000 },
  { id: 'UR', name: 'Ultra rare', min: 5000 },
  { id: 'L', name: 'Légendaire', min: 20000 },
];

export function tierOf(monthlyViews, tiers = TIERS) {
  let t = tiers[0];
  for (const x of tiers) if (monthlyViews >= x.min) t = x;
  return t;
}
export const tierIndex = (id, tiers = TIERS) => tiers.findIndex((t) => t.id === id);

const DAY = 86_400_000;
const ymd = (d) => d.toISOString().slice(0, 10);

/**
 * À partir des vues quotidiennes ([{ date: 'YYYY-MM-DD', views }], triées), calcule :
 * - lastMonth : total du mois civil précédent (hypothèse principale de calcul de la rareté)
 * - last30   : total glissant sur 30 jours (hypothèse alternative)
 * - projected: projection du mois en cours = déjà vu + moyenne des 7 derniers jours × jours restants
 * - trend    : rapport moyenne 7 j / moyenne des 21 jours précédents (>1 = en hausse)
 */
export function analyse(daily, now = new Date()) {
  const byDate = new Map(daily.map((d) => [d.date, d.views]));
  const y = now.getUTCFullYear(); const m = now.getUTCMonth();
  const monthStart = new Date(Date.UTC(y, m, 1));
  const prevStart = new Date(Date.UTC(y, m - 1, 1));
  const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const sum = (from, to) => { let s = 0; for (let t = from.getTime(); t < to.getTime(); t += DAY) s += byDate.get(ymd(new Date(t))) ?? 0; return s; };

  // Données disponibles jusqu'à la veille (l'API a ~1 jour de retard)
  const lastDay = daily.length ? new Date(`${daily.at(-1).date}T00:00:00Z`) : new Date(now.getTime() - DAY);
  const end = new Date(lastDay.getTime() + DAY);
  const lastMonth = sum(prevStart, monthStart);
  const last30 = sum(new Date(end.getTime() - 30 * DAY), end);
  const last7 = sum(new Date(end.getTime() - 7 * DAY), end);
  const prev21 = sum(new Date(end.getTime() - 28 * DAY), new Date(end.getTime() - 7 * DAY));
  const mtd = end > monthStart ? sum(monthStart, end) : 0;
  const daysSeen = Math.max(0, Math.round((end - monthStart) / DAY));
  const projected = Math.round(mtd + (last7 / 7) * Math.max(0, daysInMonth - daysSeen));
  const trend = prev21 > 0 ? (last7 / 7) / (prev21 / 21) : last7 > 0 ? 9 : 1;
  return { lastMonth, last30, mtd, daysSeen, daysInMonth, projected, last7, trend: Math.round(trend * 100) / 100 };
}

/** Verdict achat / revente à partir de la rareté actuelle (mois précédent) et projetée. */
export function verdict(a, tiers = TIERS) {
  const now = tierOf(a.lastMonth, tiers);
  const next = tierOf(a.projected, tiers);
  const d = tierIndex(next.id, tiers) - tierIndex(now.id, tiers);
  const nextUp = tiers[tierIndex(next.id, tiers) + 1];
  const margin = nextUp ? (nextUp.min - a.projected) / nextUp.min : null; // part manquante pour monter
  let action = 'garder';
  let why = `Rareté stable (${now.id}) d'après la projection du mois.`;
  if (d > 0) { action = 'acheter'; why = `Projection ${a.projected.toLocaleString('fr-FR')} vues : passerait ${now.id} → ${next.id} au prochain recalcul.`; }
  else if (d < 0) { action = 'vendre'; why = `Le trafic retombe : passerait ${now.id} → ${next.id}. Vendre avant le recalcul.`; }
  else if (margin !== null && margin < 0.15 && a.trend > 1.1) { action = 'surveiller'; why = `À ${Math.round(margin * 100)} % du palier ${nextUp.id}, trafic en hausse (×${a.trend}).`; }
  return { currentTier: now.id, projectedTier: next.id, delta: d, action, why };
}
