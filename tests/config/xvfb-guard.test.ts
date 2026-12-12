import { describe, expect, it } from 'vitest'
import { xvfbProblem } from './xvfb-guard'

const xvfbEnv = { DISPLAY: ':99', XAUTHORITY: '/tmp/xvfb-run.AbC123/Xauthority' }

describe('xvfb guard', () => {
  it('accepts an xvfb-run display', () => {
    expect(xvfbProblem(xvfbEnv)).toBeNull()
  })

  it('refuses a Wayland session', () => {
    expect(xvfbProblem({ ...xvfbEnv, WAYLAND_DISPLAY: 'wayland-0' })).toMatch(/WAYLAND_DISPLAY/)
  })

  it('refuses a real X display', () => {
    expect(xvfbProblem({ DISPLAY: ':0', XAUTHORITY: '/run/user/1000/xauth_x' })).toMatch(/xvfb-run/)
  })

  it('refuses a missing display', () => {
    expect(xvfbProblem({})).toMatch(/DISPLAY/)
  })
})
