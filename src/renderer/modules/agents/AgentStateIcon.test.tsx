import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { AgentState } from '../../../shared/ipc'
import { iconSize } from '../shell/icon-size'
import { AgentStateIcon } from './AgentStateIcon'

const states: AgentState[] = ['starting', 'working', 'waiting', 'done', 'error']

it.each(states)('affiche une icône Lucide décorative pour l’état %s', (state) => {
  const html = renderToStaticMarkup(<AgentStateIcon state={state} />)
  expect(html).toContain(`data-state="${state}"`)
  expect(html).toMatch(/<svg[^>]*class="[^"]*lucide[^"]*"[^>]*aria-hidden="true"/)
  expect(html).toContain(`width="${iconSize.state}" height="${iconSize.state}"`)
  expect(html.replace(/<[^>]*>/g, '')).toBe('')
})

it('donne une icône distincte à chaque état', () => {
  const shapes = states.map((state) => renderToStaticMarkup(<AgentStateIcon state={state} />).replace(/data-state="\w+"/, ''))
  expect(new Set(shapes).size).toBe(states.length)
})
