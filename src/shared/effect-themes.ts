import type { AppTheme } from './theme-settings'

export const effectThemeIds = {
  sakura: 'sakura',
  aurora: 'aurore',
  synthwave: 'synthwave',
  phosphor: 'phosphore',
  abyss: 'abysses',
  embers: 'braises',
  neonRain: 'pluie-neon',
  autumn: 'automne',
} as const

export const effectThemes: readonly AppTheme[] = [
  {
    id: effectThemeIds.sakura, name: 'Sakura', scheme: 'light',
    background: 'vergers', effect: 'petals', radius: 22, skin: 'soft',
    colors: {
      'sky-top': '#f7c9da', 'sky-low': '#fdeef3', ridge: '#e7a9c3', salt: '#fff6f4', lake: '#f4a6bf',
      'lake-deep': '#c85f86', tree: '#d96f95', panel: '#fffbfb',
      raised: '#fdeaf0', line: '#f0c3d2', fg: '#3d1f2d', muted: '#7c5164',
      accent: '#b32558', 'accent-fg': '#ffffff', blue: '#20618a', warn: '#7d5200',
      ok: '#1b694a', error: '#6d35a3', add: '#d9f1e2', del: '#fbd9e2',
    },
  },
  {
    id: effectThemeIds.aurora, name: 'Aurore', scheme: 'dark',
    background: 'aurore', effect: 'stars',
    colors: {
      'sky-top': '#050d24', 'sky-low': '#123a4a', ridge: '#0d2440', salt: '#1c3a4c', lake: '#0f5b5c',
      'lake-deep': '#03101c', tree: '#6ff0c0', panel: '#081420',
      raised: '#10222f', line: '#23505a', fg: '#e8fbf6', muted: '#9fc9c9',
      accent: '#6ff0c4', 'accent-fg': '#03211a', blue: '#8fc7ff', warn: '#f2cf72',
      ok: '#8ff0a6', error: '#e0a8ff', add: '#0f3a2c', del: '#43182f',
    },
  },
  {
    id: effectThemeIds.synthwave, name: 'Synthwave', scheme: 'dark',
    background: 'horizon', effect: 'stars', radius: 6, skin: 'neon',
    colors: {
      'sky-top': '#12063a', 'sky-low': '#ff77c8', ridge: '#4a1073', salt: '#3a1260', lake: '#ff2e88',
      'lake-deep': '#170530', tree: '#c2257e', panel: '#140a2e',
      raised: '#25124a', line: '#5a2f8f', fg: '#fdeaff', muted: '#c9a9ea',
      accent: '#ff6fc4', 'accent-fg': '#2c0420', blue: '#5fe9ff', warn: '#ffd166',
      ok: '#6ff5b5', error: '#ffa48a', add: '#0f3a3a', del: '#4d1038',
    },
  },
  {
    id: effectThemeIds.phosphor, name: 'Phosphore', scheme: 'dark',
    background: 'phosphore', effect: 'none', radius: 2, skin: 'crt',
    colors: {
      'sky-top': '#03110a', 'sky-low': '#0a2a18', ridge: '#07200f', salt: '#0b2a17', lake: '#0c3d22',
      'lake-deep': '#010a05', tree: '#2bd67b', panel: '#04130b',
      raised: '#0a2415', line: '#1c5a38', fg: '#c9ffdf', muted: '#7fd3a3',
      accent: '#4dff9d', 'accent-fg': '#00210f', blue: '#8fe8ff', warn: '#ffd76a',
      ok: '#4dff9d', error: '#ffa8c8', add: '#0c3a22', del: '#43202a',
    },
  },
  {
    id: effectThemeIds.abyss, name: 'Abysses', scheme: 'dark',
    background: 'abysses', effect: 'bubbles', radius: 20,
    colors: {
      'sky-top': '#0a5f86', 'sky-low': '#2aa6c4', ridge: '#0c4a72', salt: '#1b5f80', lake: '#0f6f9c',
      'lake-deep': '#021a33', tree: '#ff8fa3', panel: '#06223a',
      raised: '#0d3350', line: '#1f5a80', fg: '#e6f8ff', muted: '#9ccbe0',
      accent: '#6fdcf7', 'accent-fg': '#02222f', blue: '#8fe1ff', warn: '#ffd27d',
      ok: '#7fe8c0', error: '#ffb0d0', add: '#0e4440', del: '#4a2140',
    },
  },
  {
    id: effectThemeIds.embers, name: 'Braises', scheme: 'dark',
    background: 'braises', effect: 'embers', radius: 8,
    colors: {
      'sky-top': '#170a0a', 'sky-low': '#8a2f14', ridge: '#2a0f0c', salt: '#3b1a12', lake: '#e2511a',
      'lake-deep': '#0d0404', tree: '#ff9d4d', panel: '#180c0a',
      raised: '#2b1610', line: '#5f2e1c', fg: '#fff0e2', muted: '#dcb094',
      accent: '#ffa05c', 'accent-fg': '#2b0f00', blue: '#8fd0ff', warn: '#ffd166',
      ok: '#a6e0a0', error: '#e0a8ff', add: '#23381c', del: '#5a1a14',
    },
  },
  {
    id: effectThemeIds.neonRain, name: 'Pluie néon', scheme: 'dark',
    background: 'pluie', effect: 'rain', radius: 12, skin: 'neon',
    colors: {
      'sky-top': '#080a1e', 'sky-low': '#27306b', ridge: '#141743', salt: '#20245c', lake: '#5b2bd6',
      'lake-deep': '#060616', tree: '#ff4fa0', panel: '#0d0f26',
      raised: '#181b40', line: '#353a7a', fg: '#eef0ff', muted: '#b1b6e6',
      accent: '#ff78b8', 'accent-fg': '#2d0418', blue: '#73d4ff', warn: '#ffd56e',
      ok: '#82ecc0', error: '#ffb088', add: '#11393a', del: '#4b1538',
    },
  },
  {
    id: effectThemeIds.autumn, name: 'Automne', scheme: 'light',
    background: 'lac', effect: 'leaves', radius: 16,
    colors: {
      'sky-top': '#e8b98a', 'sky-low': '#fbe9d2', ridge: '#c98f62', salt: '#fff6ea', lake: '#c8553d',
      'lake-deep': '#7a2c1c', tree: '#9a3b22', panel: '#fffaf2',
      raised: '#fbecd9', line: '#e6c6a2', fg: '#38200f', muted: '#75533b',
      accent: '#a63a17', 'accent-fg': '#ffffff', blue: '#1c6080', warn: '#7b5200',
      ok: '#3f6212', error: '#6d35a3', add: '#e4f0d2', del: '#f9dccf',
    },
  },
]
