"""Authenticated WebSocket hub for real-time health monitoring."""

from __future__ import annotations

import asyncio
import json
import uuid
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Literal

import anyio
from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field, ValidationError

from backend import db
from backend.security import (
    get_user_from_token,
    has_cohort_access,
    is_authorized_for_child_identity,
)


router = APIRouter(tags=["realtime"])


class ClientWSMessage(BaseModel):
    action: Literal["ping", "subscribe", "unsubscribe"]
    child_ids: list[str] = Field(default_factory=list, max_length=50)
    event_id: str | None = Field(default=None, max_length=64)


@dataclass
class ConnectedClient:
    connection_id: str
    websocket: WebSocket
    user_id: int
    role: str
    subscribed_children: set[str] | None = None  # None => all authorized children


class RealtimeManager:
    """Manages authenticated WebSocket connections, authorization, and deduplication."""

    def __init__(self) -> None:
        self._clients: dict[str, ConnectedClient] = {}
        self._loop: asyncio.AbstractEventLoop | None = None
        self._sequence = 0
        self._recent_event_keys: deque[str] = deque(maxlen=512)

    def reset(self) -> None:
        """Reset transient WebSocket clients and deduplication keys for a fresh lifecycle."""
        self._clients.clear()
        self._loop = None
        self._sequence = 0
        self._recent_event_keys.clear()

    def _next_envelope(
        self,
        *,
        event_type: str,
        payload: dict[str, Any],
        child_id: str | None = None,
        event_id: str | None = None,
    ) -> dict[str, Any]:
        self._sequence += 1
        return {
            "event_id": event_id or uuid.uuid4().hex,
            "sequence": self._sequence,
            "type": event_type,
            "child_id": child_id,
            "timestamp": datetime.now(timezone.utc).isoformat(timespec="microseconds"),
            "payload": payload,
        }

    def is_duplicate_event(self, dedup_key: str) -> bool:
        if dedup_key in self._recent_event_keys:
            return True
        self._recent_event_keys.append(dedup_key)
        return False

    async def connect(self, websocket: WebSocket, user: dict[str, Any]) -> ConnectedClient:
        self._loop = asyncio.get_running_loop()
        await websocket.accept()
        client = ConnectedClient(
            connection_id=uuid.uuid4().hex,
            websocket=websocket,
            user_id=int(user["id"]),
            role=str(user["role"]),
        )
        self._clients[client.connection_id] = client
        await self._send_to_client(
            client,
            self._next_envelope(
                event_type="connection.ready",
                payload={
                    "connection_id": client.connection_id,
                    "user_id": client.user_id,
                    "role": client.role,
                    "authorized_children": (
                        None
                        if has_cohort_access(client.role)
                        else db.list_user_child_ids(client.user_id)
                    ),
                },
            ),
        )
        return client

    def disconnect(self, connection_id: str) -> None:
        self._clients.pop(connection_id, None)

    def _is_authorized_for_child(self, client: ConnectedClient, child_id: str | None) -> bool:
        if child_id is None:
            return True
        return is_authorized_for_child_identity(client.user_id, client.role, child_id)

    def _matches_subscription(self, client: ConnectedClient, child_id: str | None) -> bool:
        if child_id is None or client.subscribed_children is None:
            return True
        return child_id in client.subscribed_children

    async def _send_to_client(self, client: ConnectedClient, envelope: dict[str, Any]) -> bool:
        try:
            await client.websocket.send_text(json.dumps(envelope))
            return True
        except Exception:
            self.disconnect(client.connection_id)
            return False

    async def broadcast(
        self,
        *,
        event_type: str,
        payload: dict[str, Any],
        child_id: str | None = None,
        dedup_key: str | None = None,
    ) -> int:
        if dedup_key and self.is_duplicate_event(dedup_key):
            return 0
        envelope = self._next_envelope(
            event_type=event_type,
            payload=payload,
            child_id=child_id,
        )
        delivered = 0
        for client in list(self._clients.values()):
            if not self._is_authorized_for_child(client, child_id):
                continue
            if not self._matches_subscription(client, child_id):
                continue
            if await self._send_to_client(client, envelope):
                delivered += 1
        return delivered

    def emit_sync(
        self,
        *,
        event_type: str,
        payload: dict[str, Any],
        child_id: str | None = None,
        dedup_key: str | None = None,
    ) -> None:
        """Schedule a broadcast safely from sync FastAPI route handlers."""
        if not self._clients:
            return
        if dedup_key and self.is_duplicate_event(dedup_key):
            return
        envelope = self._next_envelope(
            event_type=event_type,
            payload=payload,
            child_id=child_id,
        )

        async def _dispatch() -> None:
            for client in list(self._clients.values()):
                if not self._is_authorized_for_child(client, child_id):
                    continue
                if not self._matches_subscription(client, child_id):
                    continue
                await self._send_to_client(client, envelope)

        try:
            anyio.from_thread.run(_dispatch)
        except RuntimeError:
            loop = self._loop
            if loop is not None and loop.is_running():
                asyncio.run_coroutine_threadsafe(_dispatch(), loop)

    def active_connection_count(self) -> int:
        return len(self._clients)


manager = RealtimeManager()


def _extract_ws_token(websocket: WebSocket) -> str | None:
    query_token = websocket.query_params.get("token")
    if query_token:
        return query_token.strip()
    auth_header = websocket.headers.get("authorization", "")
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip()
    return None


@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    token = _extract_ws_token(websocket)
    if not token:
        await websocket.close(code=4401, reason="Authentication token required.")
        return
    try:
        user = get_user_from_token(token)
    except HTTPException as error:
        await websocket.close(code=4401, reason=str(error.detail))
        return

    client = await manager.connect(websocket, user)
    seen_client_events: deque[str] = deque(maxlen=128)
    try:
        while True:
            raw = await websocket.receive_text()
            try:
                message = ClientWSMessage.model_validate_json(raw)
            except ValidationError as error:
                await manager._send_to_client(
                    client,
                    manager._next_envelope(
                        event_type="error",
                        payload={"detail": f"Invalid WebSocket message: {error.errors()[0]['msg']}"},
                    ),
                )
                continue

            if message.event_id:
                if message.event_id in seen_client_events:
                    continue
                seen_client_events.append(message.event_id)

            if message.action == "ping":
                await manager._send_to_client(
                    client,
                    manager._next_envelope(event_type="pong", payload={"ok": True}),
                )
            elif message.action == "subscribe":
                if not message.child_ids:
                    client.subscribed_children = None
                else:
                    allowed: set[str] = set()
                    denied: list[str] = []
                    for cid in message.child_ids:
                        if is_authorized_for_child_identity(client.user_id, client.role, cid):
                            allowed.add(cid)
                        else:
                            denied.append(cid)
                    if denied:
                        await manager._send_to_client(
                            client,
                            manager._next_envelope(
                                event_type="error",
                                payload={
                                    "detail": f"Unauthorized child subscription: {', '.join(denied)}"
                                },
                            ),
                        )
                    client.subscribed_children = allowed
                await manager._send_to_client(
                    client,
                    manager._next_envelope(
                        event_type="subscription.updated",
                        payload={
                            "child_ids": (
                                None
                                if client.subscribed_children is None
                                else sorted(client.subscribed_children)
                            )
                        },
                    ),
                )
            elif message.action == "unsubscribe":
                if client.subscribed_children is not None:
                    client.subscribed_children -= set(message.child_ids)
                await manager._send_to_client(
                    client,
                    manager._next_envelope(
                        event_type="subscription.updated",
                        payload={
                            "child_ids": (
                                None
                                if client.subscribed_children is None
                                else sorted(client.subscribed_children)
                            )
                        },
                    ),
                )
    except WebSocketDisconnect:
        manager.disconnect(client.connection_id)
    except Exception:
        manager.disconnect(client.connection_id)
