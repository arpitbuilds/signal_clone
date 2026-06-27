from pydantic import BaseModel, Field
from typing import List, Optional
from datetime import datetime

# --- USER SCHEMAS ---

class UserBase(BaseModel):
    phone_number: str
    username: str
    display_name: str

class UserCreate(UserBase):
    password: str
    avatar_url: Optional[str] = None

class UserLogin(BaseModel):
    username_or_phone: str
    password: str

class UserResponse(UserBase):
    id: int
    avatar_url: Optional[str] = None
    last_seen: datetime
    created_at: datetime

    class Config:
        from_attributes = True

class UserUpdate(BaseModel):
    display_name: Optional[str] = None
    avatar_url: Optional[str] = None

# --- CONTACT SCHEMAS ---

class ContactAdd(BaseModel):
    contact_username_or_phone: str

# --- REACTION SCHEMAS ---

class MessageReactionResponse(BaseModel):
    id: int
    message_id: int
    user_id: int
    emoji: str
    created_at: datetime
    user: UserResponse

    class Config:
        from_attributes = True

# --- MESSAGE STATUS SCHEMAS ---

class MessageStatusResponse(BaseModel):
    message_id: int
    user_id: int
    status: str # 'sent', 'delivered', 'read'
    updated_at: datetime

    class Config:
        from_attributes = True

# --- MESSAGE SCHEMAS ---

class MessageBase(BaseModel):
    content: Optional[str] = None
    message_type: str = "text" # 'text', 'attachment', 'system'
    attachment_url: Optional[str] = None
    parent_message_id: Optional[int] = None
    disappearing_duration: Optional[int] = None # duration in seconds, null if none

class MessageCreate(MessageBase):
    pass

class MessageResponse(BaseModel):
    id: int
    conversation_id: int
    sender_id: int
    content: Optional[str] = None
    message_type: str
    attachment_url: Optional[str] = None
    parent_message_id: Optional[int] = None
    created_at: datetime
    disappears_at: Optional[datetime] = None
    sender: UserResponse
    statuses: List[MessageStatusResponse] = []
    reactions: List[MessageReactionResponse] = []

    class Config:
        from_attributes = True

# --- CONVERSATION SCHEMAS ---

class ConversationMemberResponse(BaseModel):
    conversation_id: int
    user_id: int
    is_admin: bool
    joined_at: datetime
    user: UserResponse

    class Config:
        from_attributes = True

class ConversationCreate(BaseModel):
    name: Optional[str] = None # For groups
    is_group: bool = False
    members_ids: List[int] # For groups or starting a 1-to-1 chat

class ConversationResponse(BaseModel):
    id: int
    name: Optional[str] = None
    is_group: bool
    avatar_url: Optional[str] = None
    created_by: Optional[int] = None
    created_at: datetime
    members: List[ConversationMemberResponse] = []
    # Helper fields loaded dynamically or via responses
    last_message: Optional[MessageResponse] = None
    unread_count: int = 0

    class Config:
        from_attributes = True
