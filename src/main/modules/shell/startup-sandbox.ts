export function startupSandboxError(isPackaged: boolean, hasNoSandbox: boolean): string | undefined {
  if (!isPackaged || !hasNoSandbox) return undefined

  return [
    'Chromium a reçu --no-sandbox. Workflow Ultimate exige le sandbox.',
    'Retirez cette option ou la variable ELECTRON_DISABLE_SANDBOX si vous les avez définies.',
    'Pour l’AppImage, vérifiez que la commande unshare est disponible et que le système autorise les espaces de noms utilisateur.',
  ].join('\n')
}
