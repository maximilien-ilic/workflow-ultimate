# Agents · renderer

- `agent-store.ts` réconcilie les sessions avec le main et les volets du terminal. Utilisez l’identifiant du terminal pour retrouver le volet d’une session.
- `overview.ts` trie les agents en attente en premier et sélectionne le prochain agent en attente. `AgentPortrait.tsx` utilise l’espèce et la tenue calculées par le code partagé de la ville.
- Tests ciblés depuis la racine avec `npm test -- src/renderer/modules/agents`. Après le build, lancez `npm run test:e2e -- agent-overview.spec.ts` pour la navigation.
