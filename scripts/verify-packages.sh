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

desktop_name=io.github.maximilien-ilic.workflow-ultimate.desktop
(cd "$scratch" && "$appimage" --appimage-extract "$desktop_name" >/dev/null)
image_desktop="$scratch/squashfs-root/$desktop_name"
pacman_desktop="$scratch/pacman.desktop"
bsdtar -xOf "${packages[0]}" "usr/share/applications/$desktop_name" > "$pacman_desktop"

for desktop in "$image_desktop" "$pacman_desktop"; do
  grep -Fxq 'Actions=Show;NewAgent;Overview;' "$desktop" || status=1
  for section in Show NewAgent Overview; do
    grep -Fxq "[Desktop Action $section]" "$desktop" || status=1
  done
done

for action in window.show agents.quick-launch agents.overview; do
  grep -Fx "Exec=AppRun --action $action" "$image_desktop" || status=1
  grep -Fx "Exec=workflow-ultimate --action $action" "$pacman_desktop" || status=1
done

# Installer depuis l’AppImage seule, avec un nom contenant des espaces et un profil isolé.
standalone="$scratch/Workflow Ultimate.AppImage"
cp "$appimage" "$standalone"
APPIMAGE_EXTRACT_AND_RUN=1 XDG_DATA_HOME="$scratch/data" "$standalone" --install-desktop
installed="$scratch/data/applications/$desktop_name"
for action in window.show agents.quick-launch agents.overview; do
  grep -Fx "Exec=\"$standalone\" --action $action" "$installed" || status=1
done

exit "$status"
