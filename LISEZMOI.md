# Mods SWGOH

Web app iPhone / Android :
- **Onglet Mods** : mods recommandés pour chacun de tes persos, comparés à ceux du top 500 GAC Kyber ou du top 500 des guildes de raid.
- **Onglet Méta** : GAC 5v5 (défenses les plus vues, omicrons, équipes du top) et raids (raids joués, omicrons de raid, persos les plus montés).

Les données sont compilées chaque nuit par GitHub Actions grâce à Comlink (lecture des données publiques du jeu), puis publiées sur GitHub Pages.

## Mise en place (une seule fois)

1. Sur GitHub (compte Sup74oo), crée un dépôt **public** nommé `Swgoth`.
2. Envoie tout le contenu du zip à la racine du dépôt, **y compris le dossier `.github`**
   (sur ordinateur : *Add file → Upload files* puis glisse les fichiers et dossiers).
3. *Settings → Actions → General → Workflow permissions* : coche **Read and write permissions**, puis *Save*.
4. *Settings → Pages → Build and deployment → Source* : **Deploy from a branch**, branche `main`, dossier `/ (root)`.
5. Onglet *Actions* → **Compilation SWGOH** → **Run workflow**. Compte 20 à 40 minutes la première fois.
6. Sur ton téléphone, ouvre `https://sup74oo.github.io/Swgoth/`
   - iPhone : Safari → Partager → **Sur l'écran d'accueil**
   - Android : Chrome → ⋮ → **Installer l'application**

Ensuite le script tourne seul chaque nuit vers 3 h. Le bouton **Mise à jour** de l'app recharge la dernière compilation.

## Réglages utiles

- `config.json` : codes alliés suivis (`joueurs`), taille des deux groupes de référence (500 par défaut).
- Pour forcer une compilation depuis l'app : crée un jeton sur GitHub
  (*Settings → Developer settings → Fine-grained tokens*, accès au seul dépôt `Swgoth`, droit **Actions : Read and write**)
  et colle-le dans les Réglages de l'app.

## Bon à savoir

- **Top GAC** : le classement officiel donne les 50 premiers de chacune des 5 divisions Kyber (250 joueurs).
  Pendant une GAC en cours, le script complète jusqu'à 500 avec des joueurs Kyber lus dans les brackets, triés par cote.
- **Raids** : membres des meilleures guildes au classement des points de raid du mois.
- Si une compilation échoue, l'app garde celle de la veille et GitHub t'envoie un e-mail. Le journal du workflow
  (onglet *Actions*) affiche la forme des réponses de Comlink pour faciliter le dépannage.
- GitHub met en pause les tâches planifiées d'un dépôt resté 60 jours sans activité : si ça arrive, réactive-la dans l'onglet *Actions*.
