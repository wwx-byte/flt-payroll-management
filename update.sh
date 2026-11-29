#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
umask 077

fail() { echo "$*" >&2; exit 1; }
exec 9>.payroll-update.lock
flock -n 9 || fail "已有更新在执行。"
[[ -f payroll.new && -s payroll.new && ! -L payroll.new ]] || fail "请先上传完整的 payroll.new。"
[[ -f payroll && ! -L payroll && ! payroll.new -ef payroll ]] || fail "部署目录中的程序文件异常。"
chmod u+x payroll.new
# Check the listener itself: old launches may have no pidfile or a stale one.
listener() { ss -H -ltnep 'sport = :8766'; }
listener_pid() {
  local line=$1 inode proc fd pid
  if [[ "$line" =~ pid=([0-9]+), ]]; then
    pid=${BASH_REMATCH[1]}
    [[ "${line#*pid=}" != *pid=* && /proc/$pid/exe -ef ./payroll ]] || return 1
    echo "$pid"
    return
  fi
  # Some ss installations omit process names but expose the listening socket inode.
  [[ "$line" =~ ino:([0-9]+) ]] || return 1
  inode=${BASH_REMATCH[1]}
  local found=''
  for proc in /proc/[0-9]*; do
    [[ "$proc/exe" -ef ./payroll ]] || continue
    for fd in "$proc"/fd/*; do
      [[ "$(readlink "$fd")" == "socket:[$inode]" ]] || continue
      [[ -z "$found" ]] || return 1
      found=${proc##*/}
      break
    done
  done
  [[ -n "$found" ]] || return 1
  echo "$found"
}
line=$(listener) || fail "ss 无法读取端口信息，未修改服务。"
old_pid=''
endpoint=8766
if [[ -n "$line" ]]; then
  [[ "$line" != *$'\n'* ]] || fail "8766 存在多个监听套接字，未修改服务：$line"
  old_pid=$(listener_pid "$line") || fail "8766 已占用，但无法证明监听者是本目录的 payroll，未修改服务：$line"
  read -r _ _ _ endpoint _ <<< "$line"
  host=${endpoint%:8766}
  host=${host#\[}
  host=${host%\]}
  [[ "$host" != '*' ]] || host='::'
  export HOST="$host"
else
  echo "8766 当前空闲，将按 HOST 环境变量或 .env 的地址启动新版。"
fi

stop_pid() {
  kill -TERM "$1" || return 1
  for ((i=0; i<150; i++)); do
    [[ ! -e /proc/$1/exe ]] && return 0
    sleep 0.2
  done
  return 1
}

start_service() {
  PORT=8766 nohup ./payroll 9>&- </dev/null >>payroll.log 2>&1 &
  new_pid=$!
  for ((i=0; i<75; i++)); do
    kill -0 "$new_pid" 2>/dev/null || return 1
    local active
    active=$(listener) || return 1
    if [[ -n "$active" && "$(listener_pid "$active")" == "$new_pid" ]]; then
      echo "$new_pid" > payroll.pid
      return 0
    fi
    sleep 0.2
  done
  return 1
}

# Keep the previous inode available before stopping the running process.
[[ payroll -ef payroll.previous ]] || ln -fT -- payroll payroll.previous
: >> payroll.log
if [[ -n "$old_pid" ]]; then
  stop_pid "$old_pid" || fail "旧服务未正常停止，程序尚未替换。"
fi
if mv -fT -- payroll.new payroll && start_service; then
  echo "更新成功，PID=$new_pid，监听 $endpoint。"
  exit 0
fi

if [[ -n "${new_pid:-}" && /proc/$new_pid/exe -ef ./payroll ]]; then
  stop_pid "$new_pid" || fail "新版未正常停止，请检查 payroll.log。"
fi
if [[ ! payroll -ef payroll.previous ]]; then
  mv -fT -- payroll payroll.new
  mv -fT -- payroll.previous payroll
fi
[[ -n "$old_pid" ]] || fail "新版未能启动，已恢复旧程序文件并保持原停服状态，请检查 payroll.log。"
start_service || fail "旧程序恢复启动失败，请检查 payroll.log。"
fail "更新失败，旧服务已恢复，详见 $PWD/payroll.log。"
