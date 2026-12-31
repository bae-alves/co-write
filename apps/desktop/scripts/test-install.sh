#!/bin/bash
# Installs co-write as people do, starts it, and looks at what that did to the system.
#
#   test-install.sh deb <package> [<package of an older version>]
#   test-install.sh appimage <AppImage>
#   test-install.sh source          # scripts/install-local.sh
#
# Only for a throwaway Debian or Ubuntu, as root: it installs programs and a user, and removes
# co-write. CI runs it on several systems, and a release on the package it is about to publish. Here:
#
#   docker run --rm --cap-add SYS_ADMIN --cap-add SYS_PTRACE --security-opt seccomp=unconfined \
#     --security-opt apparmor=unconfined --shm-size 1g -e THROWAWAY=yes \
#     -v "$PWD/scripts:/scripts:ro" -v "$PWD/dist:/packages:ro" ubuntu:24.04 \
#     /scripts/test-install.sh deb /packages/co-write-0.0.0-amd64.deb
#
# (The options are what Chromium's sandbox needs in a container, and what this needs to look at it.)
set -euo pipefail

if [ "${THROWAWAY:-}" != yes ] || [ "$(id -u)" != 0 ]; then
  echo 'This changes the system. As root, on a throwaway one, set THROWAWAY=yes.' >&2
  exit 2
fi

mode=${1:?deb, appimage or source}
here=$(cd "$(dirname "$0")/.." && pwd)
failures=0
# Ubuntu's: only programs with an AppArmor profile get a sandbox. The .deb brings one.
restricted=/proc/sys/kernel/apparmor_restrict_unprivileged_userns
restriction=$(cat "$restricted" 2> /dev/null || true)
export DEBIAN_FRONTEND=noninteractive
unset DISPLAY WAYLAND_DISPLAY
# Without it, every installation indexes all manuals again, which takes minutes on GitHub's machines.
rm -f /var/lib/man-db/auto-update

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
  userdel --remove "$writer" > /dev/null 2>&1 || true
  useradd --create-home --shell /bin/bash "$writer"
  as mkdir -p "$home/notes" "$home/bin"
  echo '# Hello' | as tee "$home/notes/hello.md" > /dev/null
}

screen() {
  apt_get install procps xvfb xdotool xdg-utils desktop-file-utils libglib2.0-bin
  Xvfb :99 -screen 0 1280x800x24 > /tmp/xvfb.log 2>&1 &
  xvfb=$!
  trap 'kill "$xvfb" 2> /dev/null || true; [ "$restriction" != 1 ] || echo 1 > "$restricted"' EXIT
}
# What the .deb depends on; the others leave it to the system.
libraries() {
  local sound=libasound2
  [ -z "$(apt-cache madison libasound2t64)" ] || sound=libasound2t64
  apt_get install libgtk-3-0 libnotify4 libnss3 libxss1 libxtst6 libatspi2.0-0 libuuid1 libsecret-1-0 libgbm1 "$sound"
}

# Chromium's own processes say their type; the arguments of some are one string.
is_type() { tr '\0' ' ' < "/proc/$1/cmdline" 2> /dev/null | grep -- " --type=$2" > /dev/null; }
# All of its processes, or with `main` only the one that the others belong to.
app_pids() {
  local pid
  for pid in $(pgrep -u "$writer"); do
    # The folder of an AppImage has another name each time, so $app can be a pattern.
    # shellcheck disable=SC2053
    [[ "$(readlink "/proc/$pid/exe")" == $app/co-write ]] || continue
    if [ "${1:-}" != main ] || ! is_type "$pid" ''; then echo "$pid"; fi
  done
}
# Starts it in the background, from a terminal.
start() {
  as "$@" > /tmp/app.log 2>&1 &
  started=$!
}
# As a desktop does when the session ends. Only the main process: without the others, it crashes.
quits() {
  local status=0
  # shellcheck disable=SC2046
  kill $(app_pids main) || return 1
  for _ in $(seq 40); do
    [ -n "$(app_pids)" ] || break
    sleep 0.5
  done
  if [ -n "$(app_pids)" ]; then
    # shellcheck disable=SC2046
    kill -KILL $(app_pids)
    return 1
  fi
  [ -z "$started" ] || wait "$started" || status=$?
  # The system takes a moment to write a crash down.
  sleep 2
  if [ "$status" != 0 ] || crashed; then
    echo "Exit status: $status"
    tail -n 20 /tmp/app.log
    coredumpctl info --no-pager co-write 2> /dev/null | grep -E 'Signal:|Command Line:|^ +#' | head -n 30
    return 1
  fi
}
crashed() { find /var/crash /var/lib/systemd/coredump -name '*co-write*' 2> /dev/null | grep -q .; }
# The page sets this title once it shows the file, so all of the app works by then.
opened() {
  for _ in $(seq 60); do
    if as xdotool search --name '^hello\.md .* notes .* co-write$' > /dev/null 2>&1; then return 0; fi
    sleep 0.5
  done
  tail -n 20 /tmp/app.log
  return 1
}
page() {
  local pid
  for pid in $(app_pids); do
    if is_type "$pid" renderer; then echo "$pid"; return; fi
  done
}
# Pages run in a process that sees no other processes. Without a sandbox, it is in the same
# namespace as the rest of the system.
sandboxed() {
  local page theirs
  page=$(page)
  [ -n "$page" ] && theirs=$(readlink "/proc/$page/ns/pid") && [ "$theirs" != "$(readlink /proc/self/ns/pid)" ]
}
# It says so, and shows no page. The message waits for a click that never comes.
refuses() {
  for _ in $(seq 60); do
    if grep -q '^co-write does not open' /tmp/app.log; then break; fi
    sleep 0.5
  done
  # shellcheck disable=SC2046
  grep -q '^co-write does not open' /tmp/app.log && [ -z "$(page)" ] && kill -KILL $(app_pids) && sleep 1
}

# Starts it from a terminal, and tries to run something else with it, or without the sandbox.
try_app() {
  echo "require('fs').writeFileSync('$home/ran', '')" | as tee "$home/other.js" > /dev/null
  rm -f "$home/ran"

  start NODE_OPTIONS="--require=$home/other.js" co-write --inspect=9444 "$home/notes/hello.md"
  check 'opens a file from the terminal' opened
  check 'keeps its pages in the sandbox' sandboxed
  check 'does not run code from NODE_OPTIONS' [ ! -e "$home/ran" ]
  check 'does not open a debugger with --inspect' bash -c '! (exec 3<> /dev/tcp/127.0.0.1/9444) 2> /dev/null'
  check 'quits' quits

  start ELECTRON_RUN_AS_NODE=1 co-write "$home/other.js"
  # Node would have been done by then.
  sleep 5
  check 'does not run as Node' [ ! -e "$home/ran" ]
  check 'quits' quits

  start co-write --no-sandbox "$home/notes/hello.md"
  check 'does not open with --no-sandbox' refuses
}
try_file_manager() {
  started=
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
  # As deep as the icons and the crashes are. The rest are large, and not for packages.
  parts() {
    find / -xdev -maxdepth 7 \( -path /usr/local -o -path /opt/hostedtoolcache -o -path /usr/share/dotnet -o -path /proc -o -path /sys -o -path /tmp -o -path "$home" -o -path /home -o -path /packages \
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
  try_file_manager
  check 'is removed' apt_get purge co-write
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
  start co-write "$home/notes/hello.md"
  check 'still opens a file' opened
  check 'quits' quits
}

test_appimage() {
  local fuse=libfuse2
  app='/tmp/.mount_*'

  apt-get -qq update
  libraries
  [ -z "$(apt-cache madison libfuse2t64)" ] || fuse=libfuse2t64
  apt_get install "$fuse" fuse3
  screen
  new_writer
  install -o "$writer" -m 755 "$1" "$home/bin/co-write"

  as env -C "$home" co-write --appimage-extract co-write.desktop > /dev/null
  check 'has a launcher that keeps the sandbox' grep -q '^Exec=AppRun -- %U$' "$home/squashfs-root/co-write.desktop"
  if [ "$restriction" = 1 ]; then
    start co-write "$home/notes/hello.md"
    check 'does not open where it gets no sandbox' refuses
    echo 0 > "$restricted"
  fi
  # As the launcher does.
  start co-write -- "$home/notes/hello.md"
  check 'opens a file from its launcher' opened
  check 'quits' quits
  try_app
}

# The app must have been built (`electron-builder --linux dir`); `pnpm` is left out here.
test_source() {
  local before after script
  script="$home/source/scripts/install-local.sh"
  app="$home/.local/opt/co-write"

  apt-get -qq update
  libraries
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
  if [ "$restriction" = 1 ]; then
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
  try_file_manager
}

case $mode in
  deb) test_deb "${2:?the package}" "${3:-}" ;;
  appimage) test_appimage "${2:?the AppImage}" ;;
  source) test_source ;;
  *) echo "deb, appimage or source, not $mode" >&2; exit 2 ;;
esac

echo
if [ "$failures" -gt 0 ]; then
  echo "$failures checks failed."
  exit 1
fi
echo 'Every check passed.'
