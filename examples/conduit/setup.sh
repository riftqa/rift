#!/usr/bin/env bash
# Conduit self-hosting for RIFT real-app validation (2026-12-21 live run).
# Usage: setup.sh [all|install|start|seed|cleanup|stop]   (default: all)
# NOTE: workdir must NOT be /tmp on small-tmpfs VMs (backend deps ~300M).
# Prisma engines: if download from binaries.prisma.sh fails, set
# PRISMA_ENGINES_MIRROR to a reachable mirror and re-run install; the
# 2026-12-21 run used a local mirror because the egress proxy was flaky.
set -euo pipefail
WORK="${CONDUIT_WORKDIR:-$HOME/.conduit-work}"
DB="$WORK/backend/src/prisma/dev.db"
export no_proxy="${no_proxy:-127.0.0.1}"
mkdir -p "$WORK"

install() {
  cd "$WORK"
  [ -d backend ] || git clone https://github.com/gothinkster/node-express-realworld-example-app backend
  git -C backend checkout 30b68e1
  [ -d frontend ] || git clone https://github.com/TonyMckes/conduit-realworld-example-app frontend
  git -C frontend checkout 5e127d8
  sed -i.bak 's/provider = "postgresql"/provider = "sqlite"/' backend/src/prisma/schema.prisma
  cat > backend/.env <<'EOF'
DATABASE_URL="file:./dev.db"
JWT_SECRET="rift-conduit-local-validation"
NODE_ENV=production
PORT=3000
EOF
  (cd backend && npm install --no-audit --no-fund)
  (cd backend && npx prisma generate --schema src/prisma/schema.prisma \
    && npx prisma db push --schema src/prisma/schema.prisma)
  sed -i.bak "s/port: 3000/port: 4100/; s/localhost:3001/127.0.0.1:3000/" frontend/frontend/vite.config.js
  (cd frontend/frontend && npm install --no-audit --no-fund)
}

start() {
  (cd "$WORK/backend" && nohup npx nx serve api >"$WORK/backend.log" 2>&1 & echo $! >"$WORK/backend.pid")
  (cd "$WORK/frontend/frontend" && nohup npm run dev -- --host 127.0.0.1 >"$WORK/frontend.log" 2>&1 & echo $! >"$WORK/frontend.pid")
  for url in http://127.0.0.1:3000/api/articles http://127.0.0.1:4100/; do
    for i in $(seq 1 60); do curl -sf "$url" >/dev/null && break || sleep 2; done
    curl -sf "$url" >/dev/null || { echo "not up: $url (see $WORK/*.log)"; exit 1; }
  done
  echo "backend :3000, frontend :4100 up"
}

seed() {
  # Idempotent: register seed user (ignore exists), demo=1 (article list
  # only shows demo authors). Articles are NOT seeded here anymore: the
  # RIFT fixtures (conduit.seeded_article / conduit.published_article)
  # create and delete them per run over HTTP.
  curl -s -X POST http://127.0.0.1:3000/api/users -H 'Content-Type: application/json' \
    -d '{"user":{"username":"rift-user","email":"rift@example.com","password":"rift-conduit-pass"}}' >/dev/null || true
  python3 -c "import sqlite3;db=sqlite3.connect('$DB');db.execute(\"UPDATE \\\"User\\\" SET demo=1 WHERE username='rift-user'\");db.commit()"
  echo "seeded rift-user (demo=1); articles are fixture-owned"
}

cleanup() {
  # LEGACY manual reset from the first live run (SQLite). Regression no
  # longer depends on it: fixture teardown deletes over HTTP. Kept only
  # as a bootstrap reset for a dirty dev DB.
  python3 - <<PY
import sqlite3
db = sqlite3.connect("$DB")
db.execute('DELETE FROM "_UserFavorites"')
db.execute("""DELETE FROM "_ArticleToTag" WHERE "A" NOT IN
  (SELECT id FROM "Article" WHERE slug LIKE 'Seeded-article-for-favorite%')""")
db.execute("""DELETE FROM "Comment" WHERE "articleId" NOT IN
  (SELECT id FROM "Article" WHERE slug LIKE 'Seeded-article-for-favorite%')""")
db.execute("""DELETE FROM "Article" WHERE slug NOT LIKE 'Seeded-article-for-favorite%'""")
db.commit()
print("articles:", db.execute('SELECT count(*) FROM "Article"').fetchone()[0])
PY
}

stop() {
  for f in backend frontend; do
    [ -f "$WORK/$f.pid" ] && kill "$(cat "$WORK/$f.pid")" 2>/dev/null || true
  done
}

case "${1:-all}" in
  install) install ;;
  start) start ;;
  seed) seed ;;
  cleanup) cleanup ;;
  stop) stop ;;
  all) install; start; seed ;;
  *) echo "usage: $0 [all|install|start|seed|cleanup|stop]"; exit 2 ;;
esac
