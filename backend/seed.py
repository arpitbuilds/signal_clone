import datetime
from database import SessionLocal, engine, Base
import models
from auth import hash_password

def seed_database():
    print("Recreating database tables...")
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)

    db = SessionLocal()
    try:
        print("Creating mock users...")
        # Create users
        # Mock password is 'password123'
        hashed = hash_password("password123")
        
        alice = models.User(
            phone_number="+15550101",
            username="alice",
            display_name="Alice Vance",
            avatar_url="https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=150",
            hashed_password=hashed
        )
        bob = models.User(
            phone_number="+15550102",
            username="bob",
            display_name="Bob Miller",
            avatar_url="https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150",
            hashed_password=hashed
        )
        charlie = models.User(
            phone_number="+15550103",
            username="charlie",
            display_name="Charlie Dev",
            avatar_url="https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150",
            hashed_password=hashed
        )
        dave = models.User(
            phone_number="+15550104",
            username="dave",
            display_name="Dave Smith",
            avatar_url="https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?w=150",
            hashed_password=hashed
        )

        db.add_all([alice, bob, charlie, dave])
        db.commit()

        # Refresh to get IDs
        db.refresh(alice)
        db.refresh(bob)
        db.refresh(charlie)
        db.refresh(dave)

        print("Setting up contact relationships...")
        # Add contacts
        alice.contacts.append(bob)
        alice.contacts.append(charlie)
        bob.contacts.append(alice)
        bob.contacts.append(charlie)
        charlie.contacts.append(alice)
        charlie.contacts.append(bob)
        charlie.contacts.append(dave)
        dave.contacts.append(charlie)

        db.commit()

        print("Creating conversations...")
        # 1. One-on-one chat between Alice and Bob
        conv_1on1 = models.Conversation(is_group=False)
        db.add(conv_1on1)
        db.commit()
        db.refresh(conv_1on1)

        member_alice = models.ConversationMember(conversation_id=conv_1on1.id, user_id=alice.id)
        member_bob = models.ConversationMember(conversation_id=conv_1on1.id, user_id=bob.id)
        db.add_all([member_alice, member_bob])

        # 2. Group conversation: "Signal Engineering Team"
        conv_group = models.Conversation(
            name="Signal Devs 🛠️",
            is_group=True,
            avatar_url="https://images.unsplash.com/photo-1517245386807-bb43f82c33c4?w=150",
            created_by=charlie.id
        )
        db.add(conv_group)
        db.commit()
        db.refresh(conv_group)

        g_alice = models.ConversationMember(conversation_id=conv_group.id, user_id=alice.id, is_admin=False)
        g_bob = models.ConversationMember(conversation_id=conv_group.id, user_id=bob.id, is_admin=False)
        g_charlie = models.ConversationMember(conversation_id=conv_group.id, user_id=charlie.id, is_admin=True)
        db.add_all([g_alice, g_bob, g_charlie])

        db.commit()

        print("Populating initial message logs...")
        # Alice and Bob chat history
        m1 = models.Message(
            conversation_id=conv_1on1.id,
            sender_id=alice.id,
            content="Hey Bob! Did you see the new Signal desktop update?",
            created_at=datetime.datetime.utcnow() - datetime.timedelta(hours=2)
        )
        db.add(m1)
        db.commit()
        db.refresh(m1)

        # Add message status
        status_m1_bob = models.MessageStatus(message_id=m1.id, user_id=bob.id, status="read")
        db.add(status_m1_bob)

        m2 = models.Message(
            conversation_id=conv_1on1.id,
            sender_id=bob.id,
            content="Yeah Alice, looks super clean! They added custom backgrounds finally.",
            created_at=datetime.datetime.utcnow() - datetime.timedelta(hours=1, minutes=50)
        )
        db.add(m2)
        db.commit()
        db.refresh(m2)

        status_m2_alice = models.MessageStatus(message_id=m2.id, user_id=alice.id, status="read")
        db.add(status_m2_alice)

        m3 = models.Message(
            conversation_id=conv_1on1.id,
            sender_id=alice.id,
            content="Awesome. Let's chat in the team group to sync with Charlie.",
            created_at=datetime.datetime.utcnow() - datetime.timedelta(hours=1, minutes=45)
        )
        db.add(m3)
        db.commit()
        db.refresh(m3)

        status_m3_bob = models.MessageStatus(message_id=m3.id, user_id=bob.id, status="delivered")
        db.add(status_m3_bob)

        # Group chat history
        gm1 = models.Message(
            conversation_id=conv_group.id,
            sender_id=charlie.id,
            content="Hello team, welcome to our development channel!",
            created_at=datetime.datetime.utcnow() - datetime.timedelta(hours=3)
        )
        db.add(gm1)
        db.commit()
        db.refresh(gm1)

        db.add_all([
            models.MessageStatus(message_id=gm1.id, user_id=alice.id, status="read"),
            models.MessageStatus(message_id=gm1.id, user_id=bob.id, status="read")
        ])

        gm2 = models.Message(
            conversation_id=conv_group.id,
            sender_id=alice.id,
            content="Thanks Charlie! Ready to build the clone.",
            created_at=datetime.datetime.utcnow() - datetime.timedelta(hours=2, minutes=30)
        )
        db.add(gm2)
        db.commit()
        db.refresh(gm2)

        db.add_all([
            models.MessageStatus(message_id=gm2.id, user_id=charlie.id, status="read"),
            models.MessageStatus(message_id=gm2.id, user_id=bob.id, status="read")
        ])

        # Add a reply message
        gm3 = models.Message(
            conversation_id=conv_group.id,
            sender_id=bob.id,
            content="I'll focus on setting up the WebSockets component.",
            parent_message_id=gm2.id,
            created_at=datetime.datetime.utcnow() - datetime.timedelta(hours=2, minutes=25)
        )
        db.add(gm3)
        db.commit()
        db.refresh(gm3)

        db.add_all([
            models.MessageStatus(message_id=gm3.id, user_id=alice.id, status="read"),
            models.MessageStatus(message_id=gm3.id, user_id=charlie.id, status="read")
        ])

        # Add a reaction
        r1 = models.MessageReaction(
            message_id=gm3.id,
            user_id=alice.id,
            emoji="🚀"
        )
        db.add(r1)

        db.commit()
        print("Database seeded successfully!")

    except Exception as e:
        db.rollback()
        print(f"Error seeding database: {e}")
        raise e
    finally:
        db.close()

if __name__ == "__main__":
    seed_database()
