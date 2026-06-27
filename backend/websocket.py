import json
from typing import Dict, List
from fastapi import WebSocket

class ConnectionManager:
    def __init__(self):
        # Active connections maps user_id -> list of active WebSocket connections
        # A user might have multiple tabs open, so we support multiple sockets per user
        self.active_connections: Dict[int, List[WebSocket]] = {}

    async def connect(self, user_id: int, websocket: WebSocket):
        await websocket.accept()
        if user_id not in self.active_connections:
            self.active_connections[user_id] = []
        self.active_connections[user_id].append(websocket)
        
        # Broadcast online status
        await self.broadcast_presence(user_id, online=True)

    async def disconnect(self, user_id: int, websocket: WebSocket):
        if user_id in self.active_connections:
            if websocket in self.active_connections[user_id]:
                self.active_connections[user_id].remove(websocket)
            if not self.active_connections[user_id]:
                del self.active_connections[user_id]
                # Broadcast offline status
                await self.broadcast_presence(user_id, online=False)

    async def send_personal_message(self, message: dict, user_id: int):
        """Send message directly to all active connections of a specific user."""
        if user_id in self.active_connections:
            dead_sockets = []
            for websocket in self.active_connections[user_id]:
                try:
                    await websocket.send_text(json.dumps(message))
                except Exception:
                    dead_sockets.append(websocket)
            
            # Clean up dead sockets if any
            for ws in dead_sockets:
                self.active_connections[user_id].remove(ws)
            if not self.active_connections[user_id]:
                del self.active_connections[user_id]

    async def broadcast_to_conversation(self, message: dict, member_ids: List[int]):
        """Send message to all members of a conversation (except maybe sender, handled in client)."""
        for user_id in member_ids:
            await self.send_personal_message(message, user_id)

    async def broadcast_presence(self, user_id: int, online: bool):
        """Notify active connections of contact users that this user's online state changed."""
        presence_event = {
            "type": "presence",
            "user_id": user_id,
            "online": online
        }
        # In a fully-featured app, we only broadcast to their contacts.
        # For simplicity, we broadcast to all currently connected users.
        for active_user_id in list(self.active_connections.keys()):
            if active_user_id != user_id:
                await self.send_personal_message(presence_event, active_user_id)

# Instantiate a global connection manager
manager = ConnectionManager()
