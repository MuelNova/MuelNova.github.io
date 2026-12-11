# Browser Linux runtime

Opening `/debug` starts unkernel and runs the bundled AArch64 `nova` in the guest. The first visible stop is just before the write system call. One step shows the output and the return value in `x0`. No recorded frames are fetched by the hosted page. The UI does not bundle GDB or pwndbg.

## Live debugging

The browser checks WebAssembly JSPI and the site's `/lab/runtime/state.json`. An available manifest means the assets were packaged. It does not establish that the guest can single-step the program.

Starting a live session loads the SDK, the ELF and `/lab/nova-observer` from this site. The debugger requests one virtual CPU and 128 MiB of guest memory. The observer traces the bundled `nova` in guest Linux and reports each stop, register values, stack words and standard output. A browser compatibility problem, missing runtime, or unsupported guest tracing operation must be reported to the visitor. A recorded session remains available separately.

## Build and verify

Use Node 26 with JSPI for the release checks. Run these commands from the repository root.

```sh
npm ci
python3 experiments/debug-recording/verify.py
npm run setup:pwndbg
npm run build:release
```

unkernel is a required dependency. Installation via `npm ci`, development startup and site builds all run `experiments/runtime/prepare.mjs`. It checks the installed version and kernel file, then copies the browser distribution, WebAssembly, licenses and source references to `public/lab/runtime/`. Preparation fails when any required asset is unavailable.

The release command builds the site and runs `npm run test:linux:required`. Its debugger test, `tests/debug-live.test.mjs`, exercises stepping, writing and exiting inside the installed guest, alongside the other guest integration tests.

The deployed distribution includes `/lab/runtime/SOURCE.txt`, `LICENSE`, `LICENSE-MIT` and `THIRD-PARTY.md`. Keep these files with the runtime assets.

## Local development and offline playback

After a standard install, use `npm run dev` to run the site. To export the standalone replay, run `npm run preview:debug` and open `dist/debug-preview.html`. This file includes the recording and specimen for playback. It does not contain the Linux runtime. See the [recording instructions](../debug-recording/README.md) to capture a fresh session.

The legacy links `/lab#elf` and `/lab#meteor` still open the ELF inspector and the meteor experiment. The separate `/remix` editor keeps changes in the visitor's copy. Its Linux tab can start a real BusyBox shell on a compatible hosted build.
