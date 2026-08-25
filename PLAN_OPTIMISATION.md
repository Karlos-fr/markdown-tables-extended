# Plan d'optimisation et de fiabilisation

**Statut global : termine et valide**

Ce plan couvre les suggestions 1, 2, 4, 5, 6, 7, 8 et 9 de l'audit. L'objectif est de fiabiliser la Fast Table View, réduire le travail effectué pendant les interactions et simplifier le code sans fusionner les deux moteurs de rendu.

## Principes

- Conserver deux adaptateurs de rendu : aperçu Markdown natif et grille virtualisée.
- Garder un comportement identique pour le filtrage, le tri et la persistance d'état.
- Réaliser les changements par lots indépendants et réversibles.
- Mesurer les temps de parsing, de tri, de filtrage et de rendu avant et après les optimisations.
- Valider chaque lot sur des fichiers contenant plusieurs tableaux et sur un tableau volumineux.

## Ordre de réalisation

1. Sécuriser le transport JSON de la Fast View.
2. Fiabiliser l'extraction des tableaux Markdown.
3. Optimiser le rendu, le tri et le filtrage.
4. Empêcher l'aperçu natif de réagir à ses propres mutations.
5. Réduire le coût des rafraîchissements.
6. Stabiliser l'identité des tableaux et leur état.
7. Supprimer le code mort et finaliser la documentation.

## Lot 1 - Transport JSON fiable (suggestion 1)

**Statut : termine**

### Objectif

Préserver exactement le contenu des cellules contenant `&`, `<`, `>`, des séquences ressemblant à `</script>` ou des séparateurs Unicode particuliers.

### Travaux

- [x] Remplacer `escapeHtml()` par une fonction dédiée à l'injection de JSON dans un élément `<script type="application/json">`.
- [x] Après `JSON.stringify`, remplacer uniquement les caractères dangereux pour un bloc script par leurs échappements JavaScript, notamment `<` par `\u003c` et les séparateurs U+2028/U+2029.
- [x] Ne plus convertir `&` et `>` en entités HTML.
- [x] Centraliser la création du payload de la webview dans `serializeWebviewPayload()`.

### Fichiers

- `src/extension.js`

### Critères d'acceptation

- Une cellule `A & B` reste `A & B` dans la Fast View.
- Une cellule contenant du HTML ou `</script>` ne casse pas le document de la webview.
- Le payload reste compatible avec la politique CSP actuelle.

## Lot 2 - Parseur Markdown cohérent (suggestion 2)

**Statut : termine**

### Objectif

Rapprocher l'extraction Fast View du comportement des tableaux GFM affichés par l'aperçu Markdown natif.

### Travaux

- [x] Extraire le parseur de `src/extension.js` vers `src/markdown-tables.js` afin de l'isoler du cycle de vie VS Code.
- [x] Maintenir un état de lecture pour ignorer les blocs de code clôturés par backticks ou tildes.
- [x] Reconnaître les pipes protégés par un antislash sans supprimer les antislashs qui ne servent pas à échapper un pipe.
- [x] Ignorer les pipes présents dans les segments de code inline délimités par des backticks.
- [x] Respecter le nombre de colonnes défini par la ligne de séparation.
- [x] Conserver les alignements de colonnes dans le modèle extrait pour une future utilisation.
- [x] Documenter les limites restantes, notamment les extensions Markdown non prises en charge par VS Code.

### Fichiers

- `src/extension.js`
- `src/markdown-tables.js` à créer
- `samples/table.md`

### Cas de validation

- Tableau standard avec ou sans pipes extérieurs.
- Pipes échappés et chemins contenant des antislashs.
- Code inline contenant un pipe.
- Faux tableau placé dans un bloc de code clôturé.
- Plusieurs tableaux séparés par du texte.
- Lignes avec cellules manquantes ou supplémentaires.

## Lot 3 - Rendu, tri et filtrage (suggestions 4 et 5)

**Statut : termine**

### Objectif

Réduire la création de DOM pendant le scrolling et éviter les recalculs répétés sur les grandes tables.

### Travaux Fast View

- [x] Remplacer le rendu direct dans l'événement `scroll` par un ordonnanceur utilisant `requestAnimationFrame`.
- [x] Suivre séparément `scrollLeft` et `scrollTop` : un scroll horizontal ne synchronise que l'en-tête.
- [x] Mémoriser la dernière plage de lignes rendue et ne reconstruire le DOM que si `start` ou `end` change.
- [x] Réutiliser les éléments de lignes avec un petit pool DOM au lieu de tout supprimer avec `replaceChildren()` à chaque déplacement.
- [x] Créer un unique `Intl.Collator` avec les options `numeric` et `sensitivity: "base"`.
- [x] Construire un cache par table contenant les valeurs textuelles normalisées et les valeurs uniques par colonne.
- [x] Invalider ces caches uniquement lorsque les données de la table changent.
- [x] Ne reconstruire l'en-tête que lors d'un changement de colonnes ou de largeur; pour un tri ou filtre, mettre à jour uniquement les classes, titres et icônes.

### Travaux Preview

- [x] Utiliser le même `Intl.Collator` pour le tri et la liste des valeurs.
- [x] Mettre en cache le texte normalisé des cellules dans un `WeakMap` indexé par ligne DOM.
- [x] Réutiliser les valeurs uniques d'une colonne tant que le tableau DOM n'est pas remplacé.

### Fichiers

- `media/fast-view.js`
- `media/preview.js`

### Critères d'acceptation

- Le scroll horizontal ne recrée aucune ligne.
- Le scroll vertical produit au maximum un rendu par frame.
- Une frame sans changement de plage visible ne modifie pas le DOM des lignes.
- Le tri et le filtrage conservent exactement leur comportement actuel.
- Les caches sont renouvelés après un rafraîchissement des données.

## Lot 4 - MutationObserver maîtrisé (suggestion 6)

**Statut : termine**

### Objectif

Éviter que le tri interne de l'aperçu Markdown déclenche une nouvelle passe globale d'amélioration des tableaux.

### Travaux

- [x] Encapsuler les mutations internes, notamment le réordonnancement des lignes, dans une fonction dédiée.
- [x] Suspendre temporairement l'observation pendant ces mutations et vider les enregistrements internes avec `takeRecords()`.
- [x] Filtrer les mutations dont la cible se trouve dans un tableau déjà marqué `data-mte-enhanced`.
- [x] Limiter la recherche aux sous-arbres réellement ajoutés au lieu d'appeler systématiquement `document.querySelectorAll()` sur tout l'aperçu.
- [x] Conserver une passe globale uniquement au chargement initial.

### Fichiers

- `media/preview.js`

### Critères d'acceptation

- Trier un tableau ne relance pas `enhanceTables()`.
- Un tableau ajouté lors d'un vrai rafraîchissement Markdown est toujours amélioré.
- Les contrôles ne sont jamais ajoutés deux fois.

## Lot 5 - Rafraîchissements différentiels (suggestion 7)

**Statut : termine**

### Objectif

Éviter de retransmettre et retraiter toutes les tables lorsqu'une modification ne change qu'un seul tableau ou du texte extérieur aux tableaux.

### Travaux

- [x] Introduire un cache par URI contenant la version du document, les tables extraites et leur signature de contenu.
- [x] Après le debounce, comparer les nouvelles signatures avec celles du dernier état envoyé.
- [x] Ne rien envoyer à la webview si les tableaux extraits sont inchangés.
- [x] Définir un message initial complet puis un message différentiel contenant les tables ajoutées, modifiées ou supprimées.
- [x] Envoyer séparément les métadonnées nécessaires au sélecteur de tables et les lignes des tables modifiées.
- [x] Côté webview, appliquer les modifications au modèle existant sans réinitialiser le tri, les filtres ou les largeurs.
- [x] Exploiter `TextDocumentContentChangeEvent` pour éviter de reparcourir le document lors de modifications ordinaires hors tableau.
- [x] Annuler ou ignorer un résultat devenu obsolète si une version plus récente du document est disponible.
- [x] Libérer le cache à la fermeture du dernier panneau associé au document.

### Fichiers

- `src/extension.js`
- `src/markdown-tables.js`
- `media/fast-view.js`

### Critères d'acceptation

- Modifier du texte hors tableau ne provoque aucune reconstruction de la grille.
- Modifier une cellule ne retransmet que la table concernée après la mise en place du protocole différentiel.
- Plusieurs modifications rapides aboutissent toujours à la version la plus récente.
- Le rafraîchissement continue de fonctionner pour un fichier modifié depuis l'extérieur de VS Code.

## Lot 6 - Identité stable des tableaux (suggestion 8)

**Statut : termine**

### Objectif

Conserver le bon état quand des lignes ou des tableaux sont insérés, supprimés ou déplacés, y compris lorsque plusieurs tables possèdent les mêmes en-têtes.

### Travaux

- [x] Définir un descripteur commun : signature des en-têtes, signature d'un échantillon de contenu, position précédente et nombre de colonnes.
- [x] Attribuer un identifiant de session à chaque table lors de sa première détection.
- [x] À chaque rafraîchissement, réconcilier les nouvelles tables avec les anciennes en privilégiant la signature complète, puis la proximité de position.
- [x] Utiliser cet identifiant pour les états de la Fast View plutôt que `startLine` seul.
- [x] Adapter la clé de l'aperçu natif pour inclure un descripteur de contenu et l'occurrence parmi les tables similaires.
- [x] Prévoir une politique explicite lorsqu'une table est ambiguë : conserver l'état uniquement si une correspondance unique est trouvée.
- [x] Nettoyer les états qui ne correspondent plus à une table après trois rafraîchissements.

### Fichiers

- `src/markdown-tables.js`
- `src/extension.js`
- `media/fast-view.js`
- `media/preview.js`

### Critères d'acceptation

- Insérer du texte au-dessus d'une table conserve son état.
- Insérer une autre table avant la table active conserve la bonne sélection.
- Deux tables ayant les mêmes en-têtes ne s'échangent pas leurs filtres.
- Une table supprimée ne laisse pas un état persistant indéfiniment.

## Lot 7 - Nettoyage du code mort (suggestion 9)

**Statut : termine**

### Objectif

Réduire le bruit et rendre le protocole entre l'extension et la webview explicite.

### Travaux

- [x] Remplacer `revision` par une version de protocole obligatoire et vérifiée côté webview.
- [x] Supprimer `fileName` du payload puisqu'il n'est pas affiché.
- [x] Supprimer le message `requestRefresh` puisqu'aucun contrôle ne l'émet.
- [x] Retirer le paramètre `header` de `openFilterPopover()`.
- [x] Retirer les paramètres et index de boucle inutilisés, notamment celui de `applyFilters()`.
- [x] Supprimer les règles CSS devenues inutiles après le retrait de la pastille de filtre.
- [x] Rechercher les sélecteurs CSS qui ne correspondent plus à aucun élément généré.
- [x] Mettre à jour le README avec le protocole de rafraîchissement et les limites du parseur réellement prises en charge.

### Fichiers

- `src/extension.js`
- `media/fast-view.js`
- `media/fast-view.css`
- `media/preview.js`
- `media/preview.css`
- `README.md`

### Critères d'acceptation

- Aucun champ de message n'est produit sans être consommé.
- Aucun paramètre de fonction n'est volontairement inutilisé sans commentaire.
- Aucun sélecteur spécifique à une fonctionnalité supprimée ne subsiste.
- `npm run lint` et `npm run package` réussissent.

## Découpage conseillé des commits

1. `Fix fast view JSON payload encoding`
2. `Harden markdown table extraction`
3. `Optimize virtual table rendering`
4. `Cache table sorting and filter values`
5. `Limit preview mutation observation`
6. `Send incremental table updates`
7. `Stabilize table state identities`
8. `Remove obsolete table view code`

## Résultat attendu

À l'issue de ce plan, les deux vues restent distinctes mais partagent des règles de comportement cohérentes. La Fast View effectue moins de travail pendant le scroll et les rafraîchissements, l'aperçu natif ne réagit plus à ses propres opérations, et les états de table restent associés au bon tableau malgré les changements du document.

## Validation finale

- [x] `npm run lint` reussit sur les scripts de l'extension et des deux vues.
- [x] `npm test` reussit avec 16 tests sur le payload, le parseur, les changements de document et la reconciliation des tables.
- [x] Le benchmark de 100 000 lignes passe d'environ 927 ms a 421 ms sur la machine de validation.
- [x] L'audit des selecteurs CSS ne trouve aucun selecteur orphelin interne.
- [x] `npm run package` genere `markdown-tables-extended-0.1.0.vsix` sans inclure les tests ni ce plan.
- [x] La version `0.1.0` est installee avec succes dans VS Code.
