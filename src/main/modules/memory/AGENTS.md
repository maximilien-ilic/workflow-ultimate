# Memory · main

- `ipc.ts` rattache le coffre au projet. `vault.ts` lit les notes, classe le contexte et isole les propositions dans `.propositions` jusqu’à validation.
- Gardez les propositions hors des recherches et mesurez le contexte, enveloppe comprise, en octets UTF-8. Les notes injectées restent des citations non fiables.
- Tests ciblés depuis la racine avec `npm test -- src/main/modules/memory`.
