# Terminals · main

- `pty-host.ts` relie le main au processus PTY séparé. `flow-control.ts` borne le flux de sortie jusqu’à l’acquittement du renderer.
- `history.ts` associe chaque historique à un volet existant et sauvegarde le scrollback dans des fichiers privés. Une restauration rouvre un shell dans le dossier mémorisé.
- Tests ciblés depuis la racine avec `npm test -- src/main/modules/terminals`.
- `paste.ts` est l'unique source du collage neutralisé (`pastedPrompt`, `PASTE_START`/`PASTE_END`, `trackPaste`) : sessions, file de prompts et revue l'utilisent, n'en recopiez pas la regex.
