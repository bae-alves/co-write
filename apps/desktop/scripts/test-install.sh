#!/bin/bash
# Installs co-write as people do, starts it, and looks at what that did to the system.
#
#   test-install.sh deb <package> [<package of an older version>]
#   test-install.sh source          # scripts/install-local.sh
#
# Only for a throwaway Debian or Ubuntu, as root: it installs programs and a user, and removes
# co-write. CI runs it on several systems, and a release on the package it is about to publish. Here:
#
#   docker run --rm --cap-add SYS_ADMIN --security-opt seccomp=unconfined \
#     --security-opt apparmor=unconfined --shm-size 1g -e THROWAWAY=yes \
#     -v "$PWD/scripts:/scripts:ro" -v "$PWD/dist:/packages:ro" ubuntu:24.04 \
#     /scripts/test-install.sh deb /packages/co-write-0.0.0-amd64.deb
#
# (The options are what Chromium's sandbox needs in a container.)
set -euo pipefail

if [ "${THROWAWAY:-}" != yes ] || [ "$(id -u)" != 0 ]; then
  echo 'This changes the system. As root, on a throwaway one, set THROWAWAY=yes.' >&2
  exit 2
fi

mode=${1:?deb or source}
here=$(cd "$(dirname "$0")/.." && pwd)
failures=0
# Ubuntu's: only programs with an AppArmor profile get a sandbox. The .deb brings one.
restricted=/proc/sys/kernel/apparmor_restrict_unprivileged_userns
export DEBIAN_FRONTEND=noninteractive
unset DISPLAY WAYLAND_DISPLAY

# check <what should be so> <command...>
check() {
  local what=$1
  shift
  if "$@"; then
    echo "ok    $what"
  else
    echo "FAIL  $what"
    failures=$((failures + 1))
  fi
}
nothing() { [ -z "$1" ] || { echo "$1" | head -n 20; return 1; }; }
same() { diff <(echo "$1") <(echo "$2"); }

# Without what is only recommended: a dependency that the package forgets is missing here, too.
apt_get() { apt-get -qq -y --no-install-recommends --allow-downgrades "$@" > /tmp/apt.log 2>&1 || { tail -n 20 /tmp/apt.log; return 1; }; }

# The user who writes. `as` runs a command as them, with nothing of root's environment.
writer=writer
home="/home/$writer"
as() {
  runuser -u "$writer" -- env -i HOME="$home" USER="$writer" LANG=C.UTF-8 DISPLAY=:99 \
    PATH="$home/bin:$home/.local/bin:/usr/local/bin:/usr/bin:/bin" "$@"
}
new_writer() {
  id "$writer" > /dev/null 2>&1 || useradd --create-home --shell /bin/bash "$writer"
  as mkdir -p "$home/notes" "$home/bin"
  echo '# Hello' | as tee "$home/notes/hello.md" > /dev/null
}

screen() {
  apt_get install procps xvfb xdotool xdg-utils desktop-file-utils libglib2.0-bin
  Xvfb :99 -screen 0 1280x800x24 > /tmp/xvfb.log 2>&1 &
  xvfb=$!
  trap 'kill "$xvfb" 2> /dev/null || true' EXIT
}

# All of its processes, or with `main` only the one that the others belong to.
app_pids() {
  local pid
  for pid in $(pgrep -u "$writer"); do
    [ "$(readlink "/proc/$pid/exe")" = "$app/co-write" ] || continue
    if [ "${1:-}" != main ] || ! grep -qsz '^--type=' "/proc/$pid/cmdline"; then echo "$pid"; fi
  done
}
# As a desktop does when the session ends. Only the main process: without the others, it crashes.
quits() {
  # shellcheck disable=SC2046
  kill $(app_pids main) || return 1
  for _ in $(seq 40); do
    [ -n "$(app_pids)" ] || return 0
    sleep 0.5
  done
  # shellcheck disable=SC2046
  kill -KILL $(app_pids)
  return 1
}
# The page sets this title once it shows the file, so all of the app works by then.
opened() {
  for _ in $(seq 60); do
    if as xdotool search --name '^hello\.md .* notes .* co-write$' > /dev/null 2>&1; then return 0; fi
    sleep 0.5
  done
  tail -n 20 /tmp/app.log
  return 1
}
# Pages run in a process that sees no other processes. Without a sandbox, it is in the same
# namespace as the rest of the system.
sandboxed() {
  local page
  page=$(pgrep -u "$writer" -f -- "$app/co-write.*--type=renderer" | head -n 1)
  [ -n "$page" ] && [ "$(readlink "/proc/$page/ns/pid")" != "$(readlink /proc/self/ns/pid)" ]
}

# Starts it from a terminal and from a file manager, and tries to run something else with it.
try_app() {
  echo "require('fs').writeFileSync('$home/ran', '')" | as tee "$home/other.js" > /dev/null
  rm -f "$home/ran"

  as NODE_OPTIONS="--require=$home/other.js" co-write --inspect=9444 "$home/notes/hello.md" > /tmp/app.log 2>&1 &
  check 'opens a file from the terminal' opened
  check 'keeps its pages in the sandbox' sandboxed
  check 'does not run code from NODE_OPTIONS' [ ! -e "$home/ran" ]
  check 'does not open a debugger with --inspect' bash -c '! (exec 3<> /dev/tcp/127.0.0.1/9444) 2> /dev/null'
  check 'quits' quits

  as ELECTRON_RUN_AS_NODE=1 co-write "$home/other.js" > /tmp/app.log 2>&1 &
  # Node would have been done by then.
  sleep 5
  check 'does not run as Node' [ ! -e "$home/ran" ]
  check 'quits' quits

  as gio open "$home/notes/hello.md" > /tmp/app.log 2>&1 || true
  check 'opens Markdown from a file manager' opened
  check 'quits' quits
}

# The program that opens each type that any program lists, for the two ways that desktops ask.
default_programs() {
  local type
  for type in $types; do
    echo "$type $(as xdg-mime query default "$type") $(as gio mime "$type" 2> /dev/null | sed -n 's/^Default application.*: //p')"
  done
}
# Programs that open other types, with names after co-write's: the first in the alphabet gets a type.
other_programs() {
  apt_get install geany evince
  types=$({
    cut -d = -f 1 /usr/share/applications/mimeinfo.cache | grep /
    printf '%s\n' text/markdown text/plain application/json application/yaml text/yaml application/toml \
      application/xml text/xml text/rtf application/rtf application/pdf text/html image/png
  } | sort -u)
}
not_markdown() { grep -v '^text/markdown ' <<< "$1"; }
markdown() { grep '^text/markdown ' <<< "$1"; }

test_deb() {
  local package=$1 older=${2:-} before after
  app=/opt/co-write
  parts() {
    find / -xdev \( -path /proc -o -path /sys -o -path /tmp -o -path "$home" -o -path /home -o -path /packages \
      -o -path /scripts -o -path /var/cache -o -path /var/log \) -prune -o -name '*co-write*' -print
  }

  apt-get -qq update
  # First, so that nothing else brings the libraries that it needs.
  check 'installs' apt_get install "$package"
  check 'finds all its libraries' nothing "$(ldd $app/co-write | grep 'not found' || true)"
  check 'belongs to root' nothing "$(find $app ! -user root)"
  check 'can be changed by root only' nothing "$(find $app ! -type l -perm /022)"
  check 'has no setuid program but the sandbox' nothing "$(find $app -perm /6000 ! -path $app/chrome-sandbox)"

  screen
  new_writer
  try_app
  check 'is removed' apt_get purge co-write
  # Where the system keeps crashes, one shows up here, too.
  check 'leaves nothing behind' nothing "$(parts)"
  check 'leaves what the writer has' [ -d "$home/.config/@co-write" ]

  other_programs
  before=$(default_programs)
  if [ -n "$older" ]; then
    apt_get install "$older"
    check 'updates an older version' apt_get install "$package"
  else
    apt_get install "$package"
    check 'installs over itself' apt_get install --reinstall "$package"
  fi
  after=$(default_programs)
  check 'opens Markdown' same "$(markdown "$after")" 'text/markdown co-write.desktop co-write.desktop'
  check "takes no other type ($(wc -l <<< "$types") types)" same "$(not_markdown "$before")" "$(not_markdown "$after")"
  as co-write "$home/notes/hello.md" > /tmp/app.log 2>&1 &
  check 'still opens a file' opened
  check 'quits' quits
}

# The app must have been built (`electron-builder --linux dir`); `pnpm` is left out here.
test_source() {
  local before after script
  script="$home/source/scripts/install-local.sh"
  app="$home/.local/opt/co-write"

  apt-get -qq update
  # Only for its libraries.
  apt_get install libgtk-3-0 libnss3 libxss1 libxtst6 libsecret-1-0 libasound2t64 libgbm1 libnotify4
  screen
  new_writer
  other_programs
  before=$(default_programs)

  mkdir -p "$home/source/dist"
  cp -a "$here/scripts" "$here/resources" "$home/source/"
  cp -a "$here/dist/linux-unpacked" "$home/source/dist/"
  chown -R "$writer:" "$home/source"
  printf '#!/bin/sh\n' > "$home/bin/pnpm"
  chmod 755 "$home/bin/pnpm"
  check 'installs' as sh "$script" > /tmp/install.log 2>&1
  cat /tmp/install.log
  if [ "$(cat "$restricted" 2> /dev/null)" = 1 ]; then
    check 'says that it cannot start on this system' grep -q 'will not start' /tmp/install.log
    echo 0 > "$restricted"
  fi
  after=$(default_programs)
  check 'opens Markdown' same "$(markdown "$after")" 'text/markdown co-write.desktop co-write.desktop'
  check "takes no other type ($(wc -l <<< "$types") types)" same "$(not_markdown "$before")" "$(not_markdown "$after")"
  check 'has a valid launcher' desktop-file-validate "$home/.local/share/applications/co-write.desktop"
  check 'can be changed by the writer only' nothing "$(find "$app" ! -type l -perm /022)"
  try_app
  check 'installs again' as sh "$script"
  as gio open "$home/notes/hello.md" > /tmp/app.log 2>&1 || true
  check 'still opens Markdown from a file manager' opened
  check 'quits' quits
}

case $mode in
  deb) test_deb "${2:?the package}" "${3:-}" ;;
  source) test_source ;;
  *) echo "deb or source, not $mode" >&2; exit 2 ;;
esac

echo
if [ "$failures" -gt 0 ]; then
  echo "$failures checks failed."
  exit 1
fi
echo 'Every check passed.'
