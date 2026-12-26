# 🎬 Letterboxd Stats

Site statique (HTML/CSS/JS, aucun serveur, aucune dépendance) qui génère des statistiques de visionnage pour un compte Letterboxd public :

- 🎭 **Top 10 des acteurs** les plus regardés
- 🎬 **Top 10 des réalisateurs**
- 📅 **L'année moyenne** des films regardés
- 📚 **Le genre le plus regardé** (+ top 10 des genres)
- ⭐ **La note Letterboxd moyenne** des films regardés (note de la communauté, **pas** la note donnée par l'utilisateur)

## Utilisation

### Mode « Par pseudo » (aperçu rapide)
Entrez un pseudo Letterboxd public. Le site lit le **flux RSS public** du compte, puis récupère les détails de chaque film sur sa page Letterboxd.

⚠️ **Limite** : les pages de profil Letterboxd (`/pseudo/films/`) sont protégées par Cloudflare contre tout accès automatisé. Le RSS ne contient que les **~20 derniers films** du journal. Ce mode est donc un aperçu des films récents.

### Mode « Import CSV » (statistiques complètes)
1. Sur Letterboxd : **Réglages → Importer / Exporter → Exporter**
2. Décompressez le ZIP : il contient `watched.csv` (tous les films vus), `ratings.csv` (films notés), `diary.csv`, etc.
3. Déposez le fichier dans le site.

Le fichier reste sur votre machine : le site ne lit que la colonne « Letterboxd URI » pour récupérer les détails publics de chaque film (acteurs, réalisateurs, genres, année, note moyenne).

## Hébergement

Site 100 % statique : activez **GitHub Pages** sur la branche qui contient ces fichiers (Settings → Pages → Deploy from a branch), ou ouvrez `index.html` localement.

## Notes techniques

- Les détails des films sont extraits du JSON-LD (`application/ld+json`) des pages publiques `letterboxd.com/film/...` : titre, année, genres, réalisateurs, casting complet, note moyenne de la communauté.
- Le comptage des acteurs se limite aux **12 premiers noms du générique** (billing order) de chaque film.
- Comme le navigateur ne peut pas interroger letterboxd.com directement (CORS), le site passe par des relais CORS gratuits (allorigins, codetabs) essayés en cascade avec basculement automatique. Ces services gratuits sont parfois indisponibles : réessayez en cas d'échec.
- Chaque film récupéré est **mis en cache dans le `localStorage`** : une nouvelle analyse du même compte est presque instantanée.
- Aucune donnée n'est envoyée ailleurs que vers les pages publiques de Letterboxd et les relais CORS.
