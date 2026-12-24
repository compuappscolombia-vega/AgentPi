"""PiAgent Render Manager - downloads rendered MP4 streams to ./assets/render_output.

Reads endpoint URL and API key strictly from environment variables:
- GOOGLEFLOW_API_URL
- GOOGLEFLOW_API_KEY
- PIAGENT_RENDER_DIR (optional, default: ./assets/render_output)
"""

import os
import re
from pathlib import Path
from urllib.parse import urlparse
import requests

RENDER_DIR = Path(os.environ.get("PIAGENT_RENDER_DIR", "./assets/render_output")).resolve()
MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024  # 200 MB safety cap
SAFE_BASENAME = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_-]{0,80}$")


def _validate_api_url(url: str) -> str:
    parsed = urlparse((url or "").strip())
    if parsed.scheme not in ("https", "http") or not parsed.netloc:
        raise ValueError("GOOGLEFLOW_API_URL invalida o no configurada.")
    return parsed.geturl()


def trigger_render(prompt: str, filename: str, timeout_seconds: int = 120) -> Path:
    if not prompt or not prompt.strip():
        raise ValueError("El prompt de renderizado no puede estar vacio.")
    clean_name = (filename or "").strip()
    if not SAFE_BASENAME.match(clean_name):
        raise ValueError("Nombre de salida invalido (usa solo letras, numeros y guiones).")

    api_url = _validate_api_url(os.environ.get("GOOGLEFLOW_API_URL", ""))
    api_key = os.environ.get("GOOGLEFLOW_API_KEY", "").strip()
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    RENDER_DIR.mkdir(parents=True, exist_ok=True)
    target = (RENDER_DIR / f"{clean_name}.mp4").resolve()
    if not str(target).startswith(str(RENDER_DIR) + os.sep):
        raise ValueError("Ruta de destino fuera del directorio de renderizado.")

    tmp_target = target.with_suffix(".mp4.part")
    with requests.post(
        api_url,
        json={"prompt": prompt.strip(), "format": "mp4"},
        headers=headers,
        stream=True,
        timeout=timeout_seconds,
    ) as response:
        response.raise_for_status()
        written = 0
        with open(tmp_target, "wb") as handle:
            for chunk in response.iter_content(chunk_size=65536):
                if not chunk:
                    continue
                written += len(chunk)
                if written > MAX_DOWNLOAD_BYTES:
                    tmp_target.unlink(missing_ok=True)
                    raise ValueError("El stream de video supera el limite maximo permitido.")
                handle.write(chunk)

    tmp_target.replace(target)
    print(f"[AssetBridge] Video listo: {target.name} ({written} bytes)")
    return target


if __name__ == "__main__":
    print("Uso: define GOOGLEFLOW_API_URL y GOOGLEFLOW_API_KEY, luego importa trigger_render(prompt, filename).")
