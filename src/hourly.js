// Articles « en train d'exploser » : fichiers horaires de Wikimedia (pageviews-AAAAMMJJ-HH0000.gz, ~50 Mo).
// Chaque heure, on lit l'heure précédente, on garde fr.wikipedia (ordinateur « fr » + mobile « fr.m ») et on
// compare à la moyenne horaire du mois dernier (base views.db). Pic = ≥ 500 vues dans l'heure et ≥ 15× la normale.
// Si la rareté est figée à l'obtention, ces pics sont des « fenêtres de tirage » Légendaire.
import fs from 'node:fs';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { Readable } from 'node:stream';
import { dataPath, isArticle } from './wiki.js';
import { viewsOf, months } from './monthly.js';
import { tierOf } from './rarity.js';

const UA = `wikimaster-helper/0.1 (${process.env.WIKI_CONTACT || 'outil personnel auto-heberge'})`;
const file = dataPath('exploding.json');
const MIN_HOUR = 500; const RATIO = 15; const KEEP_H = 48;
export const readExploding = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { items: [], hours: [] }; } };

async function hourViews(date) {
  const p = (n) => String(n).padStart(2, '0');
  const y = date.getUTCFullYear(); const mo = p(date.getUTCMonth() + 1); const d = p(date.getUTCDate()); const h = p(date.getUTCHours());
  const url = `https://dumps.wikimedia.org/other/pageviews/${y}/${y}-${mo}/pageviews-${y}${mo}${d}-${h}0000.gz`;
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10 * 60_000) });
  if (res.status === 404) return null; // pas encore publié
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  const views = new Map();
  const rl = readline.createInterface({ input: Readable.fromWeb(res.body).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  for await (const line of rl) {
    // format : code_domaine titre vues octets ; « fr » = fr.wikipedia ordinateur, « fr.m » = mobile
    if (!(line.startsWith('fr ') || line.startsWith('fr.m '))) continue;
    const [, title, v] = line.split(' ');
    if (!isArticle(title)) continue;
    views.set(title, (views.get(title) || 0) + Number(v));
  }
  return views;
}

export async function scanHour(log = console, at = new Date()) {
  const hour = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate(), at.getUTCHours() - 2));
  const key = hour.toISOString().slice(0, 13);
  const state = readExploding();
  if (state.hours.includes(key)) return state;
  const views = await hourViews(hour);
  if (!views) return state;
  const lastMonth = months()[0];
  const hoursInMonth = lastMonth ? new Date(Date.UTC(Number(lastMonth.month.slice(0, 4)), Number(lastMonth.month.slice(5, 7)), 0)).getUTCDate() * 24 : 720;
  const items = new Map(state.items.map((i) => [i.title, i]));
  for (const [title, v] of views) {
    if (v < MIN_HOUR) continue;
    const month = lastMonth ? viewsOf(title, lastMonth.month) : 0;
    const base = Math.max(1, month / hoursInMonth);
    if (v < RATIO * base) continue;
    const prev = items.get(title);
    items.set(title, {
      title, hourViews: v, baseHour: Math.round(base), ratio: Math.round(v / base),
      lastMonth: month, tierLastMonth: tierOf(month).id,
      // Rythme actuel sur 24 h, projeté sur un mois : idée de la rareté des exemplaires tirés pendant le pic
      tierAtPeak: tierOf(v * 24 * 30).id,
      firstSeen: prev?.firstSeen || key, lastSeen: key, peak: Math.max(v, prev?.peak || 0),
    });
  }
  const cutoff = new Date(Date.now() - KEEP_H * 3600_000).toISOString().slice(0, 13);
  const out = {
    updatedAt: new Date().toISOString(),
    hours: [...state.hours, key].filter((h) => h >= cutoff).slice(-KEEP_H),
    items: [...items.values()].filter((i) => i.lastSeen >= cutoff).sort((a, b) => b.lastSeen.localeCompare(a.lastSeen) || b.ratio - a.ratio).slice(0, 100),
  };
  fs.writeFileSync(file, JSON.stringify(out));
  log.info?.(`heure ${key} : ${views.size} articles lus, ${out.items.filter((i) => i.lastSeen === key).length} pics`);
  return out;
}
