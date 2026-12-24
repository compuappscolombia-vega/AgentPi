"""PiAgent Asset Bridge (Python/Flask) - hardened local render server.

Compatible with the PiAgent Asset Bridge specification:
- Serves rendered videos (.mp4, .webm, .mov) from ./assets/render_output
- Enforces strict path traversal protection and filename allowlist
- Binds strictly to 127.0.0.1:5000 by default (no wildcard public exposure)
"""

import os
import re
from pathlib import Path
from flask import Flask, jsonify, send_from_directory, abort

app = Flask(__name__)

RENDER_DIR = Path(os.environ.get("PIAGENT_RENDER_DIR", "./assets/render_output")).resolve()
ALLOWED_FILENAME = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}\.(mp4|webm|mov)$", re.IGNORECASE)


def _safe_filename(raw_name: str) -> str:
    cleaned = os.path.basename((raw_name or "").strip())
    if not cleaned or ".." in cleaned or not ALLOWED_FILENAME.match(cleaned):
        abort(400, description="Nombre de archivo no permitido.")
    target = (RENDER_DIR / cleaned).resolve()
    if not str(target).startswith(str(RENDER_DIR) + os.sep):
        abort(403, description="Acceso fuera del directorio permitido.")
    return cleaned


@app.after_request
def add_security_headers(response):
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@app.route("/health", methods=["GET"])
def health():
    RENDER_DIR.mkdir(parents=True, exist_ok=True)
    count = sum(1 for p in RENDER_DIR.iterdir() if p.is_file() and ALLOWED_FILENAME.match(p.name))
    return jsonify({
        "ok": True,
        "service": "PiAgent Asset Bridge (Python/Flask)",
        "assetCount": count,
    })


@app.route("/assets", methods=["GET"])
def list_assets():
    RENDER_DIR.mkdir(parents=True, exist_ok=True)
    assets = []
    for p in sorted(RENDER_DIR.iterdir(), key=lambda x: x.stat().st_mtime, reverse=True):
        if p.is_file() and ALLOWED_FILENAME.match(p.name):
            assets.append({
                "filename": p.name,
                "sizeBytes": p.stat().st_size,
                "url": f"http://127.0.0.1:{PORT}/video/{p.name}",
            })
    return jsonify({"ok": True, "assets": assets})


@app.route("/video/<filename>", methods=["GET"])
def serve_video(filename: str):
    safe = _safe_filename(filename)
    return send_from_directory(str(RENDER_DIR), safe, conditional=True)


@app.route("/status/<filename>", methods=["GET"])
def check_status(filename: str):
    safe = _safe_filename(filename)
    target = RENDER_DIR / safe
    exists = target.is_file()
    return jsonify({
        "ok": True,
        "ready": exists,
        "filename": safe,
        "sizeBytes": target.stat().st_size if exists else 0,
        "url": f"http://127.0.0.1:{PORT}/video/{safe}",
    })


PORT = int(os.environ.get("PIAGENT_BRIDGE_PORT", "5000"))

if __name__ == "__main__":
    RENDER_DIR.mkdir(parents=True, exist_ok=True)
    app.run(host="127.0.0.1", port=PORT, debug=False)
