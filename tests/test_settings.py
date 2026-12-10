import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from backend.app.config.settings import load_settings


class ProductionSettingsTests(unittest.TestCase):
    def test_production_requires_configured_qr_secret(self):
        with tempfile.TemporaryDirectory(prefix="ehsa-settings-") as directory:
            environment = {
                "FLASK_ENV": "production",
                "FLASK_SECRET_KEY": "test-only-flask-secret",
                "QR_SECRET_KEY": "replace-with-a-different-random-secret",
                "EHSA_SQLITE_PATH": str(Path(directory) / "registration.sqlite"),
            }
            with patch.dict(os.environ, environment):
                with self.assertRaisesRegex(RuntimeError, "QR_SECRET_KEY"):
                    load_settings()


if __name__ == "__main__":
    unittest.main()
