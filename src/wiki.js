// Client des API publiques Wikimedia (statistiques de vues, infos d'articles).
// Usage autorisé et documenté : https://wikimedia.org/api/rest_v1/ — User-Agent explicite, débit modéré.
import fs from 'node:fs';
import path from 'node:path';

// Politique Wikimedia (https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits) :
//  - sans contact dans le User-Agent : 10 requêtes/min ; avec une URL ou un e-mail de contact : 200/min
//  - 3 requêtes simultanées au plus, respecter Retry-After sur les 429
const CONTACT = process.env.WIKI_CONTACT || '';
const UA = `wikimaster-helper/0.1 (${CONTACT || 'outil personnel auto-heberge'})`;
const PER_MIN = Number(process.env.WIKI_RATE_PER_MIN || (CONTACT ? 150 : 8));
const REST = 'https://wikimedia.org/api/rest_v1/metrics/pageviews';
const WIKI = 'https://fr.wikipedia.org/w/api.php';
const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
fs.mkdirSync(DATA_DIR, { recursive: true });

// File d'attente : 3 requêtes en parallèle au plus, et PER_MIN requêtes par minute
let active = 0; const queue = [];
let nextAt = 0; let pausedUntil = 0;
const slot = () => new Promise((res) => { if (active < 3) { active++; res(); } else queue.push(res); });
const release = () => { const n = queue.shift(); if (n) n(); else active--; };
async function pace() {
  const now = Date.now();
  const at = Math.max(now, nextAt, pausedUntil);
  nextAt = at + 60_000 / PER_MIN;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

async function get(url) {
  await slot();
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      await pace();
      const res = await fetch(url, { headers: { 'User-Agent': UA, 'Api-User-Agent': UA }, signal: AbortSignal.timeout(15_000) });
      stats.requests++;
      // Toujours consommer le corps, sinon la connexion reste occupée et la file se bloque
      if (res.status === 404) { await res.body?.cancel(); return null; }
      if (res.status === 429 || res.status >= 500) {
        stats.retries++;
        // Retry-After en secondes, sinon 5 s puis attente exponentielle ; met toute la file en pause
        const wait = (Number(res.headers.get('retry-after')) || 5 * 2 ** attempt) * 1000;
        pausedUntil = Math.max(pausedUntil, Date.now() + wait);
        await res.body?.cancel();
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      return res.json();
    }
    throw new Error(`échec répété ${url}`);
  } finally { release(); }
}

export const stats = { requests: 0, retries: 0 };

// Cache mémoire (les vues quotidiennes ne changent qu'une fois par jour)
const cache = new Map();
const cached = async (key, ttlMs, fn) => {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 5000) cache.delete(cache.keys().next().value);
  return value;
};

const fmt = (d) => d.toISOString().slice(0, 10).replaceAll('-', '');
export const normTitle = (t) => String(t).trim().replace(/ /g, '_').replace(/^./, (c) => c.toUpperCase());
export const isArticle = (t) => !/^(Spécial|Wikipédia|Fichier|Portail|Catégorie|Aide|Modèle|Projet|Utilisateur|Discussion|Special)[:_]/.test(t) && t !== 'Accueil_principal' && t !== '-';

/** Vues quotidiennes (humains uniquement) sur ~65 jours : [{ date, views }] */
export function dailyViews(title, now = new Date()) {
  const t = normTitle(title);
  return cached(`d:${t}`, 3 * 3600_000, async () => {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1));
    const end = new Date(now.getTime() - 86_400_000);
    const j = await get(`${REST}/per-article/fr.wikipedia.org/all-access/user/${encodeURIComponent(t)}/daily/${fmt(start)}/${fmt(end)}`);
    return (j?.items || []).map((x) => ({ date: `${x.timestamp.slice(0, 4)}-${x.timestamp.slice(4, 6)}-${x.timestamp.slice(6, 8)}`, views: x.views }));
  });
}

/** Top 1000 d'un jour ou d'un mois (day = 'all-days') */
export function top(year, month, day) {
  const mm = String(month).padStart(2, '0'); const dd = day === 'all-days' ? day : String(day).padStart(2, '0');
  return cached(`t:${year}${mm}${dd}`, 12 * 3600_000, async () => {
    const j = await get(`${REST}/top/fr.wikipedia.org/all-access/${year}/${mm}/${dd}`);
    return (j?.items?.[0]?.articles || []).filter((a) => isArticle(a.article));
  });
}

/** Infos d'articles par lots de 50 : longueur (≈ attaque), AdQ/BA (≈ défense), redirection */
export async function pageInfo(titles) {
  const out = new Map();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const q = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', redirects: '1', prop: 'info|categories',
      clcategories: 'Catégorie:Article de qualité|Catégorie:Bon article', cllimit: 'max', titles: batch.map((t) => t.replace(/_/g, ' ')).join('|') });
    const j = await get(`${WIKI}?${q}`);
    for (const p of j?.query?.pages || []) {
      if (p.missing) continue;
      const cats = (p.categories || []).map((c) => c.title);
      out.set(normTitle(p.title), {
        title: p.title, length: p.length,
        quality: cats.some((c) => c.includes('qualité')) ? 'AdQ' : cats.some((c) => c.includes('Bon article')) ? 'BA' : '',
      });
    }
  }
  return out;
}

/** Membres d'une catégorie (espace principal) */
export async function categoryMembers(cat, max = 6000, ns = '0') {
  const titles = []; let cont = {};
  while (titles.length < max) {
    const q = new URLSearchParams({ action: 'query', format: 'json', list: 'categorymembers', cmtitle: cat, cmnamespace: ns, cmlimit: '500', ...cont });
    const j = await get(`${WIKI}?${q}`);
    titles.push(...(j?.query?.categorymembers || []).map((m) => normTitle(m.title)));
    if (!j?.continue) break;
    cont = { cmcontinue: j.continue.cmcontinue };
  }
  return titles;
}

export const dataPath = (f) => path.join(DATA_DIR, f);
