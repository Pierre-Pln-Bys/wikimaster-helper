// Suivi manuel : cartes surveillées, possédées, vendues. Rien n'est lu ni écrit dans le jeu.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { dataPath, normTitle } from './wiki.js';

const file = dataPath('portfolio.json');
let items = (() => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; } })();
const save = () => fs.writeFileSync(file, JSON.stringify(items, null, 1), { mode: 0o600 });
const STATUSES = ['suivi', 'possedee', 'vendue'];
const RARITIES = ['', 'C', 'PC', 'R', 'SR', 'UR', 'L'];
const num = (v) => (v === '' || v == null ? null : Math.max(0, Math.round(Number(v)) || 0));

export const list = () => items;

export function upsert(body) {
  const title = normTitle(String(body.title || '').slice(0, 200));
  if (!title) throw new Error('titre requis');
  const status = STATUSES.includes(body.status) ? body.status : 'suivi';
  const gameRarity = RARITIES.includes(body.gameRarity) ? body.gameRarity : '';
  const later = RARITIES.includes(body.laterRarity) ? body.laterRarity : '';
  const prev = body.id && items.find((i) => i.id === body.id);
  const fields = {
    title, status, gameRarity,
    // Rareté revue dans le jeu plus tard : sert à vérifier si la rareté d'une carte possédée est figée
    laterRarity: later,
    laterCheckedAt: later ? (prev?.laterRarity === later ? prev.laterCheckedAt : new Date().toISOString()) : null,
    modelTierAtCheck: later ? (prev?.laterRarity === later ? prev.modelTierAtCheck : (body.currentTier || null)) : null,
    buyPrice: num(body.buyPrice), sellPrice: num(body.sellPrice),
    note: String(body.note || '').slice(0, 300),
    updatedAt: new Date().toISOString(),
  };
  const existing = body.id && items.find((i) => i.id === body.id);
  if (existing) Object.assign(existing, fields);
  else items.push({ id: crypto.randomUUID(), createdAt: fields.updatedAt, ...fields });
  if (items.length > 2000) throw new Error('trop de cartes');
  save();
  return items;
}

export function remove(id) {
  items = items.filter((i) => i.id !== id);
  save();
  return items;
}
