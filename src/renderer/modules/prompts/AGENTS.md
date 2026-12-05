# Prompts · renderer

- `Composer.tsx` navigue entre les champs obligatoires avec Tab. `fields.ts` recalcule leurs positions quand le texte change.
- `use-routing.ts` charge les réglages et le catalogue Codex. `ModelChoicePanel.tsx` affiche le choix de modèle et d’effort. Laissez la session ouverte conserver ses paramètres.
- Tests ciblés depuis la racine avec `npm test -- src/renderer/modules/prompts`. Après le build, lancez `npm run test:e2e -- composer.spec.ts`.
