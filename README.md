# Secure Messaging Platform (Signal Clone)

This is a functional, premium clone of the Signal messaging application built as a fullstack coding assignment. It replicates Signal's signature design, user experience, and core real-time messaging workflows.

---

## Technical Stack

- **Frontend**: Next.js (TypeScript) + Vanilla CSS (CSS Modules) + Lucide Icons
- **Backend**: Python with FastAPI
- **Database**: SQLite (SQLAlchemy ORM)
- **Real-time Engine**: WebSockets (native Starlette implementation)
- **Security**: PBKDF2 Password Hashing (Python standard library) + Session JWT Tokens

---

## Architecture Overview

```mermaid
flowchart TD
    subgraph Frontend [Next.js Client]
        UI[React UI Dashboard]
        WS_Client[WebSocket Client]
        Auth_State[Auth Session state]
    end

    subgraph Backend [FastAPI Server]
        API_Router[REST Router]
        WS_Manager[WebSocket Connection Manager]
        Auth_Module[JWT & PBKDF2 Security]
    end

    subgraph Database [SQLite Storage]
        DB[(signal_clone.db)]
    end

    UI -->|1. Auth Requests| API_Router
    UI -->|2. REST Queries| API_Router
    WS_Client <-->|3. Real-time Events| WS_Manager
    API_Router --> Auth_Module
    API_Router --> DB
    WS_Manager --> DB
```

### 1. Real-time Synchronization
The application establishes a WebSocket connection (`/ws`) authenticated using a query token on mount. The WebSocket server (defined in `websocket.py` and mounted in `main.py`) keeps track of all active client sessions grouped by user ID. 
- **Direct Messages**: Sent via WebSockets, saved in the database, and pushed to active sockets of all conversation members.
- **Typing Indicators**: Bounced via WebSockets as small temporary events when users type.
- **Read Receipts**: Transition from *Sent* (single check) to *Delivered* (double check) based on user socket connectivity, and *Read* (blue double check) when the counterpart client sends a read acknowledgment event.

### 2. Mocked Security & Onboarding
- **Mock OTP Verification**: When registering, the system prompts for an SMS verification code. The verification is mocked and accepts the fixed code `123456`.
- **Password Hashing**: Implemented securely with standard PBKDF2 (SHA-256) combined with a unique, cryptographically secure 16-byte salt per user. This has zero third-party dependencies, making it extremely easy to run and explain.
- **Session Persistence**: Secured via JSON Web Tokens (JWT) signed by the backend and stored in the browser's `localStorage`.

### 3. Disappearing Messages
Disappearing messages are functional:
- When writing a message, a user selects a duration (e.g. 5 seconds).
- The backend computes an expiration timestamp (`disappears_at`) and saves it.
- The React client runs a countdown timer. Once the timer reaches 0, the bubble fades out and is deleted from the UI.
- In addition, whenever the message history is fetched from the server, the backend deletes any expired messages from the database.

---

## Database Schema (SQLite)

- **`users`**: Stores registration profiles (phone number, username, display name, hashed password, and avatar).
- **`contacts`**: A self-referential junction table mapping users to their mutual contact lists.
- **`conversations`**: Stores chat details. Single chat records represent 1-on-1 private messaging, while group records contain a name and avatar.
- **`conversation_members`**: Junction mapping group membership and admin control roles (creator defaults to administrator).
- **`messages`**: Persists message contents, attachment URLs, system-generated logs, parent IDs for quoted replies, and disappearing expiration datetimes.
- **`message_statuses`**: Tracks delivery receipts (`sent`, `delivered`, `read`) for each member.
- **`message_reactions`**: Aggregates emoji reactions (`❤️`, `👍`, etc.) mapped to messages and users.

---

## Installation & Setup

Ensure you have **Node.js (v18+)** and **Python (v3.10+)** installed on your system.

### 1. Backend Setup

1. Open a terminal and navigate to the backend directory:
   ```bash
   cd backend
   ```
2. Install the required Python packages:
   ```bash
   python -m pip install -r requirements.txt
   ```
3. Initialize the database schema and populate it with mock seed data:
   ```bash
   python seed.py
   ```
   *(This creates the SQLite database file `signal_clone.db` containing seeded contacts, messages, and groups).*
4. Start the FastAPI development server:
   ```bash
   python -m uvicorn main:app --reload
   ```
   The backend will start running on `http://127.0.0.1:8000`.

### 2. Frontend Setup

1. Open a new terminal and navigate to the frontend directory:
   ```bash
   cd frontend
   ```
2. Start the Next.js development server:
   ```bash
   npm run dev
   ```
   The frontend will start running on `http://localhost:3000`.

---

## Verification & Walkthrough Instructions

Open your browser to `http://localhost:3000`.

### 🔑 Seeded Test Accounts

| Username | Password | Description / Role |
| :--- | :--- | :--- |
| `alice` | `password123` | Test User A (for direct messaging) |
| `bob` | `password123` | Test User B (for direct messaging) |
| `charlie` | `password123` | Test User C (Creator & Admin of the group chat) |
| `dave` | `password123` | Test User D (Seeded contact) |

> [!NOTE]
> If you choose to **Register** a new account, the SMS verification OTP accepts the mock code **`123456`**.

### 🔍 Verification Steps
2. **Observe Real-time WebSockets**:
   - Open two browser windows side-by-side (one in Incognito).
   - Log in as `alice` in one and `bob` in the other.
   - Start typing in one window. The counterpart's header will show a typing indicator and display bouncing dots.
   - Send a text message. Verify the checkmarks transition from *Sent* -> *Delivered* -> *Read* (blue) as you switch focus.
3. **Group Controls**:
   - Log in as `charlie` (password: `password123`).
   - View the seeded group `Signal Devs 🛠️`.
   - As group creator (admin), click on the group header to open Group Settings. Add or remove members to verify admin logs.
4. **Additional Features**:
   - **Reactions**: Hover over a message bubble and click an emoji to react.
   - **Quoted Replies**: Hover over a message and click the reply icon, type your reply, and view the quoted header.
   - **Disappearing Messages**: Select `5s` from the timer dropdown next to the send button, send a message, and watch it countdown and disappear from both windows.
   - **Dark Mode**: Go to settings (the gear icon next to your avatar) and toggle dark appearance.
