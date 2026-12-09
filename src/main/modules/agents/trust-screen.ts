// Les CLI demandent de faire confiance au dossier avant d'afficher leur invite. Claude Code n'émet aucun signal
// pour cet écran : on reconnaît son texte, retiré de ses séquences d'échappement.
// shortcut: dépend du libellé des CLI (Claude Code, Codex) ; sans correspondance, le délai PROMPT_WAIT_NOTICE_MS prend le relais.
// eslint-disable-next-line no-control-regex -- séquences d'échappement CSI et OSC
const ESCAPE_SEQUENCES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g
const TRUST_SCREEN = /do you trust|trust the files|trust this folder|trust the contents|one you trust/i

// Fin de sortie gardée entre deux morceaux : assez pour une phrase et ses séquences de style.
export const OUTPUT_TAIL_CHARS = 512

export const showsTrustScreen = (output: string): boolean => TRUST_SCREEN.test(output.replace(ESCAPE_SEQUENCES, ''))
