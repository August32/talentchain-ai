"""Run from repository root with TC_STANDARD=m0."""
import argparse
import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.workers.simulation.provision import resolve
from app.workers.simulation.worker import serve

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--once", action="store_true")
    asyncio.run(serve(resolve, once=parser.parse_args().once))
