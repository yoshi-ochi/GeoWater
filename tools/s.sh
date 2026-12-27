#!/bin/sh
# 複数の撮影を同時に走らせる: tools/s.sh 名前 '条件1' '条件2' ... (幅 W 高さ H 列 C は環境変数)
n=$1; shift; i=0; for s in "$@"; do node tools/shot.mjs ${n}_$i "[$s]" ${W:-800} ${H:-500} ${C:-2} & i=$((i+1)); done; wait
node tools/join.mjs $n $i
