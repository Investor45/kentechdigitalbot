# Hosted update blocked by vars.js

The hosted installer in the parent project's `deploy/telegram/paid_whatsapp_release.py` intentionally excludes `plugins/vars.js`. The hosted update planner previously compared that missing file with the upstream old/new blobs and raised `Local customization conflicts with plugins/vars.js; files were preserved`.

The planner now preserves this specific omission when the file existed upstream but is absent locally. Other missing files and genuine customized copies still fail closed before application. This patch does not enable hosted setvar, overwrite customer edits, change session/settings data, or restart bots.

Validation on Windows: six Python planner tests passed; eight Node hosted/repository-update tests passed. The Python tests exercise the actual planner with isolated file/Git fixtures. Linux descriptor access, the production filesystem and real hosted updates were not exercised.

```text
python -m unittest discover -s deploy -p test_hosted_update_worker.py -v
node --test lib/test/hosted-update.test.js lib/test/repository-update.test.js
```

## Operator application required

The systemd service invokes `/opt/kentech-paid-whatsapp/hosted-update-worker.py`, outside the tenant bot checkout. The old broker cannot bootstrap its own replacement by processing an update it already rejects. A hosting operator must inspect the affected tenant's file without exposing credentials: if `plugins/vars.js` exists with genuine local edits, this omission repair is insufficient and those edits require review.

For an intentionally absent file, back up the installed root-owned broker, verify and install the reviewed `deploy/hosted-update-worker.py` from this release into the service's configured path, retaining root ownership and protected permissions. Validate syntax and run the planner tests on Linux first. Coordinate with the broker service so no update is in flight during replacement. Then issue a **new** owner `.update now` request; the broker intentionally retains the old request's error result. Check the matching request result, release revision and only the target bot service. Do not reset repositories, remove session data, or restart unrelated bot services.

Rollback the broker by restoring its backed-up file. Tenant source changes use the broker's existing per-instance backups under `/var/cache/kentech-hosted-updates/backups/`; inspect the corresponding release marker before restoring only that instance.

## Staged operator repair

SSH key access subsequently succeeded on the authorized host `108.181.153.5`, hostname `vps-bbko`, as `administrator`. The expected systemd broker and active timer were verified. The installed root-owned broker is mode 0700 and `sudo -n` requires interactive authentication; its contents have not been inspected and it has not been replaced. Thus an intentional omission remains the source-based diagnosis, rather than proof of that tenant's actual file state.

The narrow repair helper is staged at `/home/administrator/repair-hosted-updater-e706e9d.py`, SHA256 `eca2dd65b043022fae74cb024e31ed2b5f95efaf84b8ab8dc32e89552d699eb0`. Seven planner/repair tests passed on this host using Python 3.14.4, including patch idempotency and refusal of unexpected updater layouts. These tests use isolated fixtures and do not exercise root-only filesystem replacement. The helper validates the installed layout, preserves other source, backs up the original, coordinates only the broker timer, waits for an in-flight broker, and replaces its file atomically while retaining owner/mode. It never restarts customer bots. It does not override genuine custom vars conflicts.

The operator must run in an interactive SSH terminal:

```sh
sudo python3 /home/administrator/repair-hosted-updater-e706e9d.py
```

Enter the sudo password privately. If it reports success, send a new `.update now`. Installing the broker and verifying the actual bot update remain outstanding.

## Excluded test files follow-up

The owner subsequently reported the same conflict for `lib/test/receive-activation.test.js` while installing the contact-status payload routing fix. The hosted installer also excludes test directories, except `lib/test/test.js`, which is a production helper. The broker now preserves absent, previously tracked files under `lib/test/`, with that explicit runtime-helper exception. Present customized test files and missing/changed runtime helpers still fail closed. Newly introduced files retain normal update handling.

The v2 repair upgrades both the original broker and the already-repaired vars-only broker, refusing unexpected layouts. Eight planner/repair tests passed locally and on the authorized Linux VPS with Python 3.14.4. The helper was staged at `/home/administrator/repair-hosted-updater-v2.py`; root installation and the subsequent bot update remain outstanding. Run `sudo python3 /home/administrator/repair-hosted-updater-v2.py` in the interactive SSH terminal, then issue a new owner `.update now` request. This changes only the broker; it does not restart customer bots or overwrite auth, database or settings data.
