// Erreurs que le serveur de la CLI traduit en code (not_found, forbidden) ; toute autre erreur donne internal.
export class CliNotFoundError extends Error {}
export class CliForbiddenError extends Error {}
// Requête refusée : son message, fixe et sans détail interne, est rendu au client.
export class CliInvalidRequestError extends Error {}
