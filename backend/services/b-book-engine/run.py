"""Run the b-book matching engine directly."""
import sys
from pathlib import Path

_here = Path(__file__).resolve().parent
sys.path.insert(0, str(_here.parent.parent))
sys.path.insert(0, str(_here))

import asyncio
from src.main import main

if __name__ == "__main__":
    asyncio.run(main())
