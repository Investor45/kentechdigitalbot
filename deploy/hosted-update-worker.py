"""Root-side broker for owner-requested updates of isolated hosted bots.

Requests contain an ID and timestamp only. Repository, branch, bot paths and
service names are selected here, never supplied by the requesting account.
"""
import fcntl
import json
import os
import re
import stat
import subprocess
import time
import uuid
from pathlib import Path, PurePosixPath

REPOSITORY = 'https://github.com/Investor45/kentechdigitalbot.git'
BRANCH = 'kentech-custom'
ANCHOR = '1ffd73a3890bd0527d9ede3bcc9881b2f01b0df3'
CACHE = Path('/var/cache/kentech-hosted-updates')
REGISTRY = Path('/var/lib/kentech-paid-whatsapp')
STATE = Path('/var/lib/private')
PROTECTED = {'config.env', 'config.json', 'database.db', 'node_modules', 'sessions', 'auth', 'backups'}
# The hosted installer intentionally excludes this upstream plugin. An update
# must preserve that policy, rather than recreate it or report a local edit.
# This is deliberately not a general exemption for missing/customized files.
HOSTED_OMITTED_FILES = frozenset({'plugins/vars.js'})


def command(args, timeout=60):
    p = subprocess.run(args, capture_output=True, timeout=timeout,
                       env={**os.environ, 'GIT_TERMINAL_PROMPT': '0'})
    if p.returncode:
        raise RuntimeError('GitHub update check failed' if args[0] == 'git' else 'Update validation failed')
    return p.stdout


class BotFiles:
    """Descriptor-relative access: tenant-created symlinks cannot escape state."""
    def __init__(self, root):
        self.root = Path(root)
        self.fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        self.owner = os.fstat(self.fd)

    def close(self):
        os.close(self.fd)

    def parent(self, name, create=False):
        parts = PurePosixPath(name).parts
        if not parts or PurePosixPath(name).is_absolute() or any(p in ('.', '..') for p in parts):
            raise ValueError('Invalid update path')
        fd = os.dup(self.fd)
        try:
            for part in parts[:-1]:
                if create:
                    try:
                        os.mkdir(part, 0o755, dir_fd=fd)
                        os.chown(part, self.owner.st_uid, self.owner.st_gid, dir_fd=fd, follow_symlinks=False)
                    except FileExistsError:
                        pass
                child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
                os.close(fd)
                fd = child
            return fd, parts[-1]
        except BaseException:
            os.close(fd)
            raise

    def read(self, name, limit=8 * 1024 * 1024):
        try:
            parent, leaf = self.parent(name)
        except FileNotFoundError:
            return None
        try:
            try:
                fd = os.open(leaf, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
            except FileNotFoundError:
                return None
            with os.fdopen(fd, 'rb') as f:
                if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
                    raise ValueError('Update path is not a regular file')
                data = f.read(limit + 1)
                if len(data) > limit:
                    raise ValueError('Update file exceeds size limit')
                return data
        finally:
            os.close(parent)

    def write(self, name, data, mode=0o644):
        parent, leaf = self.parent(name, create=True)
        temp = '.update-' + uuid.uuid4().hex
        try:
            fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, mode, dir_fd=parent)
            with os.fdopen(fd, 'wb') as f:
                os.fchown(f.fileno(), self.owner.st_uid, self.owner.st_gid)
                os.fchmod(f.fileno(), mode)
                f.write(data)
                f.flush()
                os.fsync(f.fileno())
            os.rename(temp, leaf, src_dir_fd=parent, dst_dir_fd=parent)
        finally:
            try:
                os.unlink(temp, dir_fd=parent)
            except FileNotFoundError:
                pass
            os.close(parent)

    def delete(self, name):
        parent, leaf = self.parent(name)
        try:
            os.unlink(leaf, dir_fd=parent)
        finally:
            os.close(parent)

    def json(self, name):
        data = self.read(name, 65536)
        return json.loads(data) if data else {}

    def save(self, name, value):
        self.write(name, json.dumps(value).encode(), 0o600)


def git(*args):
    return command(['git', '--git-dir=' + str(CACHE / 'repo.git'), *args])


def fetch():
    if not (CACHE / 'repo.git').exists():
        command(['git', 'init', '--bare', str(CACHE / 'repo.git')])
    git('fetch', '--no-tags', REPOSITORY, BRANCH)
    return git('rev-parse', 'FETCH_HEAD').decode().strip()


def blob(revision, name):
    entry = git('ls-tree', revision, '--', name).decode().strip()
    if not entry:
        return None
    mode, kind, rest = entry.split(' ', 2)
    if mode not in ('100644', '100755') or kind != 'blob':
        raise ValueError('Release contains unsupported file types')
    return git('show', revision + ':' + name)


def normalized(data):
    return data.replace(b'\r\n', b'\n') if data is not None else None


def plan(files, previous, latest):
    git('merge-base', '--is-ancestor', ANCHOR, previous)
    git('merge-base', '--is-ancestor', previous, latest)
    names = git('diff', '--name-only', '-z', previous, latest).decode().split('\0')
    changes = {}
    for name in filter(None, names):
        parts = PurePosixPath(name).parts
        if not parts or any(p.startswith('.') or p in PROTECTED for p in parts):
            raise ValueError('Release touches protected runtime files; contact hosting support')
        old, new, current = blob(previous, name), blob(latest, name), files.read(name)
        omitted = name in HOSTED_OMITTED_FILES or (name.startswith('lib/test/') and name != 'lib/test/test.js')
        if omitted and old is not None and current is None:
            continue
        if name == 'package.json':
            before, after, installed = json.loads(old), json.loads(new), json.loads(current)
            for key in ('dependencies', 'devDependencies', 'optionalDependencies', 'engines'):
                if before.get(key) != after.get(key):
                    raise ValueError('This release needs a dependency upgrade by hosting support')
            installed['version'] = after['version']
            new = (json.dumps(installed, indent=2) + '\n').encode()
        elif normalized(current) not in (normalized(old), normalized(new)):
            raise ValueError('Local customization conflicts with ' + name + '; files were preserved')
        changes[name] = (current, new)
    # Lockfile-only dependency changes also require an operator-reviewed upgrade.
    if any(n in changes for n in ('yarn.lock', 'package-lock.json')):
        raise ValueError('This release needs a dependency upgrade by hosting support')
    return changes


def apply(files, changes, identity):
    backup = CACHE / 'backups' / identity / (str(int(time.time())) + '-' + uuid.uuid4().hex[:8])
    backup.mkdir(parents=True, mode=0o700)
    for name, (old, new) in changes.items():
        if old is not None:
            saved = backup / name
            saved.parent.mkdir(parents=True, exist_ok=True)
            saved.write_bytes(old)
        if new is not None and name.endswith(('.js', '.cjs')):
            staged = backup / 'syntax.js'
            staged.write_bytes(new)
            command(['node', '--check', str(staged)])
    try:
        for name, (old, new) in changes.items():
            if new is None:
                if old is not None:
                    files.delete(name)
            else:
                files.write(name, new, 0o755 if name.endswith('.sh') else 0o644)
    except BaseException:
        for name, (old, new) in changes.items():
            if old is None:
                if files.read(name) is not None:
                    files.delete(name)
            else:
                files.write(name, old, 0o755 if name.endswith('.sh') else 0o644)
        raise


def process(files, identity, latest):
    request = files.json('.github-update-request.json')
    request_id = request.get('id', '')
    if not re.fullmatch(r'[a-f0-9-]{36}', str(request_id)):
        return
    result = files.json('.github-update-result.json')
    if result.get('id') == request_id:
        if result.get('state') == 'updated' and not result.get('restarted'):
            ack = files.json('.github-update-ack.json')
            if ack.get('id') == request_id or time.time() >= result['restart_after']:
                result['restarted'] = True
                files.save('.github-update-result.json', result)
                command(['systemctl', 'restart', 'kentech-customer-wa@' + identity + '.service'])
        return
    if not isinstance(request.get('at'), (int, float)) or not -30 <= time.time() - request['at'] / 1000 <= 300:
        return
    try:
        release = files.json('.hosted-release.json')
        previous = release.get('revision', '')
        if not re.fullmatch(r'[a-f0-9]{40}', previous):
            raise ValueError('Hosting release marker is missing; contact hosting support')
        target = latest()
        version = json.loads(blob(target, 'package.json'))['version']
        if previous == target:
            result = {'id': request_id, 'state': 'current', 'version': version}
        else:
            changes = plan(files, previous, target)
            apply(files, changes, identity)
            files.save('.hosted-release.json', {'revision': target, 'version': version})
            result = {'id': request_id, 'state': 'updated', 'version': version, 'restart_after': time.time() + 60}
    except Exception as error:
        result = {'id': request_id, 'state': 'error', 'error': str(error)[:240]}
    files.save('.github-update-result.json', result)


def main():
    CACHE.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (CACHE / 'worker.lock').open('w') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        revision = []
        def latest():
            if not revision:
                revision.append(fetch())
            return revision[0]
        for manifest in REGISTRY.glob('*/deployment.json'):
            identity = manifest.parent.name
            if not re.fullmatch(r'[a-f0-9]{32}', identity):
                continue
            data = json.loads(manifest.read_text())
            if data.get('state') != 'ACTIVE':
                continue
            root = STATE / ('kentech-customer-wa-' + identity)
            if not root.is_dir() or root.is_symlink():
                continue
            files = BotFiles(root)
            try:
                process(files, identity, latest)
            except Exception as error:
                print('Update request skipped:', type(error).__name__, flush=True)
            finally:
                files.close()


if __name__ == '__main__':
    main()
