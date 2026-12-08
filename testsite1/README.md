# TestSite1 — Dofus Guessr

Petit « GeoGuessr » maison sur l'univers de Dofus, à jouer entre amis :

- Un **administrateur** charge le **fond de carte** du monde de Dofus (une grande image) et choisit la **grille** (colonnes × lignes) posée par-dessus.
- L'administrateur envoie des **images de lieux** (screenshots du jeu) et désigne pour chacune la **bonne case** en cliquant sur la carte.
- Les **joueurs** se connectent avec un simple **pseudo** : à chaque manche, une image s'affiche et ils ont **30 secondes** pour cliquer sur la case qu'ils pensent correcte.
- Le **score est calculé côté serveur** (proche de la bonne case = plus de points, jusqu'à 5000 par manche).
- L'administrateur peut **couper une manche**, passer à la suivante, ou **terminer la partie à tout moment** : le classement final s'affiche alors chez tous les participants.

## Lancement

Prérequis : Node.js ≥ 18.

```bash
npm install
npm start
```

Puis ouvrir :

- `http://localhost:3000/` — page joueur
- `http://localhost:3000/admin` — page administrateur

Variables d'environnement optionnelles :

| Variable         | Défaut    | Rôle                                  |
| ---------------- | --------- | ------------------------------------- |
| `PORT`           | `3000`    | Port d'écoute                          |
| `ADMIN_PASSWORD` | `amakna`  | Mot de passe de la page admin          |
| `ROUND_SECONDS`  | `30`      | Durée d'une manche (5 à 300 s)         |
| `MAX_SCORE`      | `5000`    | Points d'une manche en cas de sans-faute |

Un `Dockerfile` est fourni : `docker build -t dofus-guessr . && docker run -p 3000:3000 dofus-guessr`.

## Déroulé d'une partie

1. **Admin** — onglet `/admin`, mot de passe (`amakna` par défaut, à changer via `ADMIN_PASSWORD`).
2. Charger le **fond de carte** : une grande image du monde de Dofus + le nombre de colonnes/lignes de la grille.
3. Envoyer les **images de lieux**, puis pour chacune : « Définir » → clic sur la bonne case de la carte.
4. Les **joueurs** ouvrent `/`, choisissent un pseudo et attendent dans le salon.
5. **Lancer la manche** : l'image s'affiche chez tous les joueurs, chrono de 30 s, chacun clique sur une case (modifiable tant que le chrono tourne).
6. À la fin du chrono (ou via « Couper la manche ») : révélation de la bonne case, points attribués, détail par joueur.
7. « Manche suivante », ou « **Terminer la partie** » pour afficher le **classement final** chez tout le monde.

## Détails techniques

- **Backend** : Node.js, Express, Socket.IO (temps réel), Multer (uploads). Score calculé uniquement côté serveur.
- **Frontend** : HTML/CSS/JS vanilla, rendu de la carte et des marqueurs sur `<canvas>`.
- **Persistance** : la carte et la banque d'images sont conservées dans `data/` (uploads + `state.json`). Les scores, eux, sont en mémoire : ils repartent de zéro au redémarrage du serveur.
- La barre des scores reste visible en continu ; le pseudo est conservé entre les reconnexions (token en `localStorage`).

## Note sur les assets du jeu

Les fonds de carte et visuels de Dofus sont la propriété d'**Ankama**. Ce projet ne les distribue pas : l'administrateur fournit lui-même ses propres captures/extraits, à utiliser dans un cadre privé entre amis.
