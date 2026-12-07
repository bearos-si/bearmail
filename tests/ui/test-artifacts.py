"""Run browser tests against the archives installed by BearMail."""
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import zipfile

suite = Path(__file__).resolve().parent
repo = suite.parents[1]

with tempfile.TemporaryDirectory(prefix="bearmail-ui-artifacts-") as directory:
    root = Path(directory)
    bearos = root / "bearos"
    portal = root / "webmail"
    with zipfile.ZipFile(repo / "bearos-webui/webui.zip") as archive:
        archive.extractall(bearos)
    with tarfile.open(repo / "bearmail-webui.tar.gz") as archive:
        archive.extractall(portal, filter="data")
    result = subprocess.run(
        ["playwright", "test", *sys.argv[1:]],
        cwd=suite,
        env={
            **os.environ,
            "BEAROS_UI_DIST": str(bearos),
            "BEARMAIL_UI_SERVER_DIR": str(portal),
            "WEBUI_ROOT": str(portal / "dist"),
        },
        check=False,
    )
    sys.exit(result.returncode)
