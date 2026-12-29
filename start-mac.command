#!/bin/bash
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Node.js is not installed. Get it from https://nodejs.org"; read -r; exit 1; }
[ -d node_modules ] || npm install
(sleep 1.5; open http://localhost:4545/control) &
node server.js
