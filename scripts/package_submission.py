import os
import shutil
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SUBMISSION = ROOT / "СДАЧА_ФИНАЛЬНЫЙ_ПРОЕКТ_6.2"
SRC_OUT = SUBMISSION / "Исходный_код"
ZIP_PATH = ROOT / "Финальный_проект_6.2.zip"

INCLUDE_DIRS = ["src", "public", "drizzle", "backend"]
INCLUDE_SCRIPTS = [
    "create-admin.ts",
    "demo-cleanup.ts",
    "migrate.ts",
    "seed.ts",
    "timezone-migration.ts",
    "e2e_realtime.py",
]
INCLUDE_ROOT_FILES = [
    "package.json",
    "package-lock.json",
    "next.config.ts",
    "tsconfig.json",
    "postcss.config.mjs",
    "eslint.config.mjs",
    ".env.example",
    "README.md",
    "start.bat",
]

EXCLUDED_NAMES = {
    "node_modules",
    ".venv",
    "venv",
    "__pycache__",
    ".pytest_cache",
    ".next",
    ".swc",
    ".git",
    ".data",
    ".env",
    ".env.local",
}


def _ignore(directory: str, names: list[str]) -> set[str]:
    return {name for name in names if name in EXCLUDED_NAMES or name.endswith(".pyc")}


def main() -> None:
    if SRC_OUT.exists():
        shutil.rmtree(SRC_OUT)
    SRC_OUT.mkdir(parents=True, exist_ok=True)

    for folder in INCLUDE_DIRS:
        src = ROOT / folder
        if src.exists():
            shutil.copytree(src, SRC_OUT / folder, ignore=_ignore)

    scripts_out = SRC_OUT / "scripts"
    scripts_out.mkdir(parents=True, exist_ok=True)
    for name in INCLUDE_SCRIPTS:
        src = ROOT / "scripts" / name
        if src.exists():
            shutil.copy2(src, scripts_out / name)

    for name in INCLUDE_ROOT_FILES:
        src = ROOT / name
        if src.exists():
            shutil.copy2(src, SRC_OUT / name)

    if ZIP_PATH.exists():
        ZIP_PATH.unlink()

    with zipfile.ZipFile(ZIP_PATH, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in sorted(SUBMISSION.rglob("*")):
            if file_path.is_file():
                arcname = Path(SUBMISSION.name) / file_path.relative_to(SUBMISSION)
                zf.write(file_path, arcname.as_posix())

    # Verify ZIP integrity and ensure no secrets/excluded dirs exist
    with zipfile.ZipFile(ZIP_PATH, "r") as zf:
        bad = zf.testzip()
        assert bad is None, f"Corrupted entry in zip: {bad}"
        names = zf.namelist()
        for forbidden in ["node_modules/", ".venv/", ".data/", "/.env", ".env.local"]:
            leaked = [n for n in names if forbidden in n and not n.endswith(".env.example")]
            assert not leaked, f"Forbidden files found in ZIP: {leaked}"

    size_mb = ZIP_PATH.stat().st_size / (1024 * 1024)
    print(f"Created and verified {ZIP_PATH.name}: {len(names)} files, {size_mb:.2f} MB")


if __name__ == "__main__":
    main()
