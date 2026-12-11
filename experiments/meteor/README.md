# The meteor guest

`meteor` is a freestanding, statically linked AArch64 Linux program. It prints its PID, enters the exported function `spawn_meteor`, and calls `kill(getpid(), SIGSTOP)`. This is a cooperative breakpoint. The operating system suspends the process until a controller sends `SIGCONT`. The browser should confirm the stopped state in `/proc/<pid>/status` before it offers Continue.

After resuming, the guest reads two integer velocities from `/tmp/zm-meteor.velocity`. Each component accepts −40 through 40 percent of the viewport per second. With no settings file, the defaults are +18 and +12. Invalid settings cause exit status 2. The guest computes all 31 trajectory samples. The browser animates the samples over three seconds and can clip points outside its canvas.

The program emits a newline after each record.

```text
BREAK <pid> 50 35 18 12
FRAME <elapsed milliseconds> <x in tenths of a percent> <y in tenths of a percent>
…
END
```

Only one meteor uses the settings file per guest. The browser creates an isolated guest for the visitor. The test similarly expects a fresh Linux environment.

## Rebuild and test

From the repository root, run the following with Python 3 and a clang build supporting AArch64 assembly. The ELF header, program headers, text and symbol table are defined in the source. No system linker or libc is required.

```sh
python3 experiments/meteor/build.py
```

On Linux arm64 with procfs mounted, this checks the shipped binary. It inspects the actual wait status and verifies every output sample for multiple velocities.

```sh
python3 experiments/meteor/test_linux.py
```

Manual run in a disposable Linux arm64 guest:

```sh
./meteor > /tmp/meteor-output &
pid=$!
# Wait until the kernel reports a stopped process before continuing it.
while ! grep -q '^State:.*T' "/proc/$pid/status"; do sleep 0.05; done
printf '%s\n' '-18 12' > /tmp/zm-meteor.velocity
kill -CONT "$pid"
wait "$pid"
cat /tmp/meteor-output
```
