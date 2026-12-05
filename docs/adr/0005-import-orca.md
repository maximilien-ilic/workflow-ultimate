# ADR-0005 · Import Orca au premier lancement

- Statut : accepté le 2026-11-22

Pour reprendre ses projets et ses worktrees existants, l’utilisateur peut importer sa configuration Orca dès le premier lancement. Le module `projects` lit le profil en lecture seule, présente un aperçu et importe les éléments sélectionnés après avoir revérifié les worktrees auprès de Git. La palette permet de relancer l’import.

Source [Spec §3 et §11](../SPEC.md#projects).
