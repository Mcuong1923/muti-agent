#!/bin/sh
set -eu
cd "$(dirname "$0")" || exit 1
project_dir=$(pwd -P)

restart=no
case "${1:-}" in
  '') ;;
  --restart) restart=yes ;;
  -h|--help) printf 'Khởi động Hypexus: ./start.sh [--restart]\n'; exit 0 ;;
  *) printf 'Tham số không hợp lệ. Dùng ./start.sh [--restart].\n' >&2; exit 1 ;;
esac

export OFFICE_PORT="${OFFICE_PORT:-4320}"
case "$OFFICE_PORT" in
  *[!0-9]*) printf 'OFFICE_PORT cần là số từ 1 đến 65535.\n' >&2; exit 1 ;;
esac
if ! [ "$OFFICE_PORT" -ge 1 ] 2>/dev/null || ! [ "$OFFICE_PORT" -le 65535 ] 2>/dev/null; then
  printf 'OFFICE_PORT cần là số từ 1 đến 65535.\n' >&2
  exit 1
fi

# Nếu Node mặc định không chạy được, dùng bản Node 24 đã cài qua Homebrew.
if ! { node --version; } >/dev/null 2>&1; then
  for node_dir in /opt/homebrew/opt/node@24/bin /usr/local/opt/node@24/bin; do
    if [ -x "$node_dir/node" ] && { "$node_dir/node" --version; } >/dev/null 2>&1; then
      PATH="$node_dir:$PATH"
      export PATH
      break
    fi
  done
  if ! { node --version; } >/dev/null 2>&1; then
    printf 'Không chạy được Node.js. Hypexus cần Node.js 20.9 trở lên.\n' >&2
    exit 1
  fi
fi

listeners() {
  lsof -nP -tiTCP:"$OFFICE_PORT" -sTCP:LISTEN | sort -u
}

old_pid=
if command -v lsof >/dev/null 2>&1; then
  old_pid=$(listeners)
elif [ "$restart" = yes ]; then
  printf 'Cần lsof để nhận diện tiến trình đang giữ cổng.\n' >&2
  exit 1
fi

if [ -n "$old_pid" ]; then
  if [ "$restart" = no ]; then
    printf 'Cổng %s đang được sử dụng. Nếu đây là Hypexus, chạy ./start.sh --restart.\n' "$OFFICE_PORT" >&2
    exit 1
  fi
  case "$old_pid" in
    *[!0-9]*) printf 'Cổng %s có nhiều tiến trình đang lắng nghe.\n' "$OFFICE_PORT" >&2; exit 1 ;;
  esac
  if ! lsof -a -p "$old_pid" -d cwd -Fn | grep -Fxq "n$project_dir"; then
    printf 'Tiến trình %s trên cổng %s thuộc thư mục khác.\n' "$old_pid" "$OFFICE_PORT" >&2
    exit 1
  fi
fi

export OFFICE_DIST_DIR="${OFFICE_DIST_DIR:-.next-hypexus}"
[ -d node_modules ] || npm install --no-audit --no-fund
[ -s "$OFFICE_DIST_DIR/BUILD_ID" ] || npm run build -- --webpack

if [ -n "$old_pid" ]; then
  node --input-type=module <<'NODE'
import { createServer } from 'node:net';

try {
  // Kiểm tra có thể mở cổng local trước khi dừng phiên đang phục vụ.
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => probe.close(resolve));
  });
  const response = await fetch(`http://127.0.0.1:${process.env.OFFICE_PORT}/hq/api/state`, {
    redirect: 'error', signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw new Error('Không đọc được trạng thái Hypexus');
  const state = await response.json();
  if (!state.integration || !Array.isArray(state.agents) || !Array.isArray(state.tickets) || !Array.isArray(state.runs)) {
    throw new Error('Máy chủ trả về trạng thái không phải của Hypexus');
  }
  if (state.runs.some((run) => run.status === 'running') || state.tickets.some((ticket) => ticket.lock || ticket.status === 'doing')) {
    throw new Error('Agent còn đang chạy. Hãy đợi lượt chạy xong rồi thử lại');
  }
} catch (error) {
  console.error(`Chưa thể khởi động lại Hypexus: ${error.code || error.message}.`);
  process.exitCode = 1;
}
NODE
  if [ "$(listeners)" != "$old_pid" ]; then
    printf 'Tiến trình đang giữ cổng đã thay đổi. Hãy chạy lại lệnh.\n' >&2
    exit 1
  fi
  kill -TERM "$old_pid"
  attempts=0
  while [ -n "$(listeners)" ]; do
    attempts=$((attempts + 1))
    if [ "$attempts" -ge 25 ]; then
      printf 'Cổng %s chưa được giải phóng.\n' "$OFFICE_PORT" >&2
      exit 1
    fi
    sleep 0.2
  done
fi

printf 'Hypexus: http://localhost:%s/hq\n' "$OFFICE_PORT"
exec npm start
