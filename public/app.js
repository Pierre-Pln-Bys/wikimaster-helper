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
  const ex = el('p', 'note');
  if (c.exact) {
    ex.append(`Mois complet ${c.exact.month} (fichier Wikimedia) : ${nf(c.exact.views)} vues → `, tier(c.exact.tier));
    if (c.exact.calibratedTier && c.exact.calibratedTier !== c.exact.tier) ex.append(' · avec seuils calés : ', tier(c.exact.calibratedTier));
  }
  const add = el('button', 'ghost', '+ Ajouter à mon suivi'); add.type = 'button';
  add.addEventListener('click', async () => { await api('/api/portfolio', { method: 'POST', body: JSON.stringify({ title: c.key, status: 'suivi' }) }); add.textContent = 'Ajoutée ✓'; loadMine(); });
  const train = el('button', 'ghost', 'S’entraîner au quiz de cette carte'); train.type = 'button';
  const qbox = el('div', 'quiz');
  train.addEventListener('click', () => startQuiz(c.key, qbox));
  const actions = el('div', 'kd-foot'); actions.style.justifyContent = 'flex-start'; actions.append(add, train);
  box.append(h, v, k, ...(c.exact ? [ex] : []), spark(c.daily.map((d) => d.views), 600, 60), actions, qbox);
  return box;
}

// ------------------------------------------------------------------ quiz (révision, hors jeu)
async function startQuiz(title, box) {
  box.replaceChildren(el('p', 'note', 'Préparation des questions…'));
  let q;
  try { q = await api(`/api/quiz?title=${encodeURIComponent(title)}`); } catch (e) { box.replaceChildren(el('p', 'note warn', e.message)); return; }
  if (!q.questions.length) { box.replaceChildren(el('p', 'note', 'Article trop court pour un quiz.')); return; }
  let i = 0; let score = 0;
  const show = () => {
    if (i >= q.questions.length) {
      const again = el('button', 'ghost', 'Nouvelles questions'); again.type = 'button'; again.addEventListener('click', () => startQuiz(title, box));
      box.replaceChildren(el('p', 'quiz-score', `Score : ${score} / ${q.questions.length}`), again); return;
    }
    const x = q.questions[i];
    const opts = el('div', 'quiz-opts');
    const fb = el('p', 'meta');
    for (const ch of x.choices) {
      const b = el('button', 'ghost', ch); b.type = 'button';
      b.addEventListener('click', () => {
        for (const o of opts.children) { o.disabled = true; if (o.textContent === x.answer) o.classList.add('ok'); }
        if (ch === x.answer) score++; else b.classList.add('ko');
        fb.textContent = x.context;
        const next = el('button', 'primary', i + 1 < q.questions.length ? 'Suivante' : 'Résultat'); next.type = 'button';
        next.addEventListener('click', () => { i++; show(); });
        box.append(next); next.focus();
      });
      opts.append(b);
    }
    box.replaceChildren(el('p', 'kd-label', `Question ${i + 1} / ${q.questions.length}`), el('p', 'quiz-q', x.question), opts, fb);
  };
  show();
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
    select('gameRarity', [['', 'Rareté à l’obtention ?'], ['C', 'C'], ['PC', 'PC'], ['R', 'R'], ['SR', 'SR'], ['UR', 'UR'], ['L', 'L']], ''),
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
  const frozen = await api('/api/frozen').catch(() => null);
  const summary = el('p', 'note');
  summary.textContent = `${items.filter((i) => i.status === 'possedee').length} possédée(s) · bénéfice réalisé : ${pnl >= 0 ? '+' : ''}${nf(pnl)} WikiBidous sur ${sold.length} vente(s)`
    + (rated.length ? ` · modèle de rareté d’accord avec le jeu sur ${agree}/${rated.length} carte(s)` : ' · indique la rareté vue en jeu pour vérifier le modèle')
    + (frozen ? ` · rareté à l’obtention : ${frozen.verdict}${frozen.checked ? ` (${frozen.same}/${frozen.checked})` : ''}` : '');

  const rows = [...items].sort((a, b) => ({ possedee: 0, suivi: 1, vendue: 2 }[a.status] - { possedee: 0, suivi: 1, vendue: 2 }[b.status]));
  const t = table(rows, [
    { label: 'Carte', render: titleCell },
    { label: 'Statut', render: (r) => STATUS[r.status] },
    { label: 'Obtention / revue / modèle', render: (r) => {
      const s = el('span');
      if (r.gameRarity) s.append(tier(r.gameRarity));
      if (r.laterRarity) s.append(' → ', tier(r.laterRarity));
      if (r.currentTier) s.append(el('span', 'meta', ' · '), tier(r.currentTier));
      if (r.needsCheck) {
        const b = el('button', 'mini-btn check', 'Revérifier en jeu'); b.type = 'button';
        b.title = 'Le trafic de cet article a changé de palier depuis que tu as la carte. Quelle rareté le jeu affiche-t-il maintenant ?';
        b.addEventListener('click', async () => {
          const v = (prompt(`Rareté affichée AUJOURD’HUI dans le jeu pour « ${r.title.replace(/_/g, ' ')} » (C, PC, R, SR, UR, L) ?`, r.gameRarity) || '').trim().toUpperCase();
          if (!['C', 'PC', 'R', 'SR', 'UR', 'L'].includes(v)) return;
          await api('/api/portfolio', { method: 'POST', body: JSON.stringify({ ...r, laterRarity: v }) });
          loadMine();
        });
        s.append(' ', b);
      }
      return s;
    } },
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
    for (const id of ['opps', 'live', 'coll', 'mine', 'strat']) $(`tab-${id}`).hidden = id !== b.dataset.tab;
    if (b.dataset.tab === 'live') loadLive();
    if (b.dataset.tab === 'coll') loadCollections();
    if (b.dataset.tab === 'strat') loadCalib();
  });
}
// ------------------------------------------------------------------ pics en direct
async function loadLive() {
  const box = $('tab-live');
  try {
    const x = await api('/api/exploding');
    const why = 'Articles dont les vues de l’heure dépassent 15× la normale (fichiers horaires de Wikimedia, ~2 h de décalage). '
      + 'Si la rareté est figée à l’obtention, c’est pendant ces pics qu’on tire des exemplaires plus rares que d’habitude.';
    box.replaceChildren(block(`Pics des dernières 48 h (${x.hours?.length || 0} h analysées)`, why, x.items || [], [
      { label: 'Carte', render: titleCell }, { label: 'Heure', render: (r) => `${r.lastSeen.slice(8, 10)}/${r.lastSeen.slice(5, 7)} ${r.lastSeen.slice(11)}h UTC` },
      { label: 'Vues/h', cls: 'n', render: (r) => nf(r.hourViews) }, { label: '× normale', cls: 'n', render: (r) => `×${nf(r.ratio)}` },
      { label: 'Mois dernier', render: (r) => tier(r.tierLastMonth) }, { label: 'Au rythme du pic', render: (r) => tier(r.tierAtPeak) }]));
  } catch (e) { box.replaceChildren(el('p', 'note warn', e.message)); }
}

// ------------------------------------------------------------------ collections
async function loadCollections(name) {
  const box = $('tab-coll');
  const form = el('form', 'search');
  const input = el('input'); input.type = 'search'; input.placeholder = 'Catégorie Wikipédia, ex. Planète du Système solaire'; input.value = name || '';
  const go = el('button', 'primary', 'Voir la série'); go.type = 'submit';
  form.append(input, go);
  form.addEventListener('submit', (e) => { e.preventDefault(); if (input.value.trim()) loadCollections(input.value.trim()); });
  const sugg = el('div', 'context');
  try { for (const s of (await api('/api/collections')).suggested) { const c = el('button', 'chip', s); c.type = 'button'; c.addEventListener('click', () => loadCollections(s)); sugg.append(c); } } catch { /* facultatif */ }
  box.replaceChildren(form, sugg);
  if (!name) return;
  box.append(el('p', 'note', 'Chargement…'));
  try {
    const c = await api(`/api/collection?name=${encodeURIComponent(name)}`);
    box.lastChild.remove();
    const counts = Object.entries(c.counts).map(([t, n]) => `${n} ${t}`).join(' · ');
    box.append(block(`${c.category.replace('Catégorie:', '')} — ${c.owned}/${c.size} possédée(s)`,
      c.exact ? `Rareté d’après le dernier mois complet : ${counts}.` : 'Rareté exacte disponible après l’import du fichier mensuel (le 2 de chaque mois).', c.cards, [
        { label: 'Carte', render: titleCell }, { label: 'Rareté', render: (r) => (r.tier ? tier(r.tier) : '—') },
        { label: 'Vues / mois', cls: 'n', render: (r) => nf(r.views) }, { label: 'Possédée', render: (r) => (r.owned ? '✓' : '') }]));
  } catch (e) { box.lastChild.remove(); box.append(el('p', 'note warn', e.message)); }
}

// ------------------------------------------------------------------ calibrage (stratégie)
async function loadCalib() {
  const box = $('calib');
  try {
    const m = await api('/api/month');
    if (m.importing) { box.replaceChildren(el('p', 'note', `Import du mois ${m.importing.month} en cours : ${nf(m.importing.articles)} articles lus…`)); return; }
    const last = m.months[0];
    if (!last) { box.replaceChildren(el('p', 'note', 'Fichier mensuel pas encore importé (automatique, ~30 min la première fois).')); return; }
    const rows = ['L', 'UR', 'SR', 'R', 'PC', 'C'].map((t) => ({ t, model: last.counts[t], pub: m.published[t], cal: last.calibrated?.[t] }));
    const changes = m.changes;
    box.replaceChildren(
      block(`Calage des seuils sur ${last.month} (${nf(last.articles)} articles)`, 'Effectifs par rareté avec les seuils de la presse, comparés aux effectifs publiés ; « seuil calé » = vues mensuelles qui reproduiraient exactement les effectifs publiés.', rows, [
        { label: 'Rareté', render: (r) => tier(r.t) }, { label: 'Modèle', cls: 'n', render: (r) => nf(r.model) },
        { label: 'Publié', cls: 'n', render: (r) => nf(r.pub) }, { label: 'Seuil calé (vues/mois)', cls: 'n', render: (r) => (r.t === 'C' ? '0' : `≥ ${nf(r.cal)}`) }]),
      ...(changes ? [
        block(`Nouvelles raretés ${changes.month} vs ${changes.previous}`, 'Cartes qui montent de palier d’un mois sur l’autre (les plus consultées).', changes.up, [
          { label: 'Carte', render: titleCell }, { label: 'Palier', render: (r) => { const sp = el('span'); sp.append(tier(r.from), ' → ', tier(r.to)); return sp; } },
          { label: 'Avant', cls: 'n', render: (r) => nf(r.before) }, { label: 'Après', cls: 'n', render: (r) => nf(r.now) }]),
      ] : []),
    );
  } catch (e) { box.replaceChildren(el('p', 'note warn', e.message)); }
}

loadOpps();
loadMine();
