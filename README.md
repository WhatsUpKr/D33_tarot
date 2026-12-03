# D33_tarot

Tarot français en ligne, de 3 à 5 joueurs, sans compte : la page de l'hôte fait tourner la partie, les amis la rejoignent avec un lien. Des robots complètent les places vides.

**Jouer :** https://whatsupkr.github.io/D33_tarot/

1. Ouvre le lien, choisis un pseudo et crée une table.
2. Copie le lien d'invitation et envoie-le à tes amis.
3. Garde ta page ouverte pendant la partie : c'est elle qui héberge la table.

Tout tient dans `index.html` (règles FFT, robots). Les échanges passent par des relais MQTT publics gratuits (EMQX, HiveMQ, Eclipse) : ça marche sur tous les réseaux, Wi-Fi comme 4G.
