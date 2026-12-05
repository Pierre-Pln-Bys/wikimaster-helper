import path from 'node:path';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { assertAuthConfigured, authHook } from './auth.js';
import { analyse, verdict, TIERS } from './rarity.js';
import { dailyViews, pageInfo, normTitle } from './wiki.js';
import { computeOpportunities, readOpportunities } from './jobs.js';
import * as portfolio from './portfolio.js';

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

async function card(title) {
  const t = normTitle(title);
  const [daily, info] = await Promise.all([dailyViews(t), pageInfo([t])]);
  const meta = info.get(t) || [...info.values()][0] || null;
  if (!daily.length && !meta) return null;
  const a = analyse(daily);
  return { title: meta?.title || t.replace(/_/g, ' '), key: t, length: meta?.length ?? null, quality: meta?.quality ?? '', ...a, ...verdict(a), daily };
}

app.get('/api/card', async (req, reply) => {
  const title = String(req.query.title || '').trim();
  if (!title || title.length > 200) return reply.code(400).send({ error: 'titre requis' });
  const c = await card(title);
  return c || reply.code(404).send({ error: 'Article introuvable sur Wikipédia FR' });
});

app.get('/api/opportunities', async () => readOpportunities() || { pending: true, tiers: TIERS });

app.get('/api/portfolio', async () => {
  const items = portfolio.list();
  const enriched = await Promise.all(items.map(async (i) => {
    if (i.status === 'vendue') return i;
    try { const daily = await dailyViews(i.title); const a = analyse(daily); return { ...i, ...a, ...verdict(a), spark: daily.slice(-30).map((d) => d.views) }; } catch { return i; }
  }));
  return enriched;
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

await app.listen({ port: Number(process.env.PORT || 3090), host: process.env.HOST || '127.0.0.1' });
