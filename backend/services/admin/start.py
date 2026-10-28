import sys
from pathlib import Path

# Add backend root to Python path (…/backend). str() keeps sys.path entries
# as plain strings, identical to the previous os.path version.
backend_root = str(Path(__file__).resolve().parents[2])
sys.path.insert(0, backend_root)

# Now import and run uvicorn
import uvicorn

if __name__ == "__main__":
    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=8001,
        reload=True,
        reload_dirs=[backend_root]
    )
