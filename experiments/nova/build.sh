#!/bin/sh
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
out=${1:-"$here/../../public/lab/nova"}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Homebrew installs its versioned LLVM tools outside PATH.
objcopy=${LLVM_OBJCOPY:-llvm-objcopy}
if ! command -v "$objcopy" >/dev/null 2>&1; then
    for candidate in /opt/homebrew/opt/llvm*/bin/llvm-objcopy /usr/local/opt/llvm*/bin/llvm-objcopy /usr/bin/llvm-objcopy-*; do
        if [ -x "$candidate" ]; then objcopy=$candidate; break; fi
    done
fi
"${CLANG:-clang}" --target=aarch64-linux-gnu -c "$here/nova.s" -o "$tmp/nova.o"
"$objcopy" --only-section=.image --output-target=binary "$tmp/nova.o" "$tmp/nova"
install -m 755 "$tmp/nova" "$out"
