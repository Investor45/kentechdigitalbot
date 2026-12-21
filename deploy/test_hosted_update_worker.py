"""Planner-only tests; no services, auth state or production paths are accessed."""
import importlib.util
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('hosted_update_worker', Path(__file__).with_name('hosted-update-worker.py'))
worker = importlib.util.module_from_spec(spec)
# Windows lacks fcntl. These planner tests never call main() or its Linux lock.
with patch.dict(sys.modules, {'fcntl': types.ModuleType('fcntl')} if sys.platform == 'win32' else {}):
    spec.loader.exec_module(worker)


class Files:
    def __init__(self, values): self.values = values
    def read(self, name): return self.values.get(name)


class PlannerTests(unittest.TestCase):
    def plan(self, current, old, new):
        names = list(dict.fromkeys([*old, *new]))
        def git(*args):
            if args[0] == 'merge-base': return b''
            if args[0] == 'diff': return ('\0'.join(names)+'\0').encode()
            self.fail('Unexpected Git command')
        def blob(revision, name): return (old if revision == 'previous' else new).get(name)
        with patch.object(worker, 'git', git), patch.object(worker, 'blob', blob):
            return worker.plan(Files(current), 'previous', 'latest')

    def test_installer_omission_preserved_while_status_fix_is_planned(self):
        old = {'plugins/vars.js': b'old vars', 'lib/status-viewer.js': b'old viewer'}
        new = {'plugins/vars.js': b'new vars', 'lib/status-viewer.js': b'fixed viewer'}
        current = {'lib/status-viewer.js': b'old viewer'}
        result = self.plan(current, old, new)
        self.assertNotIn('plugins/vars.js', result)
        self.assertEqual(result['lib/status-viewer.js'], (b'old viewer', b'fixed viewer'))
        self.assertEqual(current, {'lib/status-viewer.js': b'old viewer'})

    def test_present_custom_vars_still_blocks_everything_before_apply(self):
        with self.assertRaisesRegex(ValueError, 'Local customization conflicts'):
            self.plan({'plugins/vars.js': b'customer customization'}, {'plugins/vars.js': b'old'}, {'plugins/vars.js': b'new'})

    def test_ordinary_missing_tracked_file_is_not_exempt(self):
        with self.assertRaisesRegex(ValueError, 'Local customization conflicts'):
            self.plan({}, {'lib/status-viewer.js': b'old'}, {'lib/status-viewer.js': b'new'})

    def test_present_original_and_already_updated_vars_are_supported(self):
        for value in [b'old', b'new']:
            result = self.plan({'plugins/vars.js': value}, {'plugins/vars.js': b'old'}, {'plugins/vars.js': b'new'})
            self.assertEqual(result['plugins/vars.js'], (value, b'new'))

    def test_new_helpers_are_planned_without_conflicting_with_absence(self):
        result = self.plan({}, {}, {'lib/variable-command.js': b'new helper'})
        self.assertEqual(result['lib/variable-command.js'], (None, b'new helper'))

    def test_runtime_secrets_remain_protected(self):
        with self.assertRaisesRegex(ValueError, 'protected runtime files'):
            self.plan({}, {}, {'config.env': b'isolated fixture'})

    def test_absent_installer_excluded_tests_preserved_but_runtime_helper_protected(self):
        name = 'lib/test/receive-activation.test.js'
        self.assertEqual(self.plan({}, {name: b'old'}, {name: b'new'}), {})
        for path in [name, 'lib/test/test.js']:
            with self.assertRaisesRegex(ValueError, 'Local customization conflicts'):
                self.plan({path: b'custom'}, {path: b'old'}, {path: b'new'})
        with self.assertRaisesRegex(ValueError, 'Local customization conflicts'):
            self.plan({}, {'lib/test/test.js': b'old'}, {'lib/test/test.js': b'new'})


class RepairTests(unittest.TestCase):
    def test_installer_is_narrow_idempotent_and_keeps_other_code(self):
        repair_spec = importlib.util.spec_from_file_location('repair', Path(__file__).with_name('repair-hosted-updater.py'))
        repair = importlib.util.module_from_spec(repair_spec)
        repair_spec.loader.exec_module(repair)
        current = Path(__file__).with_name('hosted-update-worker.py').read_text()
        previous = current.replace("HOSTED_OMITTED_FILES = frozenset({'plugins/vars.js'})\n", '').replace(repair.GUARD, '')
        result = repair.patched(previous)
        self.assertEqual(repair.patched(result), result)
        self.assertIn(repair.DECLARATION, result)
        self.assertIn(repair.ANCHOR + repair.GUARD, result)
        self.assertIn("def apply(files, changes, identity):", result)
        installed_v1 = current.replace(repair.GUARD, repair.OLD_GUARD)
        self.assertEqual(repair.patched(installed_v1), current)
        for invalid in ['unrecognized updater', previous.replace('PROTECTED = ', 'CHANGED = ')]:
            with self.assertRaises(ValueError): repair.patched(invalid)


if __name__ == '__main__': unittest.main()
