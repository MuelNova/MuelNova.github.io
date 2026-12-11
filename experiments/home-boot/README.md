# Homepage boot

The normal homepage opens without a VM. **Restart -S** remounts the homepage on the same URL and starts the packaged ELF in unkernel. The browser keeps running the controls while the guest waits. Closing the controls discards the run. A completed run changes only this page instance.

The ELF maps a shared page, then forks. Its child stops itself with SIGSTOP before reading the title and again before reading the sky settings. Its parent observes each stop with wait4. At a stop, the parent can read or replace the 36-byte display record. The address in each reply comes from mmap. On resume, the child writes the committed bytes into a pipe. The final reply uses the pipe output and requires a successful child exit.

| Offset | Bytes | Field |
| --- | --- | --- |
| 0 | 32 | UTF-8 title, ending at the first zero byte or the end of the field |
| 32 | 3 | RGB star color |
| 35 | 1 | Number of background stars in the hero |

The title becomes read-only after the first step. The guest accepts no addresses or shell commands from the browser. React renders the title as text. Neither the record nor its address is saved.

## Build and test

Run from the repository root. The guest build uses Clang's AArch64 assembler and does not need a cross linker.

```sh
python3 experiments/card-httpd/build.py experiments/home-boot/home.c public/lab/home-boot
npm run test:linux:required
```

For an independent check, supply an ARM64 Linux Image with virtio-blk, VFAT, procfs and devtmpfs. Put only the guest and the test init on a temporary disk. The command below boots it read-only without a network device.

```sh
root=$(mktemp -d)
mkdir -p "$root/dev" "$root/proc"
cp public/lab/home-boot "$root/home-boot"
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -o "$root/init" experiments/home-boot/check_linux_arm64.go
qemu-system-aarch64 -machine virt -accel tcg -cpu max -m 384 \
  -kernel "$ZM_QEMU_KERNEL" -drive "file=fat:ro:$root,format=raw,if=none,id=root,readonly=on" \
  -device virtio-blk-pci,drive=root -append 'console=ttyAMA0 root=/dev/vda1 ro rootfstype=vfat init=/init panic=-1 quiet' \
  -display none -monitor none -serial stdio -nic none -no-reboot
ZM_QEMU_ROOT="$root" node tests/home-boot-page.mjs
```

The first check inspects the stopped child in procfs, tests readback and resumes the child. The second drives the actual homepage in jsdom. It replaces the SDK transport with QEMU serial I/O. All memory replies come from the guest ELF. This DOM test needs esbuild and jsdom and accepts ZM_NODE_MODULES and ZM_TEST_MODULES for their respective package directories.
