// Interface : recherche d'une carte, opportunités, suivi manuel. DOM via createElement (CSP stricte).
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const nf = (n) => (n == null ? '—' : Number(n).toLocaleString('fr-FR'));
const SVG = 'http://www.w3.org/2000/svg';
const wikiUrl = (t) => `https://fr.wikipedia.org/wiki/${encodeURIComponent(t.replace(/ /g, '_'))}`;

async function api(url, opts = {}) {
  const res = await fetch(url, { credentials: 'same-origin', redirect: 'manual', ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  if (res.type === 'opaqueredirect') throw new Error('session expirée : recharge la page');
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

function spark(values, w = 120, h = 28) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.setAttribute('class', 'spark'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('aria-hidden', 'true');
  if (!values?.length) return svg;
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => `${((i / Math.max(1, values.length - 1)) * w).toFixed(1)},${(h - 2 - (v / max) * (h - 4)).toFixed(1)}`);
  const line = document.createElementNS(SVG, 'polyline');
  line.setAttribute('points', pts.join(' ')); line.setAttribute('fill', 'none'); line.setAttribute('stroke', 'var(--accent)'); line.setAttribute('stroke-width', '1.5');
  svg.append(line);
  return svg;
}
const tier = (id) => el('span', `tier ${id}`, id);
const action = (a) => el('span', `act ${a}`, a);

// ------------------------------------------------------------------ recherche
function kpi(label, value) { const k = el('div', 'kpi'); k.append(el('div', 'l', label), el('div', 'v', value)); return k; }

function renderCard(c) {
  const box = el('div', 'card cardview');
  const h = el('h2'); const a = el('a', null, c.title); a.href = wikiUrl(c.title); a.target = '_blank'; a.rel = 'noopener noreferrer';
  h.append(a, ' ', tier(c.currentTier), ' → ', tier(c.projectedTier));
  const v = el('p'); v.append(action(c.action), ` · ${c.why}`);
  const k = el('div', 'kpis');
  k.append(
    kpi('Mois dernier', nf(c.lastMonth)), kpi('30 derniers jours', nf(c.last30)),
    kpi(`Ce mois (${c.daysSeen} j)`, nf(c.mtd)), kpi('Projection du mois', nf(c.projected)),
    kpi('Tendance 7 j', `×${c.trend}`), kpi('Longueur (attaque)', c.length ? `${nf(c.length)} o` : '—'),
    kpi('Label (défense)', c.quality || 'aucun'),
  );
  const add = el('button', 'ghost', '+ Ajouter à mon suivi'); add.type = 'button';
  add.addEventListener('click', async () => { await api('/api/portfolio', { method: 'POST', body: JSON.stringify({ title: c.key, status: 'suivi' }) }); add.textContent = 'Ajoutée ✓'; loadMine(); });
  box.append(h, v, k, spark(c.daily.map((d) => d.views), 600, 60), add);
  return box;
}

$('search').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('q').value.trim(); if (!q) return;
  $('card').replaceChildren(el('p', 'note', 'Analyse…'));
  try { $('card').replaceChildren(renderCard(await api(`/api/card?title=${encodeURIComponent(q)}`))); }
  catch (err) { $('card').replaceChildren(el('p', 'note warn', err.message)); }
});

// ------------------------------------------------------------------ opportunités
function table(rows, cols) {
  const wrap = el('div', 'card t-wrap'); const t = el('table', 't'); const head = el('tr');
  for (const c of cols) head.append(el('th', c.cls || '', c.label));
  t.append(head);
  for (const r of rows) {
    const tr = el('tr');
    for (const c of cols) { const td = el('td', c.cls || ''); const v = c.render(r); if (v instanceof Node) td.append(v); else td.textContent = v; tr.append(td); }
    t.append(tr);
  }
  if (!rows.length) { const tr = el('tr'); const td = el('td', 'empty', 'Rien pour l’instant.'); td.colSpan = cols.length; tr.append(td); t.append(tr); }
  wrap.append(t); return wrap;
}
const titleCell = (r) => { const a = el('a', null, (r.title || '').replace(/_/g, ' ')); a.href = '#'; a.addEventListener('click', (e) => { e.preventDefault(); $('q').value = a.textContent; $('search').requestSubmit(); window.scrollTo({ top: 0, behavior: 'smooth' }); }); return a; };
const tiers = (r) => { const s = el('span'); s.append(tier(r.currentTier), ' → ', tier(r.projectedTier)); return s; };
const sparkCell = (r) => spark(r.spark || []);

function block(title, why, rows, cols) {
  const b = el('div', 'block'); const h = el('h2', null, title); b.append(h, el('p', 'why', why), table(rows, cols)); return b;
}

async function loadOpps() {
  const box = $('tab-opps');
  try {
    const o = await api('/api/opportunities');
    if (o.pending) { box.replaceChildren(el('p', 'note', 'Premier calcul en cours (1 à 3 minutes)… recharge la page ensuite.')); return; }
    $('updated').textContent = `Opportunités calculées le ${new Date(o.generatedAt).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })} · statistiques publiques de Wikipédia FR`;
    box.replaceChildren(
      block('Montées vers Légendaire', 'Pas légendaires le mois dernier, projetées au-dessus de 20 000 vues ce mois-ci. Acheter avant le recalcul.', o.entrants, [
        { label: 'Carte', render: titleCell }, { label: 'Rareté', render: tiers }, { label: 'Mois dernier', cls: 'n', render: (r) => nf(r.lastMonth) },
        { label: 'Projection', cls: 'n', render: (r) => nf(r.projected) }, { label: 'Tendance', cls: 'n', render: (r) => `×${r.trend}` }, { label: '30 j', cls: 'hide-sm', render: sparkCell }]),
      block('Chutes probables', 'Légendaires le mois dernier, mais le pic est retombé. Si tu en as, vendre maintenant.', o.fallers, [
        { label: 'Carte', render: titleCell }, { label: 'Rareté', render: tiers }, { label: 'Mois dernier', cls: 'n', render: (r) => nf(r.lastMonth) },
        { label: 'Projection', cls: 'n', render: (r) => nf(r.projected) }, { label: '30 j', cls: 'hide-sm', render: sparkCell }]),
      block(`Saisonnier : à préparer pour ${o.nextMonth}`, `Légendaires ou ultra rares en ${o.nextMonth} l'an dernier, encore calmes aujourd'hui. Acheter tôt, revendre pendant le pic.`, o.seasonal, [
        { label: 'Carte', render: titleCell }, { label: `${o.nextMonth} N-1`, cls: 'n', render: (r) => nf(r.lastYearViews) }, { label: 'Alors', render: (r) => tier(r.lastYearTier) },
        { label: '30 derniers j', cls: 'n', render: (r) => nf(r.last30) }, { label: 'Aujourd’hui', render: (r) => tier(r.currentTier) }]),
      block('Pépites de duel', 'Articles très longs (attaque) et labellisés (défense), mais peu lus : cartes communes donc bon marché, et fortes en duel.', o.gems, [
        { label: 'Carte', render: titleCell }, { label: 'Rareté', render: (r) => tier(r.currentTier) }, { label: 'Longueur', cls: 'n', render: (r) => `${nf(r.length)} o` },
        { label: 'Label', render: (r) => r.quality || '—' }, { label: 'Vues / mois', cls: 'n', render: (r) => nf(r.lastMonth) }]),
    );
  } catch (err) { box.replaceChildren(el('p', 'note warn', err.message)); }
}

// ------------------------------------------------------------------ mon suivi
const STATUS = { suivi: 'Surveillée', possedee: 'Possédée', vendue: 'Vendue' };
function input(name, ph, type = 'text') { const i = el('input'); i.name = name; i.placeholder = ph; i.type = type; if (type === 'number') { i.min = '0'; i.inputMode = 'numeric'; } return i; }
function select(name, options, value) { const s = el('select'); s.name = name; for (const [v, l] of options) { const o = el('option', null, l); o.value = v; if (v === value) o.selected = true; s.append(o); } return s; }

async function loadMine() {
  const box = $('tab-mine');
  let items;
  try { items = await api('/api/portfolio'); } catch (err) { box.replaceChildren(el('p', 'note warn', err.message)); return; }
  const form = el('form', 'card mine-form');
  const title = input('title', 'Carte (article)'); title.required = true;
  form.append(title, select('status', Object.entries(STATUS), 'possedee'),
    select('gameRarity', [['', 'Rareté en jeu ?'], ['C', 'C'], ['PC', 'PC'], ['R', 'R'], ['SR', 'SR'], ['UR', 'UR'], ['L', 'L']], ''),
    input('buyPrice', 'Prix d’achat', 'number'), input('sellPrice', 'Prix de vente', 'number'));
  const ok = el('button', 'primary', 'Ajouter'); ok.type = 'submit'; form.append(ok);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(form));
    try { await api('/api/portfolio', { method: 'POST', body: JSON.stringify(body) }); loadMine(); } catch (err) { alert(err.message); }
  });

  // bilan
  const sold = items.filter((i) => i.status === 'vendue' && i.buyPrice != null && i.sellPrice != null);
  const pnl = sold.reduce((s, i) => s + i.sellPrice - i.buyPrice, 0);
  const rated = items.filter((i) => i.gameRarity && i.currentTier);
  const agree = rated.filter((i) => i.gameRarity === i.currentTier).length;
  const summary = el('p', 'note');
  summary.textContent = `${items.filter((i) => i.status === 'possedee').length} possédée(s) · bénéfice réalisé : ${pnl >= 0 ? '+' : ''}${nf(pnl)} WikiBidous sur ${sold.length} vente(s)`
    + (rated.length ? ` · modèle de rareté d’accord avec le jeu sur ${agree}/${rated.length} carte(s)` : ' · indique la rareté vue en jeu pour vérifier le modèle');

  const rows = [...items].sort((a, b) => ({ possedee: 0, suivi: 1, vendue: 2 }[a.status] - { possedee: 0, suivi: 1, vendue: 2 }[b.status]));
  const t = table(rows, [
    { label: 'Carte', render: titleCell },
    { label: 'Statut', render: (r) => STATUS[r.status] },
    { label: 'Jeu / modèle', render: (r) => { const s = el('span'); if (r.gameRarity) s.append(tier(r.gameRarity), ' / '); if (r.currentTier) s.append(tier(r.currentTier)); return s; } },
    { label: 'Conseil', render: (r) => (r.action ? action(r.action) : '—') },
    { label: 'Achat', cls: 'n', render: (r) => nf(r.buyPrice) },
    { label: 'Vente', cls: 'n', render: (r) => nf(r.sellPrice) },
    { label: 'Résultat', cls: 'n', render: (r) => { if (r.buyPrice == null || r.sellPrice == null) return '—'; const d = r.sellPrice - r.buyPrice; return el('span', `pl ${d >= 0 ? 'pos' : 'neg'}`, `${d >= 0 ? '+' : ''}${nf(d)}`); } },
    { label: '', render: (r) => {
      const s = el('span');
      if (r.status !== 'vendue') {
        const sell = el('button', 'mini-btn', 'Vendue'); sell.type = 'button';
        sell.addEventListener('click', async () => { const p = prompt(`Prix de vente de « ${r.title.replace(/_/g, ' ')} » ?`); if (p == null) return; await api('/api/portfolio', { method: 'POST', body: JSON.stringify({ ...r, status: 'vendue', sellPrice: p }) }); loadMine(); });
        s.append(sell, ' ');
      }
      const del = el('button', 'mini-btn', '×'); del.type = 'button'; del.setAttribute('aria-label', 'Retirer');
      del.addEventListener('click', async () => { await fetch(`/api/portfolio/${encodeURIComponent(r.id)}`, { method: 'DELETE', credentials: 'same-origin' }); loadMine(); });
      s.append(del); return s;
    } },
  ]);
  box.replaceChildren(form, summary, t);
}

// ------------------------------------------------------------------ onglets
for (const b of document.querySelectorAll('[data-tab]')) {
  b.addEventListener('click', () => {
    for (const x of document.querySelectorAll('[data-tab]')) x.setAttribute('aria-selected', String(x === b));
    for (const id of ['opps', 'mine', 'strat']) $(`tab-${id}`).hidden = id !== b.dataset.tab;
  });
}
loadOpps();
loadMine();
