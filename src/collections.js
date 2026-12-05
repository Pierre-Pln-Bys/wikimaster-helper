// Collections thématiques : membres d'une catégorie Wikipédia + rareté de chacun (base mensuelle complète,
// sinon API) + cartes déjà possédées. Ex. « Planète du Système solaire », « Président de la République française ».
import { categoryMembers } from './wiki.js';
import { viewsOf, months } from './monthly.js';
import { tierOf } from './rarity.js';
import { list as portfolio } from './portfolio.js';

export const SUGGESTED = [
  'Planète du système solaire', 'Président de la République française', 'Pape', 'Gare à Paris',
  "État membre de l'Union européenne", 'Élément chimique', 'Sept Merveilles du monde', 'Album des Beatles',
  'Film de Pixar Animation Studios', 'Roi de France', 'Peintre impressionniste', 'Race de chien', 'Dinosaure',
  'Club de football en France',
];

const WIKI = 'https://fr.wikipedia.org/w/api.php';
const UA = `wikimaster-helper/0.1 (${process.env.WIKI_CONTACT || 'outil personnel auto-heberge'})`;
/** Nom approximatif → vraie catégorie (recherche dans l'espace « Catégorie »). */
async function findCategory(name) {
  const q = new URLSearchParams({ action: 'query', list: 'search', srnamespace: '14', srlimit: '1', format: 'json', srsearch: name });
  const j = await (await fetch(`${WIKI}?${q}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10_000) })).json();
  return j?.query?.search?.[0]?.title || null;
}

export async function collection(name) {
  let cat = `Catégorie:${String(name).replace(/^Catégorie:/i, '').trim()}`;
  let titles = (await categoryMembers(cat, 400)).slice(0, 400);
  if (!titles.length) { const found = await findCategory(name); if (found) { cat = found; titles = (await categoryMembers(cat, 400)).slice(0, 400); } }
  // Beaucoup de catégories rangent leurs articles dans des sous-catégories : on descend d'un niveau
  if (titles.length < 50) {
    const subs = (await categoryMembers(cat, 30, '14')).slice(0, 30);
    for (const sc of subs) {
      if (titles.length >= 400) break;
      titles.push(...(await categoryMembers(`Catégorie:${sc.replace(/^Catégorie:/, '').replace(/_/g, ' ')}`, 200)));
    }
    titles = [...new Set(titles)].slice(0, 400);
  }
  if (!titles.length) throw new Error(`catégorie vide ou introuvable : ${cat}`);
  const owned = new Set(portfolio().filter((i) => i.status === 'possedee').map((i) => i.title));
  const hasMonth = months().length > 0;
  const cards = titles.map((t) => {
    const v = hasMonth ? viewsOf(t) : null;
    return { title: t, views: v, tier: v == null ? null : tierOf(v).id, owned: owned.has(t) };
  }).sort((a, b) => (b.views ?? 0) - (a.views ?? 0));
  const counts = {};
  for (const c of cards) if (c.tier) counts[c.tier] = (counts[c.tier] || 0) + 1;
  return { category: cat, size: cards.length, owned: cards.filter((c) => c.owned).length, counts, exact: hasMonth, cards };
}
