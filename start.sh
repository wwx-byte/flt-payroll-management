#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
if [ ! -x ./payroll ]; then
  echo "请将可执行文件 payroll 放在 start.sh 同目录，并赋予执行权限。" >&2
  exit 1
fi
nohup ./payroll </dev/null >>payroll.log 2>&1 &
echo "已发起启动，PID=$!，日志：$(pwd)/payroll.log"
