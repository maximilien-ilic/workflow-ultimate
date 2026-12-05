# ADR-0006 · Raccourcis globaux par le portail xdg

- Statut : accepté le 2026-11-22

Le module `shell` utilise le portail xdg `GlobalShortcuts` pour activer les raccourcis hors de la fenêtre sous KDE Wayland. KDE gère leurs attributions. Les actions du fichier `.desktop` et de la CLI `workflow-ultimate --action <id>` servent de repli via l’instance unique.

Sources [Spec §3 et §11](../SPEC.md#shell), [Design §5](../DESIGN.md#5-raccourcis-par-défaut).
