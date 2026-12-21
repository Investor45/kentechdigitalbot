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

Rollback the broker by restoring its backed-up file. Tenant source changes use the broker's existing per-instance backups under `/var/cache/kentech-hosted-updates/backups/`; inspect the corresponding release marker before restoring only that instance. No production repair was performed in this session; a protected connection reference to the authorized hosting environment is still required.
