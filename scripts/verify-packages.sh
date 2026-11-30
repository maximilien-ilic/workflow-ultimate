#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
appimages=(dist/*.AppImage)
packages=(dist/*.pacman)
if [[ ${#appimages[@]} != 1 || ! -f ${appimages[0]} || ${#packages[@]} != 1 || ! -f ${packages[0]} ]]; then
  echo 'Construisez une AppImage et un paquet pacman dans dist/ avec npm run dist.' >&2
  exit 1
fi

scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
appimage="$PWD/${appimages[0]}"
(cd "$scratch" && "$appimage" --appimage-extract resources/LICENSE >/dev/null)

status=0
if ! cmp LICENSE "$scratch/squashfs-root/resources/LICENSE"; then
  echo 'AppImage : licence MIT absente ou différente.' >&2
  status=1
fi

if ! bsdtar -xOf "${packages[0]}" 'opt/Workflow Ultimate/resources/LICENSE' | cmp LICENSE -; then
  echo 'pacman : licence MIT absente ou différente.' >&2
  status=1
fi

if ! bsdtar -xOf "${packages[0]}" .PKGINFO | grep -Fx 'depend = git' >/dev/null; then
  echo 'pacman : git absent des dépendances.' >&2
  status=1
fi

exit "$status"
