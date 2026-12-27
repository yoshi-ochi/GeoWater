#!/bin/sh
# 残ったページを閉じてから 1 本ずつ撮る: tools/shoot.sh 名前 'JSON' 幅 高さ 列
cd "$(dirname "$0")/.." && timeout 25 node tools/clean.mjs | grep -c 閉じる; T=${T:-55} timeout 60 node tools/shot.mjs "$@" || node tools/clean.mjs >/dev/null; date +%T
