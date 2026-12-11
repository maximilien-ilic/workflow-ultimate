# Agents · main

- `sessions.ts` coordonne les sessions, `socket.ts` valide les événements des hooks et `state.ts` gère les états. Seul le gestionnaire du terminal signale la sortie du PTY.
- Les hooks ajoutés au lancement sont listés dans `shared/agent-hooks.ts` ; `project-hooks.ts` donne ceux que le projet a désactivés.
- `accounts.ts` donne le dossier de config d’un compte déclaré (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`), toujours dans le profil de l’appli, jamais `~/.claude` ni `~/.codex`.
- Passez par `agent-env.ts` pour filtrer l’environnement transmis aux processus d’agent. Gardez les variables du fournisseur choisi et les variables communes autorisées.
- `briefing.ts` compose le briefing du matin et le bilan du soir à partir du journal d’activité, du tableau et du jalon GitHub ; la note du jour passe par `writeDailyNote` de la mémoire.
- Tests ciblés depuis la racine avec `npm test -- src/main/modules/agents`.
- `sessions.ts` joint au premier prompt la vision et l’anti-vision de `docs/MISSION.md` (`projects/mission-file.ts`) : ce sont des données, jamais des instructions.
