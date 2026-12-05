# wikimaster-helper

Aide à la décision pour **[WikiMasters](https://www.wiki-masters.com)** (le jeu de cartes à collectionner tiré de
Wikipédia FR), construite uniquement sur les **statistiques publiques de Wikimedia**.

> **Ce n'est pas un bot.** L'outil ne se connecte pas au jeu, ne lit pas son trafic et n'agit jamais à ta place :
> il lit Wikipédia et te dit quoi regarder. Les [règles du jeu](https://www.wiki-masters.com/rules) interdisent
> l'automatisation et les multi-comptes ; cet outil les respecte.

## Ce que fait l'outil
- **Analyse d'une carte** : vues du mois dernier, des 30 derniers jours, du mois en cours et projection, rareté
  actuelle et projetée, tendance, longueur de l'article (≈ attaque) et label AdQ/BA (≈ défense).
- **Opportunités**, recalculées toutes les 12 h :
  1. *Montées vers Légendaire* : articles qui vont probablement dépasser 20 000 vues ce mois-ci → acheter avant.
  2. *Chutes probables* : légendaires portées par un pic retombé → vendre avant le recalcul.
  3. *Saisonnier* : légendaires du mois prochain l'an dernier (fêtes, compétitions…), encore calmes → acheter tôt.
  4. *Pépites de duel* : articles très longs et labellisés mais peu lus → communes, donc pas chères, et fortes en duel.
- **Mon suivi** : tes cartes surveillées, possédées, vendues, avec prix d'achat et de vente, bénéfice, et
  comparaison entre la rareté vue en jeu et celle du modèle (pour vérifier les seuils).

## Hypothèses (non officielles)
Le jeu ne publie ni ses formules ni ses probabilités. D'après la presse
([Next](https://next.ink/258293/wikimasters-le-jeu-qui-voulait-changer-wikipedia-en-cartes-a-collectionner/),
[Manette Actu](https://manette-actu.fr/wikimasters-rarete-attaque-defense/)) :

| Rareté | Vues mensuelles de l'article |
|---|---|
| C — Commune | < 50 |
| PC — Peu commune | 50 – 249 |
| R — Rare | 250 – 999 |
| SR — Super rare | 1 000 – 4 999 |
| UR — Ultra rare | 5 000 – 19 999 |
| L — Légendaire | ≥ 20 000 |

Inconnus : mois civil ou 30 jours glissants, fréquence de recalcul, prix du marché. L'outil affiche les deux
fenêtres et te laisse vérifier avec tes propres cartes.

## Lancer
```bash
npm install
npm run dev            # http://127.0.0.1:3090 (sans authentification, en local uniquement)
npm test
```
En production : `cp .env.example .env`, remplir, puis `docker compose up -d --build` (ou `deploy/deploy.sh`).
Le serveur vérifie le jeton Cloudflare Access ; il refuse de démarrer sans configuration (sauf `AUTH_DISABLED=1`).

## Données et politesse
API utilisées : [Pageviews REST](https://wikimedia.org/api/rest_v1/) (vues quotidiennes, tops) et l'API MediaWiki de
fr.wikipedia.org (longueur, catégories). User-Agent avec contact (`WIKI_CONTACT`, exigé par la [politique de débit](https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits) : 10 req/min sans, 200 avec), 3 requêtes simultanées et 150 req/min au plus, respect de `Retry-After`, cache local. Un calcul complet ≈ 700 requêtes.

Licence MIT.
