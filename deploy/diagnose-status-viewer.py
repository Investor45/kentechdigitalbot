"""Read-only status diagnostics. Never print env files, auth data or chat content."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time

PHONE = '237670217260'


def read_json(path):
    try:
        if path.is_symlink() or path.stat().st_size > 65536: return {}
        return json.loads(path.read_text())
    except (OSError, ValueError): return {}


def inspect(root, label, service=None):
    result = {'instance': label}
    if service:
        result['service'] = subprocess.run(['systemctl', 'is-active', service], capture_output=True, text=True).stdout.strip()
    release = read_json(root / '.hosted-release.json')
    result['revision'] = release.get('revision')
    # Read only known public setting keys; never print an environment file.
    env = root / 'config.env'
    if env.is_file() and not env.is_symlink():
        text = env.read_text()
        match = re.search(r'^\s*AUTO_STATUS_VIEW\s*=\s*([^\r\n]*)', text, re.M)
        value = match[1].strip().strip('\"\'') if match else ''
        result['startup_auto_view'] = value if re.fullmatch(r'[A-Za-z0-9 _-]{0,50}', value) else '[nonstandard mode]'
    for name, fields in {
        'status-viewer-health.json': ['installed', 'connected', 'received', 'viewed', 'failed', 'raw_statuses', 'at'],
        'command-health.json': ['connected', 'message_events', 'message_count', 'transport_messages', 'history_events',
                                'event_buffering', 'received_nodes', 'offline_previews', 'offline_pending',
                                'offline_complete', 'offline_batches', 'status_acks', 'status_payloads',
                                'status_routed', 'status_receiver_unavailable', 'receive_control_failed',
                                'last_received_at', 'pending', 'running', 'paused', 'processed', 'failed', 'at'],
    }.items():
        data = read_json(root / name)
        result[name] = {key: data[key] for key in fields if key in data}
        if data: result[name]['age_seconds'] = round(time.time() - (root/name).stat().st_mtime)
    viewer = root / 'lib/status-viewer.js'
    if viewer.is_file():
        source = viewer.read_bytes()
        result['viewer_sha256'] = hashlib.sha256(source).hexdigest()
        result['has_no_download_receipts'] = b'function view(raw, key)' in source
    result['vars_plugin_present'] = (root/'plugins/vars.js').is_file()
    print(json.dumps(result, sort_keys=True))


def main():
    if os.geteuid() != 0: raise SystemExit('Run with sudo in your SSH terminal.')
    found = False
    for manifest in Path('/var/lib/kentech-paid-whatsapp').glob('*/deployment.json'):
        identity = manifest.parent.name
        if not re.fullmatch(r'[a-f0-9]{32}', identity): continue
        if str(read_json(manifest).get('phone')) != PHONE: continue
        root = Path('/var/lib/private') / ('kentech-customer-wa-' + identity)
        if root.is_dir() and not root.is_symlink():
            found = True
            inspect(root, 'matching-hosted-account', 'kentech-customer-wa@'+identity+'.service')
    print('matching_hosted_account_found=' + str(found))
    # Operator-managed bots have no tenant registry. Report counts only so the
    # owner can identify which runtime is active, without inspecting auth files.
    for name in ['BUS', 'NON1']:
        root = Path('/root/kentech-bots') / name
        if root.is_dir() and not root.is_symlink(): inspect(root, 'operator-bot-'+name)


if __name__ == '__main__': main()
