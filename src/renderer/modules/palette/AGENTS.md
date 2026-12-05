# Palette · renderer

- `commands.ts` centralise l’enregistrement des commandes, leurs raccourcis modifiables et la détection des conflits. Retirez les commandes au démontage de leur écran.
- `CommandPalette.tsx` traite le préfixe `?` comme une recherche de sessions. `session-hits.ts` distingue les résultats ouvrables des journaux externes.
- Tests ciblés depuis la racine avec `npm test -- src/renderer/modules/palette`.
