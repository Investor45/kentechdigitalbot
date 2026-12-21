"""Operator-run, narrowly scoped repair of the installed hosted update broker."""
import hashlib
import os
from pathlib import Path
import stat
import subprocess
import tempfile
import time

TARGET = Path('/opt/kentech-paid-whatsapp/hosted-update-worker.py')
TIMER = 'kentech-hosted-update.timer'
SERVICE = 'kentech-hosted-update.service'
DECLARATION = "HOSTED_OMITTED_FILES = frozenset({'plugins/vars.js'})"
ANCHOR = '        old, new, current = blob(previous, name), blob(latest, name), files.read(name)\n'
OLD_GUARD = '        if name in HOSTED_OMITTED_FILES and old is not None and current is None:\n            continue\n'
GUARD = "        omitted = name in HOSTED_OMITTED_FILES or (name.startswith('lib/test/') and name != 'lib/test/test.js')\n        if omitted and old is not None and current is None:\n            continue\n"


def patched(source):
    if DECLARATION in source and ANCHOR + GUARD in source:
        return source
    if DECLARATION in source and source.count(ANCHOR + OLD_GUARD) == 1:
        result = source.replace(ANCHOR + OLD_GUARD, ANCHOR + GUARD)
        compile(result, str(TARGET), 'exec')
        return result
    if 'HOSTED_OMITTED_FILES' in source:
        raise ValueError('Unexpected existing omission policy; operator review required')
    if source.count(ANCHOR) != 1 or source.count('\ndef plan(') != 1:
        raise ValueError('Unexpected installed updater; no files changed')
    marker = "PROTECTED = {'config.env', 'config.json', 'database.db', 'node_modules', 'sessions', 'auth', 'backups'}\n"
    if source.count(marker) != 1:
        raise ValueError('Unexpected runtime protection policy; no files changed')
    result = source.replace(marker, marker + DECLARATION + '\n').replace(ANCHOR, ANCHOR + GUARD)
    compile(result, str(TARGET), 'exec')
    return result


def active(unit):
    return subprocess.run(['systemctl', 'is-active', '--quiet', unit], check=False).returncode == 0


def main():
    if os.geteuid() != 0:
        raise SystemExit('Run this repair using sudo in your interactive SSH terminal.')
    info = TARGET.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != 0:
        raise SystemExit('Installed updater must be a root-owned regular file; no changes made.')
    original = TARGET.read_bytes()
    updated = patched(original.decode('utf-8')).encode('utf-8')
    if updated == original:
        print('Updater already contains this repair. Send a new .update now request.')
        return
    was_active = active(TIMER)
    if was_active:
        subprocess.run(['systemctl', 'stop', TIMER], check=True)
    try:
        # Wait for any existing broker invocation. Never stop a customer bot.
        for _ in range(30):
            state = subprocess.check_output(['systemctl', 'show', SERVICE, '--property=ActiveState', '--value'], text=True).strip()
            if state in ('inactive', 'failed'): break
            time.sleep(1)
        else: raise RuntimeError('Updater still busy; no repair applied')
        if TARGET.read_bytes() != original:
            raise RuntimeError('Updater changed during preparation; no repair applied')
        digest = hashlib.sha256(original).hexdigest()
        backup_dir = Path('/var/backups/kentech-hosted-updater')
        backup_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        if backup_dir.is_symlink() or backup_dir.stat().st_uid != 0:
            raise RuntimeError('Unexpected backup directory ownership')
        backup = backup_dir / (str(time.time_ns()) + '-' + digest[:12] + '.py')
        with backup.open('xb') as file:
            os.fchmod(file.fileno(), 0o600)
            file.write(original)
            file.flush()
            os.fsync(file.fileno())
        fd, name = tempfile.mkstemp(prefix='.updater-repair-', dir=TARGET.parent)
        try:
            with os.fdopen(fd, 'wb') as file:
                os.fchmod(file.fileno(), stat.S_IMODE(info.st_mode))
                os.fchown(file.fileno(), info.st_uid, info.st_gid)
                file.write(updated)
                file.flush()
                os.fsync(file.fileno())
            os.replace(name, TARGET)
        finally:
            if os.path.exists(name): os.unlink(name)
        print('Updater repaired; backup:', backup)
        print('Installed SHA256:', hashlib.sha256(TARGET.read_bytes()).hexdigest())
        print('No customer bot was restarted. Send a NEW .update now request.')
    finally:
        if was_active:
            subprocess.run(['systemctl', 'start', TIMER], check=True)


if __name__ == '__main__': main()
