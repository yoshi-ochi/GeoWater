#!/bin/sh
# 撮影して警告を短く出す: tools/look.sh 名前 'JSON' 幅 高さ 列
T=${T:-57} timeout 59 sh "$(dirname "$0")/shoot.sh" "$@" 2>&1 | grep -v "useProgram\|^0$" | cut -c1-240 | head -14
