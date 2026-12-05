import path from 'node:path';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { assertAuthConfigured, authHook } from './auth.js';
import { analyse, verdict, TIERS } from './rarity.js';
import { dailyViews, pageInfo, normTitle } from './wiki.js';
import { computeOpportunities, readOpportunities } from './jobs.js';
import * as portfolio from './portfolio.js';
import { quiz } from './quiz.js';
import { months, viewsOf, calibratedTiers, tierChanges, importStatus, ensureMonths, maintenanceState, takeImportRequest, PUBLISHED } from './monthly.js';
import { scanHour, readExploding } from './hourly.js';
import { collection, SUGGESTED } from './collections.js';
import { tierOf as tierOfViews } from './rarity.js';

assertAuthConfigured();
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const app = Fastify({ logger: { level: 'info' } });
app.addHook('onRequest', authHook);
app.addHook('onSend', async (req, reply, payload) => {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('Referrer-Policy', 'no-referrer');
  reply.header('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  reply.header('Cache-Control', 'no-cache');
  return payload;
});

app.get('/healthz', async () => ({ ok: true }));

// Maintenance (rotation mensuelle des données) : tout le site renvoie une page d'attente
const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
app.addHook('onRequest', async (req, reply) => {
  const m = maintenanceState();
  if (!m.active || req.url === '/healthz' || /^\/(base|app)\.css/.test(req.url)) return;
  const imp = importStatus();
  if (req.url.startsWith('/api/')) return reply.code(503).header('Retry-After', '300').send({ maintenance: true, step: m.step, import: imp });
  const progress = imp ? ` · ${(imp.lines / 1e6).toFixed(0)} M lignes lues, ${(imp.articles / 1e6).toFixed(2)} M articles` : '';
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="30"><title>Maintenance · WikiMaster</title><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/app.css"></head>
<body><main class="maint"><h1>🛠️ Maintenance en cours</h1>
<p>Mise à jour mensuelle des vues Wikipédia (2 mois gardés). Le site revient tout seul à la fin.</p>
<ol>${m.steps.map((s) => `<li>${esc(s.label)} <small>${esc(new Date(s.at).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris' }))}</small></li>`).join('')}</ol>
<p><small>Étape en cours : ${esc(m.step)}${esc(progress)} · page rechargée toutes les 30 s</small></p></main></body></html>`;
  return reply.code(503).header('Retry-After', '300').type('text/html; charset=utf-8').send(html);
});

async function card(title) {
  const t = normTitle(title);
  const [daily, info] = await Promise.all([dailyViews(t), pageInfo([t])]);
  const meta = info.get(t) || [...info.values()][0] || null;
  if (!daily.length && !meta) return null;
  const a = analyse(daily);
  // Mois complet exact (fichier Wikimedia) + rareté avec les seuils calés sur les effectifs publiés
  const m = months()[0];
  const exact = m ? { month: m.month, views: viewsOf(t, m.month) } : null;
  const cal = calibratedTiers();
  if (exact) exact.tier = tierOfViews(exact.views).id;
  if (exact && cal) exact.calibratedTier = tierOfViews(exact.views, cal).id;
  return { title: meta?.title || t.replace(/_/g, ' '), key: t, length: meta?.length ?? null, quality: meta?.quality ?? '', ...a, ...verdict(a), exact, daily };
}

app.get('/api/card', async (req, reply) => {
  const title = String(req.query.title || '').trim();
  if (!title || title.length > 200) return reply.code(400).send({ error: 'titre requis' });
  const c = await card(title);
  return c || reply.code(404).send({ error: 'Article introuvable sur Wikipédia FR' });
});

app.get('/api/quiz', async (req, reply) => {
  const title = String(req.query.title || '').trim();
  if (!title || title.length > 200) return reply.code(400).send({ error: 'titre requis' });
  try { return await quiz(title); } catch (e) { return reply.code(404).send({ error: e.message }); }
});

app.get('/api/month', async () => ({ months: months(), published: PUBLISHED, calibrated: calibratedTiers(), changes: tierChanges(), importing: importStatus() }));
app.get('/api/exploding', async () => readExploding());
app.get('/api/collections', async () => ({ suggested: SUGGESTED }));
app.get('/api/collection', async (req, reply) => {
  const name = String(req.query.name || '').trim();
  if (!name || name.length > 150) return reply.code(400).send({ error: 'catégorie requise' });
  try { return await collection(name); } catch (e) { return reply.code(404).send({ error: e.message }); }
});

app.get('/api/opportunities', async () => readOpportunities() || { pending: true, tiers: TIERS });

const DAY = 86_400_000;
app.get('/api/portfolio', async () => {
  const items = portfolio.list();
  const enriched = await Promise.all(items.map(async (i) => {
    if (i.status === 'vendue') return i;
    try {
      const daily = await dailyViews(i.title); const a = analyse(daily); const v = verdict(a);
      // À revérifier : carte possédée depuis 3 semaines, rareté notée à l'obtention, et le trafic la mettrait
      // aujourd'hui dans un autre palier → si le jeu affiche toujours l'ancienne, la rareté est figée.
      const age = Date.now() - new Date(i.createdAt).getTime();
      const needsCheck = i.status === 'possedee' && i.gameRarity && !i.laterRarity && age > 21 * DAY && v.currentTier !== i.gameRarity;
      return { ...i, ...a, ...v, needsCheck, spark: daily.slice(-30).map((d) => d.views) };
    } catch { return i; }
  }));
  return enriched;
});

// Bilan de l'hypothèse « rareté figée à l'obtention »
app.get('/api/frozen', async () => {
  const checked = portfolio.list().filter((i) => i.gameRarity && i.laterRarity && i.modelTierAtCheck && i.modelTierAtCheck !== i.gameRarity);
  const same = checked.filter((i) => i.laterRarity === i.gameRarity).length;
  const changed = checked.length - same;
  const verdictTxt = !checked.length ? 'pas encore de vérification' : changed === 0 ? 'figée (toutes les cartes vérifiées ont gardé leur rareté)' : same === 0 ? 'NON figée : la rareté suit le trafic' : 'mitigé : à creuser';
  return { checked: checked.length, same, changed, verdict: verdictTxt, frozen: checked.length ? changed === 0 : null };
});

const jsonOnly = async (req, reply) => { if (!String(req.headers['content-type'] || '').startsWith('application/json')) return reply.code(415).send(); };
app.post('/api/portfolio', { preHandler: jsonOnly, schema: { body: { type: 'object', additionalProperties: true, required: ['title'],
  properties: { id: { type: 'string', maxLength: 64 }, title: { type: 'string', maxLength: 200 }, status: { type: 'string' }, gameRarity: { type: 'string' },
    buyPrice: { type: ['number', 'string', 'null'] }, sellPrice: { type: ['number', 'string', 'null'] }, note: { type: 'string', maxLength: 300 } } } } },
async (req, reply) => { try { return portfolio.upsert(req.body); } catch (e) { return reply.code(400).send({ error: e.message }); } });
app.delete('/api/portfolio/:id', async (req) => portfolio.remove(req.params.id));

app.register(fastifyStatic, { root: path.join(ROOT, 'public'), index: 'index.html' });

// Opportunités : au démarrage (si absentes ou vieilles de plus de 12 h) puis toutes les 12 h
let running = false;
const run = async () => {
  if (running) return; running = true;
  try { await computeOpportunities(new Date(), app.log); } catch (e) { app.log.error(`opportunités : ${e.message}`); } finally { running = false; }
};
const prev = readOpportunities();
if (!prev || Date.now() - new Date(prev.generatedAt).getTime() > 12 * 3600_000) setTimeout(run, 3_000);
setInterval(run, 12 * 3600_000).unref();

// Fichiers complets : dernier mois (et le précédent) importés le 2 du mois ; vérification toutes les 6 h
const JOBS = process.env.DISABLE_JOBS !== '1';
const monthly = () => (JOBS ? ensureMonths(app.log) : Promise.resolve()).catch((e) => app.log.error(`import mensuel : ${e.message}`));
setTimeout(monthly, 60_000);
// Relance manuelle depuis le panel (bouton « Relancer l'import »)
setInterval(() => {
  if (!JOBS || !takeImportRequest()) return;
  app.log.info('relance manuelle de l’import mensuel');
  ensureMonths(app.log, { manual: true }).catch((e) => app.log.error(`import mensuel : ${e.message}`));
}, 15_000).unref();
setInterval(monthly, 6 * 3600_000).unref();
// Pics horaires : on tente toutes les 15 min (chaque heure n'est lue qu'une fois)
const hourly = () => (JOBS ? scanHour(app.log) : Promise.resolve()).catch((e) => app.log.warn(`pics horaires : ${e.message}`));
setTimeout(hourly, 90_000);
setInterval(hourly, 15 * 60_000).unref();

await app.listen({ port: Number(process.env.PORT || 3090), host: process.env.HOST || '127.0.0.1' });
