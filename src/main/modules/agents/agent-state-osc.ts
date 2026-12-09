// Codex annonce son écran par la séquence OSC 7501 : « idle » à l'invite, « blocked » sur l'écran de confiance du
// dossier. Claude Code ne l'émet pas : il passe par le hook SessionStart, qui ne part qu'une fois le dossier approuvé.
// eslint-disable-next-line no-control-regex -- c'est justement une séquence d'échappement
const AGENT_STATE_SEQUENCE = /\x1b\]7501;state=([a-z]+)[^\x07\x1b]*(?:\x07|\x1b\\)/g

// Plus longue séquence connue (écran de confiance) avec de la marge : la fin gardée entre deux morceaux de sortie.
export const OSC_TAIL_CHARS = 128

export function lastAgentState(output: string): string | undefined {
  return [...output.matchAll(AGENT_STATE_SEQUENCE)].at(-1)?.[1]
}
