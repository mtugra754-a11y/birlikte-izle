"""Birlikte İzle — WebRTC sinyalleşme sunucusu.

Sunucu yalnızca oda yönetimi ve sinyalleşme (offer / answer / ICE)
yapar. Görüntü ve ses doğrudan iki tarayıcı arasında (P2P) akar;
sunucudan geçmez.
"""

from __future__ import annotations

import json
import secrets
from pathlib import Path

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

BASE_DIR = Path(__file__).resolve().parent
MAX_MESSAGE_SIZE = 120_000
CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # karışabilecek harfler yok
MAX_ROOM_CODE_LEN = 8

app = FastAPI(title="Birlikte İzle")
app.mount("/static", StaticFiles(directory=BASE_DIR / "static"), name="static")

# code -> {"host": WebSocket | None, "guest": WebSocket | None}
rooms: dict[str, dict] = {}


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(BASE_DIR / "static" / "index.html")


@app.get("/healthz")
async def healthz() -> dict:
    return {"status": "ok"}


def _new_room_code() -> str:
    while True:
        code = "".join(secrets.choice(CODE_CHARS) for _ in range(6))
        if code not in rooms:
            return code


async def _send(ws: WebSocket | None, data: dict) -> None:
    if ws is None:
        return
    try:
        await ws.send_json(data)
    except Exception:
        pass


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket) -> None:
    await ws.accept()
    role: str | None = None  # "host" | "guest"
    code: str | None = None

    try:
        while True:
            raw = await ws.receive_text()
            if len(raw) > MAX_MESSAGE_SIZE:
                continue
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue
            if not isinstance(msg, dict):
                continue

            msg_type = msg.get("type")

            if msg_type == "ping":
                await _send(ws, {"type": "pong"})
                continue

            # --- Oda işlemleri ---------------------------------------------
            if msg_type == "create":
                if role is not None:
                    continue
                code = _new_room_code()
                rooms[code] = {"host": ws, "guest": None}
                role = "host"
                await _send(ws, {"type": "created", "room": code})
                continue

            if msg_type == "join":
                if role is not None:
                    continue
                join_code = (
                    str(msg.get("room", "")).strip().upper()[:MAX_ROOM_CODE_LEN]
                )
                room = rooms.get(join_code)
                if room is None:
                    await _send(
                        ws,
                        {
                            "type": "error",
                            "message": "Oda bulunamadı. Kodu kontrol et.",
                        },
                    )
                    continue
                if room["guest"] is not None:
                    await _send(
                        ws,
                        {
                            "type": "error",
                            "message": "Bu oda dolu. Yeni bir oda oluşturun.",
                        },
                    )
                    continue
                code, role = join_code, "guest"
                room["guest"] = ws
                await _send(ws, {"type": "joined", "room": code})
                await _send(room["host"], {"type": "guest_joined"})
                continue

            if msg_type == "leave":
                break

            # --- Sinyalleşme -----------------------------------------------
            if msg_type in {"offer", "answer", "ice"}:
                room = rooms.get(code) if code else None
                if role is None or room is None:
                    continue
                peer = room["guest"] if role == "host" else room["host"]
                await _send(peer, msg)
                continue

            # Ev sahibinden izleyiciye durum bildirimi
            if msg_type == "share_stopped":
                room = rooms.get(code) if code else None
                if role == "host" and room is not None:
                    await _send(room["guest"], {"type": "share_stopped"})
                continue

    except WebSocketDisconnect:
        pass
    finally:
        room = rooms.get(code) if code else None
        if room is not None:
            if role == "host":
                await _send(room["guest"], {"type": "peer_left"})
                rooms.pop(code, None)
            elif role == "guest":
                room["guest"] = None
                await _send(room["host"], {"type": "peer_left"})


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app.main:app", host="127.0.0.1", port=8000, reload=True)
