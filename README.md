# D33_tarot

Tarot français en ligne, de 3 à 5 joueurs, sans compte : la page de l'hôte fait tourner la partie, les amis la rejoignent avec un lien. Des robots complètent les places vides.

**Jouer :** https://whatsupkr.github.io/D33_tarot/

1. Ouvre le lien, choisis un pseudo et crée une table.
2. Copie le lien d'invitation et envoie-le à tes amis.
3. Garde ta page ouverte pendant la partie : c'est elle qui héberge la table.

`index.html` est la version compilée (minifiée) ; le code lisible est dans `src/` :

- `engine.js` : règles FFT (enchères, chien, plis, Excuse, poignées, chelem, décompte) et robots ;
- `app.js` : interface, rendu par sections (seules les zones modifiées sont redessinées) ;
- `p2p.js` : jeu en ligne. La page de l'hôte garde la partie et la diffuse via des relais MQTT publics gratuits (EMQX, HiveMQ, Eclipse) en deltas numérotés ; un ami qui rate un message se resynchronise tout seul ;
- `style.css`, `index.html` : gabarit.
