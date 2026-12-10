"""Entry point for `python -m backend.app` (used by `npm run student-api`)."""

import os

from backend.app import create_app


if __name__ == "__main__":
    host = os.environ.get("STUDENT_API_HOST", "127.0.0.1")
    port = int(os.environ.get("STUDENT_API_PORT", "5001"))
    print("EHSA Flask student API listening on http://{}:{}".format(host, port))
    print("Use the Node.js frontend server at http://localhost:3000 for browser access.")
    create_app().run(host=host, port=port, debug=False, threaded=True)