#!/bin/sh
# Run beside /tmp/nova and /tmp/nova-observer in an interactive ARM64 guest.
# Render only replies emitted by the live observer. Keep the inferior stopped between keys.
set -eu
test -t 0 && test -x /tmp/nova && test -x /tmp/nova-observer || { echo 'Open a terminal with both programs in /tmp.' >&2; exit 1; }
{
    printf ssss
    remaining=4
    while [ "$remaining" -gt 0 ]; do
        IFS= read -r key </dev/tty || break
        if [ "$key" = c ]; then
            while [ "$remaining" -gt 0 ]; do printf s; remaining=$((remaining-1)); done
        else
            printf s
            remaining=$((remaining-1))
        fi
    done
} | /tmp/nova-observer | {
    count=0
    while IFS= read -r row; do
        count=$((count+1))
        case "$row" in *'"error"'*) printf '%s\n' "$row"; break;; esac
        if [ "$count" -lt 5 ]; then continue; fi
        printf '%s\n' "$row" | awk '
          function field(k, s,q,t,p){q=sprintf("%c",34); t=q k q ":" q; p=index($0,t); if(!p)return ""; s=substr($0,p+length(t)); sub(/".*/, "", s); return s}
          {
            printf "\033[2J\033[H\033[36m./nova\033[0m   AArch64  /  unkernel\n\n"
            if ($0 ~ /"exited":true/) {print "EXITED"; print ""}
            else {
              printf "\033[33mSTOPPED\033[0m  %s    %s\n\n", field("pc"),field("instruction")
              printf "REGISTERS\n  x0   %-18s  x1   %s\n  x2   %-18s  x8   %s\n  sp   %s\n\n",field("x0"),field("x1"),field("x2"),field("x8"),field("sp")
            }
            s=field("stdout"); gsub(/\\n/,"\n",s); printf "STDOUT\n%s\n",s
            if ($0 !~ /"exited":true/) print "\033[90mEnter  Step       c + Enter  Continue\033[0m"
          }'
    done
}
