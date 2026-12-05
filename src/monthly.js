// Rareté exacte de toutes les cartes : fichiers mensuels complets de Wikimedia (« pageview complete »).
// Un fichier par mois (~4 Go compressés, tous les wikis, trié par wiki puis par titre) : on le lit en flux,
// on ne garde que fr.wikipedia et on s'arrête dès qu'on a dépassé ce bloc. Résultat dans data/views.db.
// Source : https://dumps.wikimedia.org/other/pageview_complete/readme.html
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { dataPath, isArticle } from './wiki.js';
import { TIERS, tierOf } from './rarity.js';

const UA = `wikimaster-helper/0.1 (${process.env.WIKI_CONTACT || 'outil personnel auto-heberge'})`;
// Nombre de cartes par rareté publié (relevé tiers du 15 oct. 2026) : sert à caler les seuils
export const PUBLISHED = { C: 1996056, PC: 522469, R: 180589, SR: 66591, UR: 11939, L: 1672 };

const db = new DatabaseSync(dataPath('views.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS monthly (month TEXT NOT NULL, title TEXT NOT NULL, views INTEGER NOT NULL, PRIMARY KEY (month, title)) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS monthly_views ON monthly (month, views DESC);
  CREATE TABLE IF NOT EXISTS meta (month TEXT PRIMARY KEY, stats TEXT NOT NULL);
`);

export const months = () => db.prepare('SELECT month, stats FROM meta ORDER BY month DESC').all().map((r) => ({ month: r.month, ...JSON.parse(r.stats) }));
export function viewsOf(title, month) {
  const m = month || months()[0]?.month;
  if (!m) return null;
  return db.prepare('SELECT views FROM monthly WHERE month = ? AND title = ?').get(m, title)?.views ?? 0;
}
/** Seuils calés sur les effectifs publiés (si un mois est importé), sinon les seuils de la presse. */
export function calibratedTiers() {
  const last = months()[0];
  return last?.calibrated ? TIERS.map((t) => ({ ...t, min: last.calibrated[t.id] ?? t.min })) : null;
}

let running = null;
export const importStatus = () => running;

export async function importMonth(month, log = console) {
  if (running) throw new Error('import déjà en cours');
  const [y, m] = month.split('-');
  const url = `https://dumps.wikimedia.org/other/pageview_complete/monthly/${y}/${month}/pageviews-${y}${m}-user.bz2`;
  running = { month, startedAt: Date.now(), lines: 0, articles: 0 };
  const ctrl = new AbortController();
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctrl.signal });
  if (!res.ok) { running = null; throw new Error(`HTTP ${res.status} ${url}`); }

  // Décompresseur : lbzip2 (multi-cœurs) s'il est installé, sinon bzip2 (variable DECOMPRESSOR ; pas BZIP2, que bzip2 lit comme ses options)
  // Priorité minimale (nice 19) : la décompression ne passe qu'après les autres services de la Pi
  const dec = spawn('nice', ['-n', '19', process.env.DECOMPRESSOR || 'lbzip2', '-dc'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let decErr = '';
  dec.stderr.on('data', (d) => { decErr += d; });
  // Quand on arrête la lecture (fin du bloc fr.wikipedia), l'écriture vers le décompresseur échoue : normal
  dec.stdin.on('error', () => {});
  dec.on('error', (e) => { decErr += e.message; });
  const pump = (async () => {
    try {
      for await (const chunk of res.body) {
        if (dec.stdin.destroyed) break;
        if (!dec.stdin.write(chunk)) {
          await new Promise((r) => {
            const done = () => { dec.stdin.off('drain', done); dec.stdin.off('close', done); r(); };
            dec.stdin.on('drain', done); dec.stdin.on('close', done);
          });
        }
      }
      dec.stdin.end();
    } catch { dec.stdin.destroy(); }
  })();

  db.exec('BEGIN');
  db.prepare('DELETE FROM monthly WHERE month = ?').run(month);
  const ins = db.prepare('INSERT INTO monthly (month, title, views) VALUES (?, ?, ?)');
  let cur = null; let sum = 0; let inBlock = false; let batch = 0;
  const flush = () => {
    if (cur && sum > 0 && isArticle(cur)) { ins.run(month, cur, sum); running.articles++; if (++batch >= 50_000) { db.exec('COMMIT'); db.exec('BEGIN'); batch = 0; } }
  };
  const rl = readline.createInterface({ input: dec.stdout, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      running.lines++;
      if (!line.startsWith('fr.wikipedia ')) {
        if (inBlock) break; // on a dépassé le bloc fr.wikipedia : inutile de lire la suite
        continue;
      }
      inBlock = true;
      // format : wiki titre page_id accès total_mensuel détail_quotidien
      const p = line.split(' ');
      if (p[2] === 'null') continue;
      const title = p[1]; const views = Number(p[4]) || 0;
      if (title !== cur) { flush(); cur = title; sum = 0; }
      sum += views;
    }
    flush();
    if (!inBlock) throw new Error(`aucune ligne fr.wikipedia lue ${decErr ? `(décompression : ${decErr.slice(0, 200)})` : ''}`);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    running = null;
    throw e;
  } finally {
    rl.close(); ctrl.abort(); dec.kill(); await pump.catch(() => {});
  }

  const stats = finalize(month, Math.round((Date.now() - running.startedAt) / 1000));
  log.info?.(`import ${month} : ${stats.articles} articles en ${stats.seconds} s`);
  running = null;
  return stats;
}

/**
 * Statistiques + calage des seuils, calculés en SQL (3,9 millions de lignes : pas question de tout charger
 * en mémoire). Seuil calé = vues du n-ième article, pour retrouver les effectifs publiés.
 */
export function finalize(month, seconds = null) {
  const counts = Object.fromEntries(TIERS.map((t) => [t.id, 0]));
  const bounds = TIERS.map((t, i) => [t.id, t.min, TIERS[i + 1]?.min ?? Number.MAX_SAFE_INTEGER]);
  for (const [id, lo, hi] of bounds) counts[id] = db.prepare('SELECT count(*) AS n FROM monthly WHERE month = ? AND views >= ? AND views < ?').get(month, lo, hi).n;
  const articles = Object.values(counts).reduce((x, y) => x + y, 0);
  const nth = (n) => db.prepare('SELECT views FROM monthly WHERE month = ? ORDER BY views DESC LIMIT 1 OFFSET ?').get(month, Math.max(0, n - 1))?.views ?? 0;
  const P = PUBLISHED;
  const calibrated = { C: 0, L: nth(P.L), UR: nth(P.L + P.UR), SR: nth(P.L + P.UR + P.SR), R: nth(P.L + P.UR + P.SR + P.R), PC: nth(P.L + P.UR + P.SR + P.R + P.PC) };
  const stats = { articles, counts, calibrated, seconds, importedAt: new Date().toISOString() };
  db.prepare('INSERT OR REPLACE INTO meta (month, stats) VALUES (?, ?)').run(month, JSON.stringify(stats));
  return stats;
}

/** Cartes qui changent de palier entre les deux derniers mois importés (les plus consultées d'abord). */
export function tierChanges(limit = 80) {
  const [a, b] = months();
  if (!a || !b) return null;
  const rows = db.prepare(`SELECT n.title, n.views AS now, COALESCE(o.views, 0) AS before FROM monthly n
    LEFT JOIN monthly o ON o.month = ? AND o.title = n.title WHERE n.month = ? AND n.views >= 5000 ORDER BY n.views DESC LIMIT 20000`).all(b.month, a.month);
  const up = []; const down = [];
  for (const r of rows) {
    const t1 = tierOf(r.before).id; const t2 = tierOf(r.now).id;
    if (t1 === t2) continue;
    (TIERS.findIndex((t) => t.id === t2) > TIERS.findIndex((t) => t.id === t1) ? up : down).push({ title: r.title, before: r.before, now: r.now, from: t1, to: t2 });
  }
  const lost = db.prepare(`SELECT o.title, o.views AS before, COALESCE(n.views, 0) AS now FROM monthly o
    LEFT JOIN monthly n ON n.month = ? AND n.title = o.title WHERE o.month = ? AND o.views >= 20000 AND COALESCE(n.views, 0) < 20000 ORDER BY o.views DESC LIMIT ?`).all(a.month, b.month, limit)
    .map((r) => ({ ...r, from: 'L', to: tierOf(r.now).id }));
  return { month: a.month, previous: b.month, up: up.slice(0, limit), down: [...lost, ...down].slice(0, limit) };
}

// ------------------------------------------------------------------ rotation (2 mois gardés)
// Le 2 de chaque mois : maintenance → suppression du mois le plus ancien → import du nouveau mois
// → indexation → test → rétablissement. Pendant ce temps, le site affiche une page de maintenance
// (data/maintenance.json, lu aussi par la carte du panel).
export const KEEP = 2;
const maintFile = dataPath('maintenance.json');
export const maintenanceState = () => { try { return JSON.parse(fs.readFileSync(maintFile, 'utf8')); } catch { return { active: false }; } };
function setMaint(m) { fs.writeFileSync(maintFile, JSON.stringify(m)); }
// Au démarrage : une maintenance restée « active » veut dire que le conteneur a été coupé en plein import
{
  const m = maintenanceState();
  if (m.active) setMaint({ ...m, active: false, finishedAt: new Date().toISOString(), result: `interrompu pendant « ${m.step} » (redémarrage)` });
}
let rotating = false;

/** Relance demandée depuis le panel : l'agent hôte dépose data/import-request.json. */
export function takeImportRequest() {
  const f = dataPath('import-request.json');
  if (!fs.existsSync(f)) return false;
  fs.rmSync(f, { force: true });
  return true;
}

/** Contrôle d'un mois importé : sinon on ne le garde pas. */
export function checkMonth(month) {
  const st = months().find((m) => m.month === month);
  if (!st) return 'statistiques absentes';
  if (st.articles < 1_000_000) return `trop peu d'articles (${st.articles})`;
  if (st.counts.L < 300 || st.counts.L > 10_000) return `nombre de Légendaires anormal (${st.counts.L})`;
  if (!st.calibrated?.L) return 'seuils calés absents';
  return null;
}

export function wantedMonths(now = new Date()) {
  return Array.from({ length: KEEP }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1 - i, 1)).toISOString().slice(0, 7));
}

/** À lancer régulièrement : ne fait quelque chose que s'il manque un mois ou s'il y en a un de trop. */
export async function ensureMonths(log = console, { manual = false } = {}) {
  if (rotating) return;
  const now = new Date();
  if (now.getUTCDate() < 2) return; // le fichier du mois précédent n'est publié que le 1er
  const want = wantedMonths(now);
  const have = months().map((m) => m.month);
  const stale = have.filter((m) => !want.includes(m));
  const missing = want.filter((m) => !have.includes(m)).sort();
  if (!stale.length && !missing.length) {
    if (manual) setMaint({ active: false, finishedAt: new Date().toISOString(), result: 'ok', steps: [{ label: `Rien à importer : ${want.join(' et ')} déjà à jour`, at: new Date().toISOString() }] });
    return;
  }
  rotating = true;
  const steps = [];
  const step = (label) => { steps.push({ label, at: new Date().toISOString() }); setMaint({ active: true, startedAt: steps[0].at, step: label, steps }); log.info?.(`[rotation] ${label}`); };
  let result = 'ok';
  try {
    step('Mise en maintenance');
    for (const m of stale) {
      step(`Suppression de ${m}`);
      db.prepare('DELETE FROM monthly WHERE month = ?').run(m);
      db.prepare('DELETE FROM meta WHERE month = ?').run(m);
    }
    for (const m of missing) {
      const rows = db.prepare('SELECT count(*) AS n FROM monthly WHERE month = ?').get(m).n;
      if (rows > 1_000_000) { step(`Finalisation de ${m} (déjà importé)`); finalize(m); } else { step(`Import de ${m}`); await importMonth(m, log); }
      step(`Indexation de ${m}`);
      db.exec('PRAGMA optimize');
      step(`Test de ${m}`);
      const bad = checkMonth(m);
      if (bad) {
        db.prepare('DELETE FROM monthly WHERE month = ?').run(m);
        db.prepare('DELETE FROM meta WHERE month = ?').run(m);
        throw new Error(`${m} rejeté : ${bad}`);
      }
    }
  } catch (e) {
    result = e.message;
    throw e;
  } finally {
    steps.push({ label: result === 'ok' ? 'Rétablissement des services' : `Échec : ${result} (nouvel essai dans 6 h)`, at: new Date().toISOString() });
    setMaint({ active: false, finishedAt: new Date().toISOString(), result, steps });
    rotating = false;
  }
}
