#!/usr/bin/env bash
set -euo pipefail

# Prepare the official editor in an isolated directory on a disposable runner.
test "${GITHUB_ACTIONS:-}" = true
test "${RUNNER_ENVIRONMENT:-}" = github-hosted
test "${RUNNER_OS:-}" = Linux
test "${RUNNER_ARCH:-}" = X64
test -n "${GITHUB_ENV:-}"

package=$(mktemp)
trap 'rm -f -- "$package"' EXIT
url=https://update.code.visualstudio.com/1.100.0/linux-deb-x64/stable
expected=e2a0fdfda3f9106bf4de745c197e56e2617de9b8a8148e9fb28ac4b48849a7e9
curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 --max-time 300 "$url" -o "$package"
echo "$expected  $package" | sha256sum --check -

# Check the protected copy before extracting. Keep the package's sandbox permissions.
root=$(sudo mktemp -d /opt/srijika-editor-XXXXXXXX)
sudo install -m 0644 "$package" "$root/code.deb"
echo "$expected  $root/code.deb" | sudo sha256sum --check -
sudo dpkg-deb --extract "$root/code.deb" "$root/dist"
sudo chmod 0755 "$root"
editor=$root/dist/usr/share/code
test "$(stat -c '%u:%a' "$editor/chrome-sandbox")" = 0:4755
test -x "$editor/bin/code"
echo "SRIJIKA_VSCODE_DIR=$editor" >> "$GITHUB_ENV"
