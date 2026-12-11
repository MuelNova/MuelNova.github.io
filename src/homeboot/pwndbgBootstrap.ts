// Adapter for the official Linux ARM64 Pwndbg 2026.10.28 portable. Only the
// startup collision checks are cached; GNU GDB still registers every command.
export const pwndbgBootstrap=String.raw`import hashlib as _zm_hashlib
import os as _zm_os

_zm_pwndbg_files = {
    'pwndbginit/gdbinit.py': '5b4bd6e663df84e58d165c5e6cd8d71f0e67357db4f7a360591b9b5da240bf18',
    'pwndbg/commands/__init__.py': '956354710955e3f24ac698bc0dd54fb8bf6d2c8fa29880daa6d95c627ae21af7',
    'pwndbg/dbg_mod/gdb/__init__.py': 'defc066b40934502fcf004c3f5ef0e7a433e52d5f6522b63d9192c44fadcb79b',
}
_zm_command_cache_stats = {}

def _zm_pwndbg_matches(init):
    root = _zm_os.path.dirname(_zm_os.path.dirname(init.__file__))
    if not _zm_os.path.isdir(_zm_os.path.join(root, 'pwndbg-2026.10.28.dist-info')):
        return False
    try:
        for filename, expected in _zm_pwndbg_files.items():
            with open(_zm_os.path.join(root, filename), 'rb') as source:
                if _zm_hashlib.sha256(source.read()).hexdigest() != expected:
                    return False
    except OSError:
        return False
    return True

def _zm_registration_scope(cls, stats):
    # The pinned backend registers a single top-level gdb.Command per call.
    # Aliases pass through the same method separately. Subcommand completions
    # live on that command and don't add names to the GDB command registry.
    original_list, original_add = cls.commands, cls.add_command
    original_user_init = cls._load_gdbinit
    known, owner, live = None, None, True

    def restore():
        nonlocal live
        if live:
            cls.commands, cls.add_command = original_list, original_add
            cls._load_gdbinit = original_user_init
            live = False

    def commands(self):
        nonlocal known, owner
        if known is None:
            known = original_list(self)
            owner = self
            stats['full_scans'] += 1
        if self is not owner:
            return original_list(self)
        stats['lookups'] += 1
        # The upstream API returns a fresh mutable set on each call.
        return known.copy()

    def add(self, name, *args, **kwargs):
        # Always go through the real API. A failed registration is never counted.
        # Unknown/multi-word registrations may change a prefix's subcommands.
        # Fall back to the unmodified backend before such an operation.
        if not isinstance(name, str) or not name.isascii() or not name or any(c.isspace() for c in name):
            restore()
        try:
            handle = original_add(self, name, *args, **kwargs)
        except BaseException:
            # In case a native constructor registered something before failing.
            restore()
            raise
        if live:
            if self is owner and known is not None:
                known.add(name)
            stats['registered'] += 1
        return handle

    def user_init(self, *args, **kwargs):
        # Home/local GDB scripts can define or remove arbitrary commands.
        # Run them with the original live enumeration, even on this first load.
        restore()
        return original_user_init(self, *args, **kwargs)

    cls.commands, cls.add_command, cls._load_gdbinit = commands, add, user_init
    return restore

def _zm_cached_pwndbg_main(init):
    # Importing pwndbg ourselves before main() would trip its double-load check.
    # This hook runs after that check, immediately before its own backend import.
    def backend():
        from pwndbg.dbg_mod.gdb import GDB
        return GDB
    return _zm_run_scoped_init(init, backend)

def _zm_run_scoped_init(init, backend):
    pre = init.pre_debugger_init
    restore = None
    def prepared():
        nonlocal restore
        value = pre()
        restore = _zm_registration_scope(backend(), _zm_command_cache_stats)
        return value
    init.pre_debugger_init = prepared
    try:
        return init.main()
    finally:
        init.pre_debugger_init = pre
        if restore is not None:
            restore()

def zm_load_pwndbg(optimize=True):
    def activate():
        from pwndbginit import gdbinit
        enabled = bool(optimize and _zm_os.environ.get('ZM_PWNDBG_COMMAND_CACHE') != '0' and _zm_pwndbg_matches(gdbinit))
        _zm_command_cache_stats.clear()
        _zm_command_cache_stats.update(enabled=enabled, full_scans=0, lookups=0, registered=0)
        if enabled:
            return _zm_cached_pwndbg_main(gdbinit)
        return gdbinit.main()
    return _zm_with_verified_bytecode(activate) if optimize else activate()
`
