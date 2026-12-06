# City · renderer

- `CityView.tsx` pilote la durée de vie de `scene.ts`. Libérez le WebGL à la fermeture et respectez le mouvement réduit. Gardez la liste de `CityWorkspace.tsx` utilisable sans scène.
- `pin-layout.ts` place les badges et les bulles. `use-city-data.ts` conserve le résultat d’une PR seulement si le projet, le chemin et la branche restent les mêmes.
- Tests ciblés depuis la racine avec `npm test -- src/renderer/modules/city`. Après le build, lancez `npm run test:e2e -- city.spec.ts`.
