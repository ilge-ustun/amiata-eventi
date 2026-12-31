#!/usr/bin/env bash
# amiata cycle        one collection run (what launchd starts every morning)
# amiata login        log in to Instagram/Facebook: open http://localhost:6080/vnc.html on the Mac
# amiata claude-login sign in to Claude with your subscription (once)
# amiata shell        a shell inside the container, for debugging
set -euo pipefail
REPO_DIR=$HOME/repo
: "${GITHUB_REPO:=ilge-ustun/amiata-eventi}"

screen() {
  Xvfb :99 -screen 0 1360x1100x24 -nolisten tcp >/dev/null 2>&1 &
  sleep 1; fluxbox >/dev/null 2>&1 &
}

repo() {
  [ -n "${GITHUB_TOKEN:-}" ] || { echo "GITHUB_TOKEN is not set (see docker/.env.example)"; exit 1; }
  # The token is used only for this one repository and is not written into the git config.
  git config --global credential.helper '!f() { echo username=x-access-token; echo "password=$GITHUB_TOKEN"; }; f'
  git config --global user.name "amiata-bot"; git config --global user.email "amiata-bot@users.noreply.github.com"
  if [ ! -d "$REPO_DIR/.git" ]; then git clone -q "https://github.com/$GITHUB_REPO" "$REPO_DIR"; fi
  cd "$REPO_DIR"; git pull -q --rebase --autostash
  [ -d node_modules ] && [ package-lock.json -ot node_modules ] || npm ci --no-audit --no-fund --silent
}

case "${1:-cycle}" in
  cycle) repo; screen; exec collector/run.sh ;;
  login)
    repo; screen
    x11vnc -display :99 -forever -nopw -localhost -quiet >/dev/null 2>&1 &
    websockify --web /usr/share/novnc 6080 localhost:5900 >/dev/null 2>&1 &
    echo "Open http://localhost:6080/vnc.html on the Mac, log in to Instagram and Facebook, then close the browser window."
    exec node collector/login.mjs ;;
  claude-login) exec claude ;;
  shell) exec bash ;;
  *) echo "unknown command: $1"; exit 1 ;;
esac
