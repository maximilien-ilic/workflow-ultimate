// Le message d'Electron préfixe l'erreur du main ; seule la fin est utile à l'utilisateur.
export const ipcMessage = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
