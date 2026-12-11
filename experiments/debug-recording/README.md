# The recorded `nova` debugger session

The eight frames in `public/lab/nova-trace.json` came from running the distributed AArch64 executable inside a local QEMU 10.2.2 guest with Linux 7.2.12. Each snapshot shows the state **before** the displayed instruction. The kernel's register set and four 64-bit words from the initial stack were read while the program was stopped. The executable does not use the stack after startup.

The recorder starts only the included `nova` with a fixed digest and an empty environment. It supplies no arguments besides the guest program name. At each step it checks the observed PC and four instruction bytes against the known program before attaching the readable assembly label. Standard output is captured directly. After the first `svc`, the next frame contains 154 bytes of output and `x0` contains the successful write count. The final `svc` exits. Its result appears as `exitCode` outside the frames, since a process that has exited no longer has a register snapshot.

## Check the shipped recording

This compares the captured instructions, write arguments, output, stack shape and exit status with the shipped file. It uses Python 3 and requires no VM or network.

```sh
python3 experiments/debug-recording/verify.py
```

## Capture a fresh session

Install Python 3, Go, and `qemu-system-aarch64`. Supply a bootable AArch64 Linux Image with virtio PCI, block storage, VFAT, tmpfs, devtmpfs and ptrace support. This command creates a disposable guest from local files. It does not download an image or use guest networking.

```sh
python3 experiments/debug-recording/record.py --kernel /path/to/arm64/Image --output /tmp/nova-trace.json
python3 experiments/debug-recording/verify.py /tmp/nova-trace.json
```

Omit `--output` to replace the checked-in capture. Instructions, write results and exit status repeat. Linux address randomization is left on, so stack addresses may change between runs. QEMU exposes only a temporary read-only volume containing the small recorder and sample program. Guest output is held in tmpfs. The JSON contains no host path, guest PID or environment strings. It can be replayed without starting Linux.

## Live instruction stepping

The live guest uses the same observation loop as the recorder. Build its fixed-purpose observer with Go and inspect the resulting Linux AArch64 executable.

```sh
sh experiments/debug-recording/build-observer.sh
file public/lab/nova-observer
```

The page copies both binaries into a disposable unkernel guest and starts `/tmp/nova-observer` with pipes. The observer checks the hash of `/tmp/nova`, launches its own child and reports each observed frame as one JSON line. It waits for the single input byte `s` before asking Linux to execute the next instruction. The final reply contains the output and exit code. There is no attach command or target selector.

The pipe protocol and all eight stops were checked with the shipped observer in a QEMU AArch64 Linux guest. With the pinned SDK installed, `node --test tests/debug-live.test.mjs` exercises the same observer inside unkernel. The SDK must support launching the Go observer and single-stepping its child via ptrace for live mode to work.

## Test in the official browser guest

On 10 December 2026 the shipped `nova` and `nova-observer` ran together in the official [unkernel browser demo](https://unkernel.dev/?data=0&net=0&cpus=1), on Debian 13 with Linux 7.3.8+ aarch64. The observer reported eight distinct instruction addresses from `0x4000b0` to `0x4000cc`, followed by the CV and exit code 0. A second process was left stopped at `0x4000c0`, with `x0=1`, `x1=0x4000d0`, `x2=0x9a`, and `x8=0x40`. This checks guest execution on the official web build. The pinned npm SDK and the deployed zm.md page have their own integration checks.

To repeat this interactively, use **Transfers → Send files** in a fresh guest. Select `public/lab/nova`, `public/lab/nova-observer`, and `experiments/debug-recording/terminal-demo.sh`. In its terminal, run:

```sh
cp ~/Downloads/nova ~/Downloads/nova-observer /tmp/
chmod +x /tmp/nova /tmp/nova-observer
sh ~/Downloads/terminal-demo.sh
```

Enter steps once. Type `c` and press Enter to finish. This guest uses temporary storage and no guest networking.
