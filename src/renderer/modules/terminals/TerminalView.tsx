import { FitAddon } from '@xterm/addon-fit'
import { ImageAddon } from '@xterm/addon-image'
import { SearchAddon } from '@xterm/addon-search'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import { Terminal, type ITheme } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { useEffect, useEffectEvent, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { readable, surfaceContrast } from '../shell/surface-contrast'
import { getThemeColors, subscribeTheme } from '../shell/app-theme'
import { WCAG_AA_NORMAL_TEXT_CONTRAST } from '../../../shared/theme-settings'
import { HISTORY_LINES } from '../../../shared/terminal-history'
import { terminalStore } from './terminal-store'
import { mountedTerminals } from './terminal-instances'
import { RESTORED_SEPARATOR, trackTerminalHistory } from './terminal-history'
import { ansiColors } from './ansi-colors'
import { writeChunks } from './chunks'
import { unseen } from './unseen'
import { localLinks } from './local-links'
import { ligatureRanges } from './ligatures'

type Props = {
  id: string
  cwd: string
  active: boolean
  opacity: number
  ligatures: boolean
  header?: ReactNode
  focusRequest: number
  onFocus: () => void
}

const RESIZE_RETRY_DELAY_MS = 100

const ack = (id: string, chars: number) => void window.wu.invoke('terminal:ack', { id, chars })

// Un split remonte xterm alors qu'un collage peut encore attendre une réponse IPC.
const pendingInput = new Map<string, Promise<void>>()

function enqueueInput(id: string, data: string): void {
  const previous = pendingInput.get(id) ?? Promise.resolve()
  const writing = previous.then(() => writeChunks(
    data,
    (chunk) => window.wu.invoke('terminal:write', { id, data: chunk }),
    (error) => mountedTerminals.get(id)?.write(`\x1b[35m[✕ Saisie non transmise : ${String(error)}]\x1b[0m\r\n`),
  ))
  pendingInput.set(id, writing)
  void writing.finally(() => {
    if (pendingInput.get(id) === writing) pendingInput.delete(id)
  })
}

// Le rendu WebGL ne laisse pas de texte dans le DOM. Lire les lignes logiques pour les tests
// et le débogage, y compris quand la largeur d'un volet les replie à l'écran.
;(window as unknown as { __wuTerminalText: (id: string) => string }).__wuTerminalText = (id) => {
  const buffer = mountedTerminals.get(id)?.buffer.active
  if (!buffer) return ''
  const lines: string[] = []
  for (let i = 0; i < buffer.length; i++) {
    const line = buffer.getLine(i)
    if (!line) continue
    const text = line.translateToString(!buffer.getLine(i + 1)?.isWrapped)
    if (line.isWrapped && lines.length) lines[lines.length - 1] += text
    else lines.push(text)
  }
  return lines.join('\n').trimEnd()
}

// Ctrl+clic ouvre le lien dans le navigateur du système (http/https seulement, vérifié par le main).
const openOnCtrlClick = (event: MouseEvent, url: string) => {
  if (event.ctrlKey) void window.wu.invoke('shell:openUrl', { url })
}

function terminalTheme(opacity: number): ITheme {
  const palette = getThemeColors()
  const { panel, fg, accent, muted } = palette
  const { background, ink } = surfaceContrast(panel, opacity)
  return {
    // La teinte est portée par le volet à travers le fond transparent de xterm.
    background: panel + '00', foreground: readable(fg, background, ink), cursor: accent, cursorAccent: palette['accent-fg'],
    selectionBackground: accent, selectionForeground: palette['accent-fg'],
    selectionInactiveBackground: palette.raised,
    scrollbarSliderBackground: muted + '44',
    scrollbarSliderHoverBackground: muted + '66',
    scrollbarSliderActiveBackground: muted + '88',
    ...ansiColors(palette, opacity),
  }
}

export function TerminalView({ id, cwd, active, opacity, ligatures, header, focusRequest, onFocus }: Props) {
  const pane = useRef<HTMLDivElement>(null)
  const lastFocusRequest = useRef(focusRequest)
  const container = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const searchRef = useRef<SearchAddon | null>(null)
  const [searching, setSearching] = useState(false)
  const currentTheme = useEffectEvent(() => terminalTheme(opacity))

  useEffect(() => {
    const el = container.current
    if (!el) return
    const term = new Terminal({
      fontFamily: '"JetBrains Mono", "Noto Sans Mono", monospace',
      fontSize: 13,
      theme: currentTheme(),
      allowTransparency: true,
      minimumContrastRatio: WCAG_AA_NORMAL_TEXT_CONTRAST,
      scrollback: HISTORY_LINES,
      allowProposedApi: true, // requis par l'addon image
      linkHandler: { activate: openOnCtrlClick }, // liens OSC 8 émis par les programmes
    })
    const unsubscribeTheme = subscribeTheme(() => { term.options.theme = currentTheme() })
    mountedTerminals.set(id, term)
    termRef.current = term
    const fit = new FitAddon()
    const search = new SearchAddon()
    searchRef.current = search
    term.loadAddon(fit)
    term.loadAddon(search)
    // Les décodeurs Sixel et iTerm compilent du WebAssembly, bloqué par la CSP du renderer.
    term.loadAddon(new ImageAddon({ sixelSupport: false, iipSupport: false }))
    term.loadAddon(new WebLinksAddon(openOnCtrlClick)) // URL repérées dans le texte
    term.open(el)
    try {
      const webgl = new WebglAddon()
      webgl.onContextLoss(() => webgl.dispose()) // repli automatique sur le rendu DOM
      term.loadAddon(webgl)
    } catch {
      // Pas de WebGL (GPU absent, pilote bloqué) : xterm garde son rendu DOM.
    }
    fit.fit()

    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true
      const ctrlShift = e.ctrlKey && e.shiftKey && !e.altKey
      if (ctrlShift && e.code === 'KeyC') {
        if (term.hasSelection()) void navigator.clipboard.writeText(term.getSelection())
        return false
      }
      if (ctrlShift && e.code === 'KeyV') {
        // Chromium émettrait aussi un événement paste pour ce même raccourci.
        e.preventDefault()
        void navigator.clipboard.readText().then((text) => term.paste(text))
        return false
      }
      if (ctrlShift && e.code === 'KeyF') {
        setSearching(true)
        return false
      }
      if (e.ctrlKey && !e.shiftKey && (e.key === '=' || e.key === '+' || e.key === '-')) {
        const size = (term.options.fontSize ?? 13) + (e.key === '-' ? -1 : 1)
        term.options.fontSize = Math.min(32, Math.max(8, size))
        fit.fit()
        return false
      }
      return true
    })

    // Frontière ordonnée rejeu / direct : l'écran contient le flux jusqu'à `cursor`. Tant que le rejeu
    // n'est pas arrivé, la sortie en direct attend dans `queue`, puis seule sa partie inédite est écrite.
    const history = terminalStore.history(id)
    let restoring = Boolean(history)
    let disposed = false
    let cursor = 0
    let ready = false
    let queue: { data: string; offset: number }[] = []
    // Écrit la partie inédite, puis acquitte le morceau entier une fois traité par xterm (contrôle de flux).
    const show = (data: string, offset: number, ackChars: number) => {
      const fresh = unseen(cursor, data, offset)
      cursor = Math.max(cursor, offset)
      term.write(fresh, () => ackChars && ack(id, ackChars))
    }
    let evicted = 0
    const flush = () => {
      for (const e of queue) show(e.data, e.offset, e.data.length)
      if (evicted) term.write('', () => ack(id, evicted))
      queue = []
      ready = true
    }

    const unsubscribe = window.wu.onTerminalEvent((event) => {
      if (event.type === 'host-restarted') {
        term.write('\r\n\x1b[33m[pty-host redémarré : ce terminal est perdu]\x1b[0m\r\n')
        return
      }
      if (event.id !== id) return
      if (event.type === 'data') {
        localLinks.note(cwd, event.data)
        if (ready) show(event.data, event.offset, event.data.length)
        else {
          // Non acquittée, la file est déjà bornée par le contrôle de flux du main (pause du PTY) ;
          // cette borne-ci n'est qu'une sécurité.
          queue.push(event)
          // Un morceau écarté n'est jamais affiché : ses caractères sont acquittés au vidage de la file,
          // sinon le PTY resterait en pause.
          if (queue.length > 2000) evicted += queue.shift()?.data.length ?? 0
        }
      } else if (event.type === 'exit')
        term.write(`\r\n\x1b[2m[processus terminé, code ${event.exitCode}]\x1b[0m\r\n`)
      else term.write(`\r\n\x1b[35m[✕ Erreur : ${event.message}]\x1b[0m\r\n`)
    })

    const input = term.onData((data) => enqueueInput(id, data))
    let requestedSize: { cols: number; rows: number } | undefined
    let resizeRetry: ReturnType<typeof setTimeout> | undefined
    const syncSize = (canRetry = true) => {
      if (disposed || !ready || restoring || !el.clientWidth || !el.clientHeight) return
      const { cols, rows } = term
      if (requestedSize?.cols === cols && requestedSize.rows === rows) return
      clearTimeout(resizeRetry)
      const request = { cols, rows }
      requestedSize = request
      void window.wu.invoke('terminal:resize', { id, ...request }).catch((error: unknown) => {
        if (disposed || requestedSize !== request) return
        if (!canRetry) {
          requestedSize = undefined
          console.error(error)
          return
        }
        // Une demande plus récente ou le démontage annule ce nouvel envoi.
        resizeRetry = setTimeout(() => {
          requestedSize = undefined
          syncSize(false)
        }, RESIZE_RETRY_DELAY_MS)
      })
    }
    const resized = term.onResize(() => syncSize())
    let wasVisible = Boolean(el.clientWidth && el.clientHeight)
    const observer = new ResizeObserver(() => {
      const visible = Boolean(el.clientWidth && el.clientHeight)
      const revealed = visible && !wasVisible
      wasVisible = visible
      if (restoring || !visible) return
      fit.fit()
      syncSize() // Un volet qui redevient visible peut avoir déjà cette taille côté xterm.
      // Le canvas peut encore afficher le thème précédent si aucun octet n'arrive après le retour.
      if (revealed) term.refresh(0, term.rows - 1)
    })
    observer.observe(el)
    const stopSaving = trackTerminalHistory(id, term, () => ready)

    const fail = (e: unknown) => term.write(`\x1b[31m[${String(e)}]\x1b[0m\r\n`)
    const connect = () => {
      if (terminalStore.isNew(id)) {
        // Marqué dès l'envoi pour qu'un remontage pendant le lancement se rattache.
        terminalStore.markStarted(id)
        requestedSize = { cols: term.cols, rows: term.rows }
        flush()
        void window.wu
          .invoke('terminal:create', {
            id,
            cwd: history?.cwd ?? cwd,
            cols: term.cols,
            rows: term.rows,
          })
          .catch(fail)
        return
      }
      void window.wu.invoke('terminal:attach', { id }).then(
        (replay) => {
          if (disposed) return
          show(replay.data, replay.offset, 0) // le rejeu n'a jamais été compté comme non acquitté
          flush()
          syncSize() // Le premier fit a eu lieu avant que le PTY soit rattaché.
        },
        (e: unknown) => {
          if (disposed) return
          fail(e)
          flush() // sans rejeu : on affiche quand même ce qui arrive, sans le retenir indéfiniment
        },
      )
    }
    if (history) {
      // La sérialisation encode les retours à la ligne à la largeur d'origine.
      term.resize(history.cols, history.rows)
      term.write(history.data + RESTORED_SEPARATOR, () => {
        if (disposed) return
        fit.fit()
        restoring = false
        connect()
      })
    } else connect()

    return () => {
      disposed = true
      clearTimeout(resizeRetry)
      stopSaving()
      observer.disconnect()
      input.dispose()
      resized.dispose()
      unsubscribe()
      unsubscribeTheme()
      mountedTerminals.delete(id)
      term.dispose()
      termRef.current = null
    }
    // Le terminal est créé une seule fois par volet : id et cwd ne changent pas pour un même volet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = terminalTheme(opacity)
  }, [opacity])

  useEffect(() => {
    const term = termRef.current
    if (!term || !ligatures) return
    // shortcut: les assembleurs de caractères de xterm ne servent qu'au rendu WebGL ; sans WebGL (ou après une perte
    // de contexte) l'interrupteur ne change rien et ne le signale pas. À revoir si le rendu DOM devient courant.
    const joiner = term.registerCharacterJoiner(ligatureRanges)
    return () => {
      // Au démontage, l'effet de création a déjà détruit le terminal : il n'y a plus rien à nettoyer.
      if (termRef.current === term) term.deregisterCharacterJoiner(joiner)
    }
  }, [ligatures])

  useEffect(() => {
    const requested = lastFocusRequest.current !== focusRequest
    lastFocusRequest.current = focusRequest
    if (active && (requested || !pane.current?.contains(document.activeElement))) {
      termRef.current?.focus()
    }
  }, [active, focusRequest])

  return (
    <div ref={pane} className="terminal-pane" data-active={active} data-ligatures={ligatures} onFocus={onFocus}
      style={{ '--terminal-opacity': `${opacity}%` } as CSSProperties}>
      {header}
      {searching && (
        <input
          className="terminal-search"
          aria-label="Rechercher dans le terminal"
          autoFocus
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setSearching(false)
              termRef.current?.focus()
            } else if (e.key === 'Enter') {
              const value = e.currentTarget.value
              if (e.shiftKey) searchRef.current?.findPrevious(value)
              else searchRef.current?.findNext(value)
            }
          }}
        />
      )}
      <div ref={container} className="terminal-host" data-terminal-id={id} onMouseDown={onFocus} />
    </div>
  )
}
