# Shell · renderer

- `theme.ts` lit les thèmes personnels et calcule les contrastes. `app-theme.ts` ajuste le contraste de l’accent et des surfaces surélevées pour la palette KDE.
- `EffectLayer.tsx` anime les effets selon les réglages. Préservez l’arrêt des animations quand le document est masqué ou si le mouvement réduit est actif.
- Tests ciblés depuis la racine avec `npm test -- src/renderer/modules/shell`. Après le build, lancez `npm run test:e2e -- design-system.spec.ts kde-theme.spec.ts`.
