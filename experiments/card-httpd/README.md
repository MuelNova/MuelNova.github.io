# Local card HTTP service

When a visitor opens a project card over guest HTTP, the site tries the installed BusyBox HTTP applet. If that applet is absent, the site loads `/lab/card-httpd` from the same origin and mounts a temporary copy inside the guest. It does not load this binary during a normal page view.

The fallback executable binds only the Linux guest's `127.0.0.1:8719`. It handles GET for `/index.html` and `/style.css` and opens the corresponding files under `/site/card` on each request. The process uses a fixed path map, a bounded header and file size, and a non-executable stack. It accepts no uploads. The frontend reads the two responses over unkernel's `vm.fetch` and passes the result through the same isolated preview as the editor.

Rebuild from the repository root with Python 3 and an AArch64-capable clang.

```sh
python3 experiments/card-httpd/build.py
node --test tests/remix-guest-card.test.mjs
```

The integration test boots the installed unkernel package when available. For an independent smoke test in a disposable Linux/arm64 guest with loopback enabled, create the two card files, run the executable with redirected standard streams, and request both paths using an HTTP client. Edit the underlying file and repeat the GET to see the new body. An unrelated path returns 404. The service lives until the guest is shut down.
