// Entraînement aux quiz : questions à trous générées depuis le texte de l'article Wikipédia (sans IA).
// Les duels du jeu sont des QCM tirés de l'article : réviser l'article, c'est préparer le duel.
import { normTitle } from './wiki.js';

const WIKI = 'https://fr.wikipedia.org/w/api.php';
const CONTACT = process.env.WIKI_CONTACT || '';
const UA = `wikimaster-helper/0.1 (${CONTACT || 'outil personnel auto-heberge'})`;
const cache = new Map();

async function plainText(title) {
  const t = normTitle(title);
  if (cache.has(t)) return cache.get(t);
  const q = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', redirects: '1', prop: 'extracts', explaintext: '1', exsectionformat: 'plain', titles: t.replace(/_/g, ' ') });
  const res = await fetch(`${WIKI}?${q}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15_000) });
  const page = (await res.json())?.query?.pages?.[0];
  if (!page || page.missing) throw new Error('Article introuvable');
  const v = { title: page.title, text: page.extract || '' };
  cache.set(t, v);
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return v;
}

const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const STOP = new Set(['Il', 'Elle', 'Ils', 'Elles', 'Le', 'La', 'Les', 'Un', 'Une', 'Des', 'En', 'Au', 'Aux', 'Ce', 'Cette', 'Ces', 'Son', 'Sa', 'Ses', 'Dans', 'Pour', 'Par', 'Selon', 'Après', 'Avant', 'Depuis', 'Lors', 'Puis', 'Mais', 'Cependant', 'Toutefois', 'On', 'De', 'Du', 'Il_y']);

/** Questions à trous : années, nombres et noms propres de l'article, 4 choix chacune. */
export async function quiz(title, n = 8) {
  const { title: realTitle, text: full } = await plainText(title);
  // On s'arrête avant les annexes (références, liens, portails)
  const text = full.split(/\n\s*(?:Notes et références|Voir aussi|Bibliographie|Liens externes|Articles connexes)\s*\n/)[0];
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-ZÀ-Ý«])/).map((s) => s.trim())
    .filter((s) => s.length >= 50 && s.length <= 260 && !/^=+/.test(s));
  const years = [...new Set(text.match(/\b(1[0-9]{3}|20[0-9]{2})\b/g) || [])];
  const names = [...new Set((text.match(/\b[A-ZÀ-Ý][a-zà-ÿ'-]{2,}(?:\s+(?:de\s+|d'|du\s+)?[A-ZÀ-Ý][a-zà-ÿ'-]{2,})*/g) || []).filter((w) => !STOP.has(w.split(/\s/)[0]) && !/^L'|^D'|Portail/.test(w)))];

  const questions = [];
  for (const s of shuffle([...sentences])) {
    if (questions.length >= n) break;
    let answer; let kind;
    const y = s.match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
    const num = s.match(/\b(\d{2,}(?:[  ]\d{3})*(?:,\d+)?)\b/);
    const nm = names.filter((x) => s.includes(x) && !s.startsWith(x) && x.length > 3 && !realTitle.includes(x) && !x.includes(realTitle));
    if (y && Math.random() < 0.6) { answer = y[1]; kind = 'year'; }
    else if (nm.length) { answer = nm[Math.floor(Math.random() * nm.length)]; kind = 'name'; }
    else if (num) { answer = num[1]; kind = 'number'; }
    else continue;

    let pool;
    if (kind === 'year') {
      const y0 = Number(answer);
      pool = shuffle([...years.filter((x) => x !== answer), ...[-20, -10, -5, -2, 2, 5, 10, 20].map((d) => String(y0 + d))]).filter((x) => Number(x) <= new Date().getFullYear());
    } else if (kind === 'name') {
      pool = shuffle(names.filter((x) => x !== answer && !s.includes(x) && Math.abs(x.length - answer.length) < 12));
    } else {
      const v = Number(answer.replace(/[  ]/g, '').replace(',', '.'));
      pool = [0.5, 0.8, 1.25, 2, 1.5].map((f) => String(Math.round(v * f)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '));
    }
    const choices = [...new Set([answer, ...pool])].slice(0, 4);
    if (choices.length < 4) continue;
    const blanked = s.replace(answer, '_____');
    if (questions.some((q) => q.question === blanked)) continue;
    questions.push({ question: blanked, choices: shuffle(choices), answer, context: s });
  }
  return { title: realTitle, questions };
}
