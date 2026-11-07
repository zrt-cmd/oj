"""Metadata-only export: the frontend build does not require installing PyTorch."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from paperleet.export import export_catalog

if __name__ == '__main__':
    path = export_catalog()
    print(f'Exported public learning catalog: {path}')
