// Calcul des opportunités (toutes les 12 h), uniquement à partir des statistiques publiques de Wikipédia.
import fs from 'node:fs';
import { analyse, verdict, tierOf, TIERS } from './rarity.js';
import { dailyViews, top, pageInfo, categoryMembers, dataPath, normTitle } from './wiki.js';

const file = dataPath('opportunities.json');
export const readOpportunities = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

async function evaluate(titles, now) {
  const out = [];
  await Promise.all(titles.map(async (t) => {
    try {
      const daily = await dailyViews(t, now);
      if (!daily.length) return;
      const a = analyse(daily, now);
      out.push({ title: t, ...a, ...verdict(a), spark: daily.slice(-30).map((d) => d.views) });
    } catch { /* article sans données : ignoré */ }
  }));
  return out;
}

export async function computeOpportunities(now = new Date(), log = console) {
  const t0 = Date.now();
  const y = now.getUTCFullYear(); const m = now.getUTCMonth() + 1;
  const prev = new Date(Date.UTC(y, m - 2, 1));

  // 1. Légendaires : qui entre, qui sort ?  (L ≈ top ~1700 articles du mois)
  const lastMonthTop = await top(prev.getUTCFullYear(), prev.getUTCMonth() + 1, 'all-days');
  const lastMonthSet = new Set(lastMonthTop.map((a) => a.article));
  const recentDays = [];
  for (let i = 2; i <= 6; i++) { const d = new Date(now.getTime() - i * 86_400_000); recentDays.push(top(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()).catch(() => [])); }
  const recent = (await Promise.all(recentDays)).flat();
  const recentSet = new Set(recent.map((a) => a.article));
  // Volumes bornés pour rester sous les limites de Wikimedia (~700 requêtes par calcul)
  const recentRank = new Map(); for (const a of recent) recentRank.set(a.article, Math.max(recentRank.get(a.article) || 0, a.views));
  const entrantsCand = [...recentSet].filter((t) => !lastMonthSet.has(t)).sort((a, b) => recentRank.get(b) - recentRank.get(a)).slice(0, 250);
  const fallersCand = lastMonthTop.map((a) => a.article).filter((t) => !recentSet.has(t)).slice(0, 200);
  const [entrantsAll, fallersAll] = await Promise.all([evaluate(entrantsCand, now), evaluate(fallersCand, now)]);
  const entrants = entrantsAll.filter((x) => x.delta > 0 || x.action === 'surveiller').sort((a, b) => b.projected - a.projected).slice(0, 60);
  const fallers = fallersAll.filter((x) => x.delta < 0).sort((a, b) => b.lastMonth - a.lastMonth).slice(0, 60);

  // 2. Saisonnier : légendaires du mois prochain l'an dernier, aujourd'hui encore peu consultées
  const next = new Date(Date.UTC(y - 1, m, 1)); // mois prochain, an dernier
  const seasonTop = (await top(next.getUTCFullYear(), next.getUTCMonth() + 1, 'all-days').catch(() => [])).filter((a) => !recentSet.has(a.article)).slice(0, 120);
  const seasonEval = await evaluate(seasonTop.map((a) => a.article), now);
  const lastYear = new Map(seasonTop.map((a) => [a.article, a.views]));
  const seasonal = seasonEval
    .map((x) => ({ ...x, lastYearViews: lastYear.get(x.title), lastYearTier: tierOf(lastYear.get(x.title)).id }))
    .filter((x) => tierOf(x.last30).min < tierOf(x.lastYearViews).min)
    .sort((a, b) => b.lastYearViews - a.lastYearViews).slice(0, 60);

  // 3. Pépites de duel (1 fois par semaine) : articles longs (attaque) et labellisés (défense) mais peu lus (pas chers)
  const prevRun = readOpportunities();
  let gems = prevRun?.gems || [];
  if (!prevRun?.gemsAt || Date.now() - prevRun.gemsAt > 7 * 86_400_000) {
    const members = [...new Set([...(await categoryMembers('Catégorie:Article de qualité')), ...(await categoryMembers('Catégorie:Bon article'))])];
    const info = await pageInfo(members);
    const longest = [...info.values()].sort((a, b) => b.length - a.length).slice(0, 150);
    const ev = await evaluate(longest.map((p) => normTitle(p.title)), now);
    gems = ev.map((x) => ({ ...x, ...info.get(x.title) }))
      .filter((x) => ['C', 'PC', 'R'].includes(x.currentTier))
      .sort((a, b) => b.length - a.length).slice(0, 80);
  }

  const result = {
    generatedAt: new Date().toISOString(),
    gemsAt: prevRun?.gemsAt && gems === prevRun.gems ? prevRun.gemsAt : Date.now(),
    month: MONTHS[m - 1], nextMonth: MONTHS[m % 12],
    tiers: TIERS, entrants, fallers, seasonal, gems,
    stats: { candidates: entrantsCand.length + fallersCand.length + seasonTop.length, seconds: Math.round((Date.now() - t0) / 1000) },
  };
  fs.writeFileSync(file, JSON.stringify(result));
  log.info?.(`opportunités : ${entrants.length} montées, ${fallers.length} chutes, ${seasonal.length} saisonnières, ${gems.length} pépites (${result.stats.seconds} s)`);
  return result;
}
