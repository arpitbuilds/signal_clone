import datetime
import json
from typing import List, Optional
from fastapi import FastAPI, Depends, HTTPException, status, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session
from sqlalchemy import or_, and_, func

import models
import schemas
from database import get_db, engine
from auth import hash_password, verify_password, create_access_token, get_current_user, SECRET_KEY, ALGORITHM
from websocket import manager
import jwt

# Create database tables if they do not exist
models.Base.metadata.create_all(bind=engine)

app = FastAPI(title="Signal Clone API", description="Secure Messaging Backend")

# Setup CORS for frontend communication
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"], # In production, set this to specific domains
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

from database import SessionLocal

@app.on_event("startup")
def on_startup():
    db = SessionLocal()
    try:
        # Check if database is brand new/empty
        user_count = db.query(models.User).count()
        if user_count == 0:
            print("Auto-seeding SQLite database...")
            from seed import seed_database
            seed_database()
    except Exception as e:
        print(f"Startup seeder warning: {e}")
    finally:
        db.close()

# Helper function to convert DB model to schema response
def serialize_user(user: models.User) -> dict:
    return {
        "id": user.id,
        "phone_number": user.phone_number,
        "username": user.username,
        "display_name": user.display_name,
        "avatar_url": user.avatar_url,
        "last_seen": user.last_seen.isoformat() if user.last_seen else None,
        "created_at": user.created_at.isoformat()
    }

def serialize_message(msg: models.Message) -> dict:
    return {
        "id": msg.id,
        "conversation_id": msg.conversation_id,
        "sender_id": msg.sender_id,
        "content": msg.content,
        "message_type": msg.message_type,
        "attachment_url": msg.attachment_url,
        "parent_message_id": msg.parent_message_id,
        "created_at": msg.created_at.isoformat(),
        "disappears_at": msg.disappears_at.isoformat() if msg.disappears_at else None,
        "sender": serialize_user(msg.sender),
        "statuses": [
            {
                "message_id": s.message_id,
                "user_id": s.user_id,
                "status": s.status,
                "updated_at": s.updated_at.isoformat()
            } for s in msg.statuses
        ],
        "reactions": [
            {
                "id": r.id,
                "message_id": r.message_id,
                "user_id": r.user_id,
                "emoji": r.emoji,
                "created_at": r.created_at.isoformat(),
                "user": serialize_user(r.user)
            } for r in msg.reactions
        ]
    }

def get_conversation_details(conv: models.Conversation, current_user_id: int, db: Session) -> dict:
    # 1. Fetch members details
    members_data = []
    for m in conv.members:
        members_data.append({
            "conversation_id": m.conversation_id,
            "user_id": m.user_id,
            "is_admin": m.is_admin,
            "joined_at": m.joined_at.isoformat(),
            "user": serialize_user(m.user)
        })

    # 2. Derive Conversation Name and Avatar if it's 1-on-1
    conv_name = conv.name
    conv_avatar = conv.avatar_url
    if not conv.is_group:
        # Find the counterpart user
        counterpart = next((m.user for m in conv.members if m.user_id != current_user_id), None)
        if counterpart:
            conv_name = counterpart.display_name
            conv_avatar = counterpart.avatar_url
        else:
            conv_name = "Note to Self"

    # 3. Fetch last message
    last_msg = db.query(models.Message).filter(models.Message.conversation_id == conv.id).order_index = models.Message.id
    last_msg = db.query(models.Message).filter(models.Message.conversation_id == conv.id).order_by(models.Message.created_at.desc()).first()
    
    # 4. Count unread messages
    # Unread = messages in this conversation not sent by current user, which do not have a "read" status for this user
    unread_count = 0
    if last_msg:
        # Simple count of messages sent by others that don't have read status for current_user
        unread_count = db.query(models.Message).filter(
            models.Message.conversation_id == conv.id,
            models.Message.sender_id != current_user_id
        ).filter(
            ~models.Message.id.in_(
                db.query(models.MessageStatus.message_id).filter(
                    models.MessageStatus.user_id == current_user_id,
                    models.MessageStatus.status == "read"
                )
            )
        ).count()

    return {
        "id": conv.id,
        "name": conv_name,
        "is_group": conv.is_group,
        "avatar_url": conv_avatar,
        "created_by": conv.created_by,
        "created_at": conv.created_at.isoformat(),
        "members": members_data,
        "last_message": serialize_message(last_msg) if last_msg else None,
        "unread_count": unread_count
    }


# --- AUTH ENDPOINTS ---

@app.post("/api/auth/register", status_code=status.HTTP_201_CREATED)
def register(user_data: schemas.UserCreate, db: Session = Depends(get_db)):
    # Check if phone number or username already exists
    existing_phone = db.query(models.User).filter(models.User.phone_number == user_data.phone_number).first()
    if existing_phone:
        raise HTTPException(status_code=400, detail="Phone number already registered")
    
    existing_user = db.query(models.User).filter(models.User.username == user_data.username).first()
    if existing_user:
        raise HTTPException(status_code=400, detail="Username already taken")

    # Create new user
    hashed_pwd = hash_password(user_data.password)
    db_user = models.User(
        phone_number=user_data.phone_number,
        username=user_data.username.lower(),
        display_name=user_data.display_name,
        avatar_url=user_data.avatar_url or f"https://api.dicebear.com/7.x/initials/svg?seed={user_data.display_name}",
        hashed_password=hashed_pwd
    )
    db.add(db_user)
    db.commit()
    db.refresh(db_user)

    # Generate token
    token = create_access_token(data={"sub": db_user.username})
    return {"access_token": token, "token_type": "bearer", "user": serialize_user(db_user)}

@app.post("/api/auth/login")
def login(login_data: schemas.UserLogin, db: Session = Depends(get_db)):
    # Search by username or phone number
    user = db.query(models.User).filter(
        or_(
            models.User.username == login_data.username_or_phone.lower(),
            models.User.phone_number == login_data.username_or_phone
        )
    ).first()

    if not user or not verify_password(user.hashed_password, login_data.password):
        raise HTTPException(status_code=400, detail="Incorrect username/phone or password")

    # Generate token
    token = create_access_token(data={"sub": user.username})
    return {"access_token": token, "token_type": "bearer", "user": serialize_user(user)}

@app.get("/api/auth/profile", response_model=schemas.UserResponse)
def get_profile(current_user: models.User = Depends(get_current_user)):
    return current_user

@app.put("/api/auth/profile", response_model=schemas.UserResponse)
def update_profile(profile_data: schemas.UserUpdate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    if profile_data.display_name is not None:
        current_user.display_name = profile_data.display_name
    if profile_data.avatar_url is not None:
        current_user.avatar_url = profile_data.avatar_url
    
    db.commit()
    db.refresh(current_user)
    return current_user


# --- CONTACTS ENDPOINTS ---

@app.get("/api/contacts", response_model=List[schemas.UserResponse])
def get_contacts(current_user: models.User = Depends(get_current_user)):
    return current_user.contacts

@app.post("/api/contacts/add")
def add_contact(contact_data: schemas.ContactAdd, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    # Find contact by username or phone
    target_user = db.query(models.User).filter(
        or_(
            models.User.username == contact_data.contact_username_or_phone.lower(),
            models.User.phone_number == contact_data.contact_username_or_phone
        )
    ).first()

    if not target_user:
        raise HTTPException(status_code=404, detail="User not found")

    if target_user.id == current_user.id:
        raise HTTPException(status_code=400, detail="You cannot add yourself as a contact")

    if target_user in current_user.contacts:
        raise HTTPException(status_code=400, detail="User is already in your contacts list")

    # Add contact relationship
    current_user.contacts.append(target_user)
    # Automatically make contact mutual for easier messaging setup
    target_user.contacts.append(current_user)
    db.commit()
    
    return {"message": f"Successfully added {target_user.display_name} to contacts", "contact": serialize_user(target_user)}

@app.get("/api/contacts/search", response_model=List[schemas.UserResponse])
def search_contacts(query: str, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Search for any user registered in the system (by name or phone)."""
    if len(query) < 2:
        return []
    
    users = db.query(models.User).filter(
        models.User.id != current_user.id
    ).filter(
        or_(
            models.User.username.contains(query.lower()),
            models.User.display_name.contains(query),
            models.User.phone_number.contains(query)
        )
    ).limit(10).all()
    return users


# --- CONVERSATIONS ENDPOINTS ---

@app.get("/api/conversations")
def list_conversations(current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    # Find all conversations that the current user is a member of
    memberships = db.query(models.ConversationMember).filter(
        models.ConversationMember.user_id == current_user.id
    ).all()

    conversations_list = []
    for membership in memberships:
        conv = membership.conversation
        details = get_conversation_details(conv, current_user.id, db)
        conversations_list.append(details)

    # Sort conversations by last message timestamp (or creation timestamp if no messages)
    def get_sort_time(c):
        if c["last_message"]:
            return c["last_message"]["created_at"]
        return c["created_at"]

    conversations_list.sort(key=get_sort_time, reverse=True)
    return conversations_list

@app.post("/api/conversations")
def create_conversation(conv_data: schemas.ConversationCreate, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    # Ensure members_ids include other users, and filter duplicates
    member_ids = list(set(conv_data.members_ids))
    
    if not conv_data.is_group:
        # One-on-One Chat validation
        if len(member_ids) != 1:
            raise HTTPException(status_code=400, detail="One-on-one chat requires exactly 1 partner ID")
        partner_id = member_ids[0]

        if partner_id == current_user.id:
            # Let them create a self-conversation if desired
            pass

        # Check if a 1-on-1 conversation already exists between current_user and partner
        existing_conv = db.query(models.Conversation).filter(models.Conversation.is_group == False).filter(
            models.Conversation.id.in_(
                db.query(models.ConversationMember.conversation_id).filter(models.ConversationMember.user_id == current_user.id)
            )
        ).filter(
            models.Conversation.id.in_(
                db.query(models.ConversationMember.conversation_id).filter(models.ConversationMember.user_id == partner_id)
            )
        ).first()

        if existing_conv:
            return get_conversation_details(existing_conv, current_user.id, db)

        # Create new 1-on-1 conversation
        new_conv = models.Conversation(is_group=False)
        db.add(new_conv)
        db.commit()
        db.refresh(new_conv)

        # Add members
        m_self = models.ConversationMember(conversation_id=new_conv.id, user_id=current_user.id, is_admin=True)
        db.add(m_self)
        if partner_id != current_user.id:
            m_partner = models.ConversationMember(conversation_id=new_conv.id, user_id=partner_id, is_admin=True)
            db.add(m_partner)
        
        db.commit()
        return get_conversation_details(new_conv, current_user.id, db)

    else:
        # Group Chat
        if not conv_data.name or conv_data.name.strip() == "":
            raise HTTPException(status_code=400, detail="Group chats must have a name")

        new_conv = models.Conversation(
            name=conv_data.name.strip(),
            is_group=True,
            avatar_url=f"https://api.dicebear.com/7.x/identicon/svg?seed={conv_data.name.strip()}",
            created_by=current_user.id
        )
        db.add(new_conv)
        db.commit()
        db.refresh(new_conv)

        # Creator is Admin
        admin_member = models.ConversationMember(conversation_id=new_conv.id, user_id=current_user.id, is_admin=True)
        db.add(admin_member)

        # Add other members
        for uid in member_ids:
            if uid != current_user.id:
                # Verify user exists
                user_exists = db.query(models.User).filter(models.User.id == uid).first()
                if user_exists:
                    new_member = models.ConversationMember(conversation_id=new_conv.id, user_id=uid, is_admin=False)
                    db.add(new_member)

        db.commit()
        return get_conversation_details(new_conv, current_user.id, db)

# Add member to group
@app.post("/api/conversations/{conv_id}/members")
def add_group_members(conv_id: int, new_member_ids: List[int], current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    conv = db.query(models.Conversation).filter(models.Conversation.id == conv_id).first()
    if not conv or not conv.is_group:
        raise HTTPException(status_code=404, detail="Group conversation not found")
    
    # Check if current user is an admin of the group
    membership = db.query(models.ConversationMember).filter(
        models.ConversationMember.conversation_id == conv_id,
        models.ConversationMember.user_id == current_user.id
    ).first()

    if not membership or not membership.is_admin:
        raise HTTPException(status_code=403, detail="Only admins can add members to groups")

    added_users = []
    for uid in new_member_ids:
        # Check if already a member
        exists = db.query(models.ConversationMember).filter(
            models.ConversationMember.conversation_id == conv_id,
            models.ConversationMember.user_id == uid
        ).first()

        if not exists:
            user = db.query(models.User).filter(models.User.id == uid).first()
            if user:
                new_m = models.ConversationMember(conversation_id=conv_id, user_id=uid, is_admin=False)
                db.add(new_m)
                added_users.append(serialize_user(user))
                
                # Add a system message log
                sys_msg = models.Message(
                    conversation_id=conv_id,
                    sender_id=current_user.id,
                    content=f"{current_user.display_name} added {user.display_name} to the group",
                    message_type="system"
                )
                db.add(sys_msg)

    db.commit()
    return {"message": "Members updated successfully", "added_members": added_users}

# Remove member from group
@app.delete("/api/conversations/{conv_id}/members/{user_id}")
def remove_group_member(conv_id: int, user_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    conv = db.query(models.Conversation).filter(models.Conversation.id == conv_id).first()
    if not conv or not conv.is_group:
        raise HTTPException(status_code=404, detail="Group conversation not found")

    # Check admin rights
    membership = db.query(models.ConversationMember).filter(
        models.ConversationMember.conversation_id == conv_id,
        models.ConversationMember.user_id == current_user.id
    ).first()

    if not membership or not membership.is_admin:
        # Allow self-removal (leaving the group)
        if current_user.id != user_id:
            raise HTTPException(status_code=403, detail="Only admins can remove members")

    # Find member to remove
    target_member = db.query(models.ConversationMember).filter(
        models.ConversationMember.conversation_id == conv_id,
        models.ConversationMember.user_id == user_id
    ).first()

    if not target_member:
        raise HTTPException(status_code=404, detail="Member not in group")

    target_user = target_member.user
    db.delete(target_member)

    # Create system log message
    msg_content = f"{target_user.display_name} left the group" if current_user.id == user_id else f"{current_user.display_name} removed {target_user.display_name}"
    sys_msg = models.Message(
        conversation_id=conv_id,
        sender_id=current_user.id,
        content=msg_content,
        message_type="system"
    )
    db.add(sys_msg)
    db.commit()

    return {"message": "Member removed successfully"}


# --- MESSAGES ENDPOINTS ---

@app.get("/api/conversations/{conv_id}/messages")
def get_messages(conv_id: int, current_user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    # 1. Verify user is member of conversation
    is_member = db.query(models.ConversationMember).filter(
        models.ConversationMember.conversation_id == conv_id,
        models.ConversationMember.user_id == current_user.id
    ).first()

    if not is_member:
        raise HTTPException(status_code=403, detail="You do not have access to this conversation")

    # 2. Get messages (ordered by creation date)
    messages = db.query(models.Message).filter(
        models.Message.conversation_id == conv_id
    ).order_by(models.Message.created_at.asc()).all()

    # 3. Mark unread messages sent by others as read
    other_unread_messages = db.query(models.Message).filter(
        models.Message.conversation_id == conv_id,
        models.Message.sender_id != current_user.id
    ).filter(
        ~models.Message.id.in_(
            db.query(models.MessageStatus.message_id).filter(
                models.MessageStatus.user_id == current_user.id,
                models.MessageStatus.status == "read"
            )
        )
    ).all()

    receipts_to_send = []
    for msg in other_unread_messages:
        # Create or update status
        status_obj = db.query(models.MessageStatus).filter(
            models.MessageStatus.message_id == msg.id,
            models.MessageStatus.user_id == current_user.id
        ).first()

        if status_obj:
            status_obj.status = "read"
        else:
            status_obj = models.MessageStatus(message_id=msg.id, user_id=current_user.id, status="read")
            db.add(status_obj)
        
        receipts_to_send.append({
            "type": "status",
            "conversation_id": conv_id,
            "message_id": msg.id,
            "user_id": current_user.id,
            "status": "read"
        })
    
    if receipts_to_send:
        db.commit()
        # Broadcast read receipts asynchronously to conversation members
        member_ids = [m.user_id for m in is_member.conversation.members]
        for receipt in receipts_to_send:
            # Send to everyone except the one who read it
            other_members = [mid for mid in member_ids if mid != current_user.id]
            import asyncio
            asyncio.create_task(manager.broadcast_to_conversation(receipt, other_members))

    # 4. Check for expiring disappearing messages, delete those past their limit
    now = datetime.datetime.utcnow()
    expired_messages = [m for m in messages if m.disappears_at and m.disappears_at <= now]
    if expired_messages:
        for exp_msg in expired_messages:
            db.delete(exp_msg)
        db.commit()
        # Filter them out of local memory list
        messages = [m for m in messages if m not in expired_messages]

    return [serialize_message(m) for m in messages]


# --- WEBSOCKET REALTIME SERVICE ---

@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket, token: Optional[str] = None, db: Session = Depends(get_db)):
    """Real-time chat endpoint mapping communication channels via websockets."""
    # Authenticate websocket connection via query token
    if not token:
        await websocket.close(code=1008) # Policy Violation
        return

    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        username: str = payload.get("sub")
        if not username:
            await websocket.close(code=1008)
            return
    except Exception:
        await websocket.close(code=1008)
        return

    user = db.query(models.User).filter(models.User.username == username).first()
    if not user:
        await websocket.close(code=1008)
        return

    # Add websocket to active connection list
    user_id = user.id
    await manager.connect(user_id, websocket)

    try:
        while True:
            # Wait for incoming messages from user
            data = await websocket.receive_text()
            payload = json.loads(data)
            msg_type = payload.get("type")

            if msg_type == "message":
                conv_id = payload.get("conversation_id")
                content = payload.get("content")
                parent_id = payload.get("parent_message_id")
                disappearing_sec = payload.get("disappearing_duration") # in seconds
                message_kind = payload.get("message_type", "text") # text or attachment
                att_url = payload.get("attachment_url")

                # Verify user is member of conversation
                membership = db.query(models.ConversationMember).filter(
                    models.ConversationMember.conversation_id == conv_id,
                    models.ConversationMember.user_id == user_id
                ).first()

                if membership:
                    # Calculate disappearing expiration if set
                    disappears_at = None
                    if disappearing_sec and disappearing_sec > 0:
                        disappears_at = datetime.datetime.utcnow() + datetime.timedelta(seconds=disappearing_sec)

                    # Save message to database
                    new_msg = models.Message(
                        conversation_id=conv_id,
                        sender_id=user_id,
                        content=content,
                        message_type=message_kind,
                        attachment_url=att_url,
                        parent_message_id=parent_id,
                        disappears_at=disappears_at
                    )
                    db.add(new_msg)
                    db.commit()
                    db.refresh(new_msg)

                    # Initialize statuses for all other conversation members as "sent"
                    other_member_ids = [
                        m.user_id for m in membership.conversation.members if m.user_id != user_id
                    ]
                    for om_id in other_member_ids:
                        # Check online presence. If online, set status to 'delivered', else 'sent'
                        init_status = "delivered" if om_id in manager.active_connections else "sent"
                        status_entry = models.MessageStatus(
                            message_id=new_msg.id,
                            user_id=om_id,
                            status=init_status
                        )
                        db.add(status_entry)
                    db.commit()
                    db.refresh(new_msg)

                    # Broadcast serialized message to all members
                    all_member_ids = [m.user_id for m in membership.conversation.members]
                    broadcast_payload = {
                        "type": "message",
                        "conversation_id": conv_id,
                        "message": serialize_message(new_msg)
                    }
                    await manager.broadcast_to_conversation(broadcast_payload, all_member_ids)

            elif msg_type == "typing":
                conv_id = payload.get("conversation_id")
                is_typing = payload.get("is_typing", False)

                # Fetch members to broadcast typing state
                members = db.query(models.ConversationMember).filter(
                    models.ConversationMember.conversation_id == conv_id
                ).all()

                member_ids = [m.user_id for m in members if m.user_id != user_id]
                typing_payload = {
                    "type": "typing",
                    "conversation_id": conv_id,
                    "user_id": user_id,
                    "is_typing": is_typing
                }
                await manager.broadcast_to_conversation(typing_payload, member_ids)

            elif msg_type == "read_all":
                conv_id = payload.get("conversation_id")
                
                # Fetch all unread messages in this conversation not sent by this user
                unread_msgs = db.query(models.Message).filter(
                    models.Message.conversation_id == conv_id,
                    models.Message.sender_id != user_id
                ).filter(
                    ~models.Message.id.in_(
                        db.query(models.MessageStatus.message_id).filter(
                            models.MessageStatus.user_id == user_id,
                            models.MessageStatus.status == "read"
                        )
                    )
                ).all()

                if unread_msgs:
                    for msg in unread_msgs:
                        status_obj = db.query(models.MessageStatus).filter(
                            models.MessageStatus.message_id == msg.id,
                            models.MessageStatus.user_id == user_id
                        ).first()

                        if status_obj:
                            status_obj.status = "read"
                        else:
                            status_obj = models.MessageStatus(message_id=msg.id, user_id=user_id, status="read")
                            db.add(status_obj)

                    db.commit()

                    # Notify conversation members that these messages were read
                    members = db.query(models.ConversationMember).filter(
                        models.ConversationMember.conversation_id == conv_id
                    ).all()
                    member_ids = [m.user_id for m in members if m.user_id != user_id]

                    for msg in unread_msgs:
                        receipt = {
                            "type": "status",
                            "conversation_id": conv_id,
                            "message_id": msg.id,
                            "user_id": user_id,
                            "status": "read"
                        }
                        await manager.broadcast_to_conversation(receipt, member_ids)

            elif msg_type == "reaction":
                msg_id = payload.get("message_id")
                emoji = payload.get("emoji")
                
                # Validate message exists
                msg = db.query(models.Message).filter(models.Message.id == msg_id).first()
                if msg:
                    # Check if reaction already exists from this user
                    existing_reaction = db.query(models.MessageReaction).filter(
                        models.MessageReaction.message_id == msg_id,
                        models.MessageReaction.user_id == user_id
                    ).first()

                    if existing_reaction:
                        if existing_reaction.emoji == emoji:
                            # If user clicks same emoji, delete it (toggle behavior)
                            db.delete(existing_reaction)
                            db.commit()
                            
                            # Broadcast reaction removal
                            members = db.query(models.ConversationMember).filter(
                                models.ConversationMember.conversation_id == msg.conversation_id
                            ).all()
                            m_ids = [m.user_id for m in members]
                            
                            await manager.broadcast_to_conversation({
                                "type": "reaction_removed",
                                "conversation_id": msg.conversation_id,
                                "message_id": msg_id,
                                "user_id": user_id
                            }, m_ids)
                            continue
                        else:
                            # Update emoji
                            existing_reaction.emoji = emoji
                            db.commit()
                            db.refresh(existing_reaction)
                            react_db = existing_reaction
                    else:
                        # Create new reaction
                        react_db = models.MessageReaction(
                            message_id=msg_id,
                            user_id=user_id,
                            emoji=emoji
                        )
                        db.add(react_db)
                        db.commit()
                        db.refresh(react_db)

                    # Serialize user details for response
                    serialized_reaction = {
                        "id": react_db.id,
                        "message_id": react_db.message_id,
                        "user_id": react_db.user_id,
                        "emoji": react_db.emoji,
                        "created_at": react_db.created_at.isoformat(),
                        "user": serialize_user(user)
                    }

                    # Broadcast reaction to all conversation members
                    members = db.query(models.ConversationMember).filter(
                        models.ConversationMember.conversation_id == msg.conversation_id
                    ).all()
                    m_ids = [m.user_id for m in members]
                    
                    await manager.broadcast_to_conversation({
                        "type": "reaction",
                        "conversation_id": msg.conversation_id,
                        "message_id": msg_id,
                        "reaction": serialized_reaction
                    }, m_ids)

    except WebSocketDisconnect:
        # User disconnected, handle clean up
        await manager.disconnect(user_id, websocket)
        # Update user's last seen presence timestamp in DB
        db_user = db.query(models.User).filter(models.User.id == user_id).first()
        if db_user:
            db_user.last_seen = datetime.datetime.utcnow()
            db.commit()
    except Exception as e:
        print(f"Error in websocket layer: {e}")
        await manager.disconnect(user_id, websocket)
