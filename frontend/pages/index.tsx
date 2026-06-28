import React, { useState, useEffect, useRef } from "react";
import Head from "next/head";
import { 
  Search, Send, Paperclip, Smile, Settings, LogOut, Plus, 
  Users, MessageSquare, Check, CheckCheck, Clock, Shield,
  Sun, Moon, ArrowLeft, Trash, X, CornerUpLeft, PlusCircle
} from "lucide-react";

import layoutStyles from "@/styles/Layout.module.css";
import chatStyles from "@/styles/Chat.module.css";

// --- TYPES & INTERFACES ---

interface User {
  id: number;
  phone_number: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  last_seen: string | null;
  created_at: string;
}

interface MessageStatus {
  message_id: number;
  user_id: number;
  status: 'sent' | 'delivered' | 'read';
  updated_at: string;
}

interface MessageReaction {
  id: number;
  message_id: number;
  user_id: number;
  emoji: string;
  created_at: string;
  user: User;
}

interface Message {
  id: number;
  conversation_id: number;
  sender_id: number;
  content: string | null;
  message_type: 'text' | 'attachment' | 'system';
  attachment_url: string | null;
  parent_message_id: number | null;
  created_at: string;
  disappears_at: string | null;
  sender: User;
  statuses: MessageStatus[];
  reactions: MessageReaction[];
}

interface ConversationMember {
  conversation_id: number;
  user_id: number;
  is_admin: boolean;
  joined_at: string;
  user: User;
}

interface Conversation {
  id: number;
  name: string | null;
  is_group: boolean;
  avatar_url: string | null;
  created_by: number | null;
  created_at: string;
  members: ConversationMember[];
  last_message: Message | null;
  unread_count: number;
}

export default function SignalClone() {
  // --- STATE VARIABLES ---
  const [token, setToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  
  // Auth Form State
  const [isRegister, setIsRegister] = useState(false);
  const [phone, setPhone] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [mockOtp, setMockOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(false);

  // App Theme State
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  // Conversations & Contacts
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversation, setActiveConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [contacts, setContacts] = useState<User[]>([]);
  const [searchQuery, setSearchQuery] = useState("");

  // Input & Chat State
  const [inputText, setInputText] = useState("");
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const [disappearingDuration, setDisappearingDuration] = useState<number>(0); // 0 = Off
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [mockAttachment, setMockAttachment] = useState<string | null>(null);

  // Real-time states
  const [onlineUsers, setOnlineUsers] = useState<Set<number>>(new Set());
  const [typingUsers, setTypingUsers] = useState<{ [convId: number]: { [userId: number]: boolean } }>({});

  // Modals state
  const [showSettings, setShowSettings] = useState(false);
  const [showAddContact, setShowAddContact] = useState(false);
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [showGroupDetails, setShowGroupDetails] = useState(false);

  // New Contact / Group Fields
  const [contactSearchQuery, setContactSearchQuery] = useState("");
  const [contactSearchResults, setContactSearchResults] = useState<User[]>([]);
  const [groupName, setGroupName] = useState("");
  const [selectedGroupMemberIds, setSelectedGroupMemberIds] = useState<number[]>([]);
  const [addMemberSearchResults, setAddMemberSearchResults] = useState<User[]>([]);
  const [newMemberSearchQuery, setNewMemberSearchQuery] = useState("");

  // Refs
  const wsRef = useRef<WebSocket | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<{ [key: number]: NodeJS.Timeout }>({});

  // --- MOCK ATTACHMENT POOL (For rich UI attachment mockups) ---
  const mockImages = [
    "https://images.unsplash.com/photo-1579202673506-ca3ce28943ef?w=400",
    "https://images.unsplash.com/photo-1472214222541-d510753a4707?w=400",
    "https://images.unsplash.com/photo-1501854140801-50d01698950b?w=400",
    "https://images.unsplash.com/photo-1447752875215-b2761acb3c5d?w=400"
  ];

  // --- INITIALIZATION ---
  useEffect(() => {
    // Load auth token and theme from localStorage on client side mount
    const savedToken = localStorage.getItem("signal_token");
    const savedTheme = localStorage.getItem("signal_theme") as 'light' | 'dark';
    
    if (savedTheme) {
      setTheme(savedTheme);
      document.documentElement.setAttribute("data-theme", savedTheme);
    } else {
      document.documentElement.setAttribute("data-theme", "light");
    }

    if (savedToken) {
      setToken(savedToken);
      fetchProfile(savedToken);
    }
  }, []);

  // Scroll to bottom when messages load or change
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, typingUsers]);

  // Set up WebSocket connection once logged in
  useEffect(() => {
    if (token && currentUser) {
      initWebSocket();
      fetchConversations();
      fetchContacts();
    }
    return () => {
      wsRef.current?.close();
    };
  }, [token, currentUser]);

  // Refresh messages when active conversation changes
  useEffect(() => {
    if (activeConversation) {
      fetchMessages(activeConversation.id);
      // Mark read via WebSocket
      sendWebSocketEvent({
        type: "read_all",
        conversation_id: activeConversation.id
      });
      // Clear local unread counts
      setConversations(prev => 
        prev.map(c => c.id === activeConversation.id ? { ...c, unread_count: 0 } : c)
      );
    }
  }, [activeConversation]);

  // --- THEME SWITCHER ---
  const toggleTheme = () => {
    const nextTheme = theme === "light" ? "dark" : "light";
    setTheme(nextTheme);
    localStorage.setItem("signal_theme", nextTheme);
    document.documentElement.setAttribute("data-theme", nextTheme);
  };

  // --- WEBSOCKET HANDLERS ---
  const initWebSocket = () => {
    if (wsRef.current) wsRef.current.close();

    const host = window.location.hostname;
    // Connect to port 8000 in dev, or use the public env variable in production
    const wsUrl = process.env.NEXT_PUBLIC_WS_URL
      ? `${process.env.NEXT_PUBLIC_WS_URL}?token=${token}`
      : `ws://${host}:8000/ws?token=${token}`;
    
    const socket = new WebSocket(wsUrl);
    wsRef.current = socket;

    socket.onopen = () => {
      console.log("WebSocket connected.");
    };

    socket.onmessage = (event) => {
      const payload = JSON.parse(event.data);
      const { type } = payload;

      if (type === "message") {
        const { conversation_id, message } = payload;
        
        // If current active chat, append message
        if (activeConversation && activeConversation.id === conversation_id) {
          setMessages(prev => {
            // Avoid duplicate appends
            if (prev.some(m => m.id === message.id)) return prev;
            return [...prev, message];
          });
          
          // Send read receipt if received from someone else
          if (message.sender_id !== currentUser?.id) {
            sendWebSocketEvent({
              type: "read_all",
              conversation_id: conversation_id
            });
          }
        }

        // Update last message in conversation list
        setConversations(prev => {
          return prev.map(c => {
            if (c.id === conversation_id) {
              const isUnread = activeConversation?.id !== conversation_id && message.sender_id !== currentUser?.id;
              return {
                ...c,
                last_message: message,
                unread_count: isUnread ? c.unread_count + 1 : c.unread_count
              };
            }
            return c;
          });
        });
      }

      else if (type === "typing") {
        const { conversation_id, user_id, is_typing } = payload;
        
        setTypingUsers(prev => {
          const convTyping = prev[conversation_id] || {};
          return {
            ...prev,
            [conversation_id]: {
              ...convTyping,
              [user_id]: is_typing
            }
          };
        });

        // Set a timeout to clear typing state if client doesn't send "stop typing" event
        if (is_typing) {
          const key = `${conversation_id}-${user_id}`;
          if (typingTimeoutRef.current[key as any]) {
            clearTimeout(typingTimeoutRef.current[key as any]);
          }
          
          typingTimeoutRef.current[key as any] = setTimeout(() => {
            setTypingUsers(prev => {
              const convTyping = prev[conversation_id] || {};
              return {
                ...prev,
                [conversation_id]: {
                  ...convTyping,
                  [user_id]: false
                }
              };
            });
          }, 4000);
        }
      }

      else if (type === "status") {
        const { conversation_id, message_id, user_id, status } = payload;
        
        if (activeConversation && activeConversation.id === conversation_id) {
          setMessages(prev => 
            prev.map(m => {
              if (m.id === message_id) {
                // Update status
                const existingStatuses = m.statuses.filter(s => s.user_id !== user_id);
                return {
                  ...m,
                  statuses: [...existingStatuses, { message_id, user_id, status, updated_at: new Date().toISOString() }]
                };
              }
              return m;
            })
          );
        }
      }

      else if (type === "reaction") {
        const { conversation_id, message_id, reaction } = payload;
        if (activeConversation && activeConversation.id === conversation_id) {
          setMessages(prev => 
            prev.map(m => {
              if (m.id === message_id) {
                // Filter out previous reaction from same user if exists
                const filteredReactions = m.reactions.filter(r => r.user_id !== reaction.user_id);
                return {
                  ...m,
                  reactions: [...filteredReactions, reaction]
                };
              }
              return m;
            })
          );
        }
      }

      else if (type === "reaction_removed") {
        const { conversation_id, message_id, user_id } = payload;
        if (activeConversation && activeConversation.id === conversation_id) {
          setMessages(prev => 
            prev.map(m => {
              if (m.id === message_id) {
                return {
                  ...m,
                  reactions: m.reactions.filter(r => r.user_id !== user_id)
                };
              }
              return m;
            })
          );
        }
      }

      else if (type === "presence") {
        const { user_id, online } = payload;
        setOnlineUsers(prev => {
          const updated = new Set(prev);
          if (online) {
            updated.add(user_id);
          } else {
            updated.delete(user_id);
          }
          return updated;
        });
      }
    };

    socket.onclose = () => {
      console.log("WebSocket disconnected. Reconnecting in 3s...");
      setTimeout(() => {
        if (localStorage.getItem("signal_token")) initWebSocket();
      }, 3000);
    };
  };

  const sendWebSocketEvent = (event: any) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(event));
    }
  };

  // --- API CALLS ---

  const fetchProfile = async (authToken: string) => {
    try {
      const res = await fetch("/api/auth/profile", {
        headers: { "Authorization": `Bearer ${authToken}` }
      });
      if (res.ok) {
        const data = await res.json();
        setCurrentUser(data);
      } else {
        logout();
      }
    } catch {
      logout();
    }
  };

  const fetchConversations = async () => {
    try {
      const res = await fetch("/api/conversations", {
        headers: { "Authorization": `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setConversations(data);
        
        // Compile online users
        const activeIds: number[] = [];
        data.forEach((c: Conversation) => {
          c.members.forEach(m => {
            if (m.user.last_seen && (Date.now() - new Date(m.user.last_seen).getTime()) < 30000) {
              activeIds.push(m.user_id);
            }
          });
        });
        setOnlineUsers(new Set(activeIds));
      }
    } catch (e) {
      console.error("Error loading conversations", e);
    }
  };

  const fetchContacts = async () => {
    try {
      const res = await fetch("/api/contacts", {
        headers: { "Authorization": `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setContacts(data);
      }
    } catch (e) {
      console.error("Error loading contacts", e);
    }
  };

  const fetchMessages = async (convId: number) => {
    try {
      const res = await fetch(`/api/conversations/${convId}/messages`, {
        headers: { "Authorization": `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setMessages(data);
      }
    } catch (e) {
      console.error("Error loading messages", e);
    }
  };

  // --- AUTH SERVICE ---
  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");
    setAuthLoading(true);

    if (isRegister) {
      // Setup Mock Verification
      if (!otpSent) {
        if (!phone || !username || !displayName || !password) {
          setAuthError("All fields are required");
          setAuthLoading(false);
          return;
        }
        // Mock sending OTP
        setOtpSent(true);
        setAuthLoading(false);
        return;
      }

      // Check fixed OTP
      if (mockOtp !== "123456") {
        setAuthError("Invalid code. Use the mock code: 123456");
        setAuthLoading(false);
        return;
      }

      try {
        const res = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            phone_number: phone,
            username: username,
            display_name: displayName,
            password: password
          })
        });

        const data = await res.json();
        if (res.ok) {
          localStorage.setItem("signal_token", data.access_token);
          setToken(data.access_token);
          setCurrentUser(data.user);
          resetAuthForm();
        } else {
          setAuthError(data.detail || "Registration failed");
        }
      } catch {
        setAuthError("Server unavailable");
      }
    } else {
      // Login
      try {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username_or_phone: phone,
            password: password
          })
        });

        const data = await res.json();
        if (res.ok) {
          localStorage.setItem("signal_token", data.access_token);
          setToken(data.access_token);
          setCurrentUser(data.user);
          resetAuthForm();
        } else {
          setAuthError(data.detail || "Incorrect credentials");
        }
      } catch {
        setAuthError("Server unavailable");
      }
    }
    setAuthLoading(false);
  };

  const resetAuthForm = () => {
    setPhone("");
    setUsername("");
    setDisplayName("");
    setPassword("");
    setMockOtp("");
    setOtpSent(false);
    setAuthError("");
  };

  const logout = () => {
    localStorage.removeItem("signal_token");
    setToken(null);
    setCurrentUser(null);
    setConversations([]);
    setActiveConversation(null);
    setMessages([]);
    wsRef.current?.close();
  };

  // --- CORE UI CONTROLS ---

  const handleSendMessage = () => {
    if (!inputText.trim() && !mockAttachment) return;

    sendWebSocketEvent({
      type: "message",
      conversation_id: activeConversation?.id,
      content: inputText,
      message_type: mockAttachment ? "attachment" : "text",
      attachment_url: mockAttachment,
      parent_message_id: replyingTo?.id || null,
      disappearing_duration: disappearingDuration
    });

    setInputText("");
    setReplyingTo(null);
    setMockAttachment(null);
    setEmojiPickerOpen(false);

    // Broadcast typing indicator as false
    sendWebSocketEvent({
      type: "typing",
      conversation_id: activeConversation?.id,
      is_typing: false
    });
  };

  const handleTypingInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputText(e.target.value);

    if (activeConversation) {
      sendWebSocketEvent({
        type: "typing",
        conversation_id: activeConversation.id,
        is_typing: e.target.value.length > 0
      });
    }
  };

  // Simulated photo selection
  const triggerMockAttachment = () => {
    const randomImg = mockImages[Math.floor(Math.random() * mockImages.length)];
    setMockAttachment(randomImg);
  };

  // Toggle emoji reactions on messages
  const toggleReaction = (messageId: number, emoji: string) => {
    sendWebSocketEvent({
      type: "reaction",
      message_id: messageId,
      emoji: emoji
    });
  };

  // Contact Searching & Adding
  const handleSearchContacts = async (query: string) => {
    setContactSearchQuery(query);
    if (query.trim().length < 2) {
      setContactSearchResults([]);
      return;
    }

    try {
      const res = await fetch(`/api/contacts/search?query=${query}`, {
        headers: { "Authorization": `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setContactSearchResults(data);
      }
    } catch {
      setContactSearchResults([]);
    }
  };

  const handleAddContact = async (usernameOrPhone: string) => {
    try {
      const res = await fetch("/api/contacts/add", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ contact_username_or_phone: usernameOrPhone })
      });
      const data = await res.json();
      if (res.ok) {
        setShowAddContact(false);
        setContactSearchQuery("");
        setContactSearchResults([]);
        fetchContacts();
        
        // Start a conversation immediately with this added contact
        handleStartConversation(data.contact.id);
      } else {
        alert(data.detail || "Failed to add contact");
      }
    } catch {
      alert("Error contacting server");
    }
  };

  const handleStartConversation = async (partnerId: number) => {
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({
          is_group: false,
          members_ids: [partnerId]
        })
      });
      if (res.ok) {
        const data = await res.json();
        // Refresh conversations list
        await fetchConversations();
        setActiveConversation(data);
        setShowAddContact(false);
      }
    } catch (e) {
      console.error(e);
    }
  };

  // Create Group
  const handleCreateGroup = async () => {
    if (!groupName.trim()) {
      alert("Group name is required");
      return;
    }
    if (selectedGroupMemberIds.length === 0) {
      alert("Please select at least 1 member");
      return;
    }

    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({
          name: groupName,
          is_group: true,
          members_ids: selectedGroupMemberIds
        })
      });

      if (res.ok) {
        const data = await res.json();
        await fetchConversations();
        setActiveConversation(data);
        setGroupName("");
        setSelectedGroupMemberIds([]);
        setShowCreateGroup(false);
      } else {
        const err = await res.json();
        alert(err.detail || "Failed to create group");
      }
    } catch {
      alert("Network error creating group");
    }
  };

  const toggleGroupMemberSelection = (id: number) => {
    setSelectedGroupMemberIds(prev => 
      prev.includes(id) ? prev.filter(mid => mid !== id) : [...prev, id]
    );
  };

  // Group Details - Add / Remove Members
  const handleSearchNewMembers = async (query: string) => {
    setNewMemberSearchQuery(query);
    if (query.trim().length < 2) {
      setAddMemberSearchResults([]);
      return;
    }
    // Search contacts
    const filtered = contacts.filter(c => 
      (c.display_name.toLowerCase().includes(query.toLowerCase()) || 
      c.username.toLowerCase().includes(query.toLowerCase())) &&
      !activeConversation?.members.some(m => m.user_id === c.id)
    );
    setAddMemberSearchResults(filtered);
  };

  const handleAddGroupMember = async (userId: number) => {
    if (!activeConversation) return;
    try {
      const res = await fetch(`/api/conversations/${activeConversation.id}/members`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify([userId])
      });
      if (res.ok) {
        setNewMemberSearchQuery("");
        setAddMemberSearchResults([]);
        // Re-load conversation info
        const updatedRes = await fetch("/api/conversations", {
          headers: { "Authorization": `Bearer ${token}` }
        });
        if (updatedRes.ok) {
          const convs = await updatedRes.json();
          setConversations(convs);
          const current = convs.find((c: Conversation) => c.id === activeConversation.id);
          if (current) setActiveConversation(current);
        }
      } else {
        const err = await res.json();
        alert(err.detail || "Failed to add member");
      }
    } catch {
      alert("Network error");
    }
  };

  const handleRemoveGroupMember = async (userId: number) => {
    if (!activeConversation) return;
    try {
      const res = await fetch(`/api/conversations/${activeConversation.id}/members/${userId}`, {
        method: "DELETE",
        headers: { "Authorization": `Bearer ${token}` }
      });
      if (res.ok) {
        // Re-load conversation info
        const updatedRes = await fetch("/api/conversations", {
          headers: { "Authorization": `Bearer ${token}` }
        });
        if (updatedRes.ok) {
          const convs = await updatedRes.json();
          setConversations(convs);
          const current = convs.find((c: Conversation) => c.id === activeConversation.id);
          
          if (userId === currentUser?.id) {
            // Left the group
            setActiveConversation(null);
            setShowGroupDetails(false);
          } else if (current) {
            setActiveConversation(current);
          }
        }
      } else {
        const err = await res.json();
        alert(err.detail || "Failed to remove member");
      }
    } catch {
      alert("Network error");
    }
  };

  // --- SUB-COMPONENTS & RENDER HELPERS ---

  // Disappearing Countdown hook wrapper
  const DisappearingTimer: React.FC<{ disappearsAt: string, onExpire: () => void }> = ({ disappearsAt, onExpire }) => {
    const [secondsLeft, setSecondsLeft] = useState<number>(0);

    useEffect(() => {
      const calculateSeconds = () => {
        const diff = new Date(disappearsAt).getTime() - Date.now();
        const secs = Math.ceil(diff / 1000);
        return secs > 0 ? secs : 0;
      };

      setSecondsLeft(calculateSeconds());

      const interval = setInterval(() => {
        const remaining = calculateSeconds();
        if (remaining <= 0) {
          clearInterval(interval);
          onExpire();
        } else {
          setSecondsLeft(remaining);
        }
      }, 1000);

      return () => clearInterval(interval);
    }, [disappearsAt]);

    if (secondsLeft <= 0) return null;

    return (
      <span className={chatStyles.disappearTimer}>
        <Clock size={10} />
        {secondsLeft}s
      </span>
    );
  };

  // Auth Card Renderer
  if (!token || !currentUser) {
    return (
      <div className={layoutStyles.authContainer}>
        <Head>
          <title>Signal Messenger - Auth Setup</title>
        </Head>
        <div className={layoutStyles.authCard}>
          {/* Signal Clone Header Logo */}
          <svg className={layoutStyles.authLogo} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="12" cy="12" r="11.5" fill="#2C6BED" stroke="white"/>
            <path d="M12 7V17M7 12H17" stroke="white" strokeWidth="2.5" strokeLinecap="round"/>
          </svg>
          <h2 className={layoutStyles.authTitle}>
            {isRegister ? "Register for Signal" : "Sign In to Signal"}
          </h2>
          <p className={layoutStyles.authSubtitle}>
            {isRegister 
              ? "Register with your username or phone and configure profile" 
              : "Access your chats using your registered credentials"}
          </p>

          <form style={{ width: "100%" }} onSubmit={handleAuthSubmit}>
            {authError && <div className={layoutStyles.errorText}>{authError}</div>}

            <div className={layoutStyles.formGroup}>
              <label className={layoutStyles.formLabel}>Phone or Username</label>
              <input 
                type="text" 
                className={layoutStyles.formInput}
                placeholder={isRegister ? "e.g. +15550100 or username" : "Username or phone"}
                value={phone} 
                onChange={(e) => setPhone(e.target.value)} 
                required
              />
            </div>

            {isRegister && (
              <>
                <div className={layoutStyles.formGroup}>
                  <label className={layoutStyles.formLabel}>Username ID</label>
                  <input 
                    type="text" 
                    className={layoutStyles.formInput}
                    placeholder="e.g. johndoe (lowercase)"
                    value={username} 
                    onChange={(e) => setUsername(e.target.value)} 
                    required
                  />
                </div>
                <div className={layoutStyles.formGroup}>
                  <label className={layoutStyles.formLabel}>Display Name</label>
                  <input 
                    type="text" 
                    className={layoutStyles.formInput}
                    placeholder="e.g. John Doe"
                    value={displayName} 
                    onChange={(e) => setDisplayName(e.target.value)} 
                    required
                  />
                </div>
              </>
            )}

            <div className={layoutStyles.formGroup}>
              <label className={layoutStyles.formLabel}>Password</label>
              <input 
                type="password" 
                className={layoutStyles.formInput} 
                placeholder="••••••••"
                value={password} 
                onChange={(e) => setPassword(e.target.value)} 
                required
              />
            </div>

            {isRegister && otpSent && (
              <div className={layoutStyles.formGroup}>
                <label className={layoutStyles.formLabel}>SMS OTP Code (Fixed code: 123456)</label>
                <input 
                  type="text" 
                  className={layoutStyles.formInput}
                  placeholder="123456"
                  value={mockOtp} 
                  onChange={(e) => setMockOtp(e.target.value)} 
                  required
                />
              </div>
            )}

            <button type="submit" className={layoutStyles.authButton} disabled={authLoading}>
              <Shield size={16} />
              {authLoading ? "Loading..." : isRegister ? (otpSent ? "Verify & Register" : "Send Verification Code") : "Log In"}
            </button>
          </form>

          <div className={layoutStyles.authSwitch} onClick={() => { setIsRegister(!isRegister); setAuthError(""); setOtpSent(false); }}>
            {isRegister ? (
              <>Already have an account? <span>Login</span></>
            ) : (
              <>Don't have an account? <span>Register</span></>
            )}
          </div>

          {!isRegister && (
            <div style={{ marginTop: "20px", width: "100%", padding: "12px", background: "var(--bg-sidebar)", borderRadius: "8px", border: "1px dashed var(--border-color)", fontSize: "12px" }}>
              <p style={{ fontWeight: "600", marginBottom: "8px", color: "var(--text-secondary)", textAlign: "center" }}>🔑 Quick Demo Autofill (Click to select):</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", justifyContent: "center" }}>
                {["alice", "bob", "charlie"].map(user => (
                  <button
                    key={user}
                    type="button"
                    onClick={() => {
                      setPhone(user);
                      setPassword("password123");
                    }}
                    style={{
                      background: "var(--bg-main)",
                      border: "1px solid var(--border-color)",
                      borderRadius: "6px",
                      padding: "4px 10px",
                      cursor: "pointer",
                      fontSize: "12px",
                      color: "var(--signal-blue)",
                      fontWeight: "500",
                      transition: "background-color 0.15s ease"
                    }}
                    onMouseOver={(e) => (e.currentTarget.style.backgroundColor = "var(--bg-sidebar-hover)")}
                    onMouseOut={(e) => (e.currentTarget.style.backgroundColor = "var(--bg-main)")}
                  >
                    {user} (pw: 123)
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Active typing helper
  const getTypingText = () => {
    if (!activeConversation) return "";
    const activeTyping = typingUsers[activeConversation.id] || {};
    const typers = activeConversation.members
      .filter(m => m.user_id !== currentUser.id && activeTyping[m.user_id])
      .map(m => m.user.display_name);

    if (typers.length === 0) return "";
    if (typers.length === 1) return `${typers[0]} is typing...`;
    return "Multiple people are typing...";
  };

  const isConversationCounterpartOnline = () => {
    if (!activeConversation) return false;
    if (activeConversation.is_group) return false;
    const counterpart = activeConversation.members.find(m => m.user_id !== currentUser.id);
    return counterpart ? onlineUsers.has(counterpart.user_id) : false;
  };

  // Filter conversations based on sidebar search query
  const filteredConversations = conversations.filter(c => {
    if (!c.name) {
      // 1-on-1 counterpart search
      const counterpart = c.members.find(m => m.user_id !== currentUser.id);
      return counterpart?.user.display_name.toLowerCase().includes(searchQuery.toLowerCase());
    }
    return c.name.toLowerCase().includes(searchQuery.toLowerCase());
  });

  return (
    <div className={layoutStyles.container}>
      <Head>
        <title>Signal Private Messenger</title>
        <meta name="description" content="Secure, real-time message app" />
      </Head>

      {/* --- SIDEBAR PANEL --- */}
      <aside className={layoutStyles.sidebar}>
        <div className={layoutStyles.sidebarHeader}>
          <div className={layoutStyles.userInfo}>
            <img 
              src={currentUser.avatar_url || "/placeholder-avatar.png"} 
              alt="Avatar" 
              className={layoutStyles.userAvatar} 
              onClick={() => setShowSettings(true)}
              style={{ cursor: "pointer" }}
            />
            <span className={layoutStyles.usernameText}>{currentUser.display_name}</span>
          </div>
          <div className={layoutStyles.headerActions}>
            <button className={layoutStyles.iconButton} onClick={toggleTheme} title="Toggle Theme">
              {theme === "light" ? <Moon size={18} /> : <Sun size={18} />}
            </button>
            <button className={layoutStyles.iconButton} onClick={() => setShowAddContact(true)} title="Add Contact / Start New Chat">
              <PlusCircle size={18} />
            </button>
            <button className={layoutStyles.iconButton} onClick={() => setShowCreateGroup(true)} title="New Group Chat">
              <Users size={18} />
            </button>
            <button className={layoutStyles.iconButton} onClick={() => setShowSettings(true)} title="Settings">
              <Settings size={18} />
            </button>
            <button className={layoutStyles.iconButton} onClick={logout} title="Log Out">
              <LogOut size={18} />
            </button>
          </div>
        </div>

        {/* Search Chats */}
        <div className={layoutStyles.searchContainer}>
          <div className={layoutStyles.searchWrapper}>
            <Search size={16} style={{ color: "var(--text-muted)" }} />
            <input 
              type="text" 
              className={layoutStyles.searchInput} 
              placeholder="Search conversations..." 
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>

        {/* Conversations List */}
        <div className={layoutStyles.chatList}>
          {filteredConversations.length === 0 ? (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "150px", color: "var(--text-muted)" }}>
              <MessageSquare size={32} style={{ marginBottom: "8px", opacity: 0.5 }} />
              <span style={{ fontSize: "13px" }}>No active chats found</span>
            </div>
          ) : (
            filteredConversations.map(conv => {
              const active = activeConversation?.id === conv.id;
              
              // Find counterpart display info
              let name = conv.name;
              let avatar = conv.avatar_url;
              const isOnline = !conv.is_group && conv.members.some(m => m.user_id !== currentUser.id && onlineUsers.has(m.user_id));

              if (!conv.is_group) {
                const counterpart = conv.members.find(m => m.user_id !== currentUser.id);
                if (counterpart) {
                  name = counterpart.user.display_name;
                  avatar = counterpart.user.avatar_url;
                } else {
                  name = "Note to Self";
                  avatar = currentUser.avatar_url;
                }
              }

              // Format date message
              let lastMsgTime = "";
              if (conv.last_message) {
                const dt = new Date(conv.last_message.created_at);
                lastMsgTime = dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
              }

              return (
                <div 
                  key={conv.id} 
                  className={`${layoutStyles.chatListItem} ${active ? layoutStyles.chatListItemActive : ""}`}
                  onClick={() => setActiveConversation(conv)}
                >
                  <div className={layoutStyles.itemAvatarWrapper}>
                    <img 
                      src={avatar || "/placeholder-avatar.png"} 
                      alt="Avatar" 
                      className={layoutStyles.itemAvatar} 
                    />
                    {isOnline && <div className={layoutStyles.onlineBadge} />}
                  </div>

                  <div className={layoutStyles.itemDetails}>
                    <div className={layoutStyles.itemHeader}>
                      <span className={layoutStyles.itemName}>{name}</span>
                      <span className={layoutStyles.itemTime}>{lastMsgTime}</span>
                    </div>
                    <div className={layoutStyles.itemBody}>
                      <span className={layoutStyles.lastMessageText}>
                        {conv.last_message?.message_type === "system" ? (
                          <em>{conv.last_message.content}</em>
                        ) : conv.last_message?.message_type === "attachment" ? (
                          "📷 Photo Attachment"
                        ) : (
                          conv.last_message?.content || "No messages yet"
                        )}
                      </span>
                      {conv.unread_count > 0 && (
                        <span className={layoutStyles.unreadBadge}>{conv.unread_count}</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* --- MAIN CHAT PANE --- */}
      <main className={layoutStyles.chatPane}>
        {activeConversation ? (
          <>
            {/* Chat Pane Header */}
            <div className={chatStyles.paneHeader}>
              <div className={chatStyles.counterpartInfo} onClick={() => activeConversation.is_group && setShowGroupDetails(true)}>
                <img 
                  src={
                    activeConversation.is_group 
                      ? (activeConversation.avatar_url || "") 
                      : (activeConversation.members.find(m => m.user_id !== currentUser.id)?.user.avatar_url || currentUser.avatar_url || "")
                  } 
                  alt="Avatar" 
                  className={chatStyles.counterpartAvatar} 
                />
                <div className={chatStyles.counterpartText}>
                  <span className={chatStyles.counterpartName}>
                    {activeConversation.is_group 
                      ? activeConversation.name 
                      : (activeConversation.members.find(m => m.user_id !== currentUser.id)?.user.display_name || "Note to Self")}
                  </span>
                  <span className={chatStyles.counterpartStatus}>
                    {activeConversation.is_group ? (
                      `${activeConversation.members.length} members`
                    ) : isConversationCounterpartOnline() ? (
                      <span className={chatStyles.counterpartStatusOnline}>Online</span>
                    ) : (
                      "Offline"
                    )}
                  </span>
                </div>
              </div>
              <div className={chatStyles.paneActions}>
                {/* Voice & Video Mock Buttons */}
                <button className={layoutStyles.iconButton} onClick={() => alert("Voice calls: Coming Soon!")} title="Start Audio Call">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
                </button>
                <button className={layoutStyles.iconButton} onClick={() => alert("Video calls: Coming Soon!")} title="Start Video Call">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
                </button>
                {activeConversation.is_group && (
                  <button className={layoutStyles.iconButton} onClick={() => setShowGroupDetails(true)} title="Group Settings">
                    <Users size={20} />
                  </button>
                )}
              </div>
            </div>

            {/* Scrollable messages panel */}
            <div className={chatStyles.messagesScroller}>
              {messages.map(msg => {
                const isSentByMe = msg.sender_id === currentUser.id;
                
                // Read receipt indicators logic
                const recipientStatuses = msg.statuses.filter(s => s.user_id !== currentUser.id);
                const isRead = recipientStatuses.length > 0 && recipientStatuses.every(s => s.status === 'read');
                const isDelivered = recipientStatuses.length > 0 && recipientStatuses.every(s => s.status === 'delivered' || s.status === 'read');
                const isSystemMessage = msg.message_type === "system";

                // Locate parent message for replies
                const parentMsg = msg.parent_message_id ? messages.find(m => m.id === msg.parent_message_id) : null;

                // Handle reactions aggregation
                const reactionMap = msg.reactions.reduce((acc: { [emoji: string]: { users: string[], active: boolean } }, curr) => {
                  const currentEmoji = curr.emoji;
                  if (!acc[currentEmoji]) {
                    acc[currentEmoji] = { users: [], active: false };
                  }
                  acc[currentEmoji].users.push(curr.user.display_name);
                  if (curr.user_id === currentUser.id) {
                    acc[currentEmoji].active = true;
                  }
                  return acc;
                }, {});

                return (
                  <div 
                    key={msg.id} 
                    className={`${chatStyles.messageRow} ${isSystemMessage ? chatStyles.rowSystem : isSentByMe ? chatStyles.rowSent : chatStyles.rowReceived}`}
                  >
                    {isSystemMessage ? (
                      <div className={chatStyles.systemBubble}>{msg.content}</div>
                    ) : (
                      <div className={`${chatStyles.messageBubble} ${isSentByMe ? chatStyles.bubbleSent : chatStyles.bubbleReceived}`}>
                        
                        {/* Hover Reactions Popup Panel */}
                        <div className={chatStyles.hoverReactionMenu}>
                          {["❤️", "👍", "👎", "😂", "😮", "😢"].map(emoji => (
                            <button 
                              key={emoji} 
                              className={chatStyles.hoverReactionButton}
                              onClick={() => toggleReaction(msg.id, emoji)}
                            >
                              {emoji}
                            </button>
                          ))}
                          <button 
                            className={chatStyles.hoverReactionButton} 
                            onClick={() => setReplyingTo(msg)} 
                            title="Reply to message"
                          >
                            <CornerUpLeft size={13} style={{ color: "var(--text-secondary)" }} />
                          </button>
                        </div>

                        {/* Group Sender Label */}
                        {!isSentByMe && activeConversation.is_group && (
                          <span className={chatStyles.messageSenderName}>{msg.sender.display_name}</span>
                        )}

                        {/* Replied block display if any */}
                        {parentMsg && (
                          <div 
                            className={chatStyles.quoteBlock}
                            onClick={() => {
                              // Scroll parent message into view
                              const el = document.getElementById(`msg-${parentMsg.id}`);
                              el?.scrollIntoView({ behavior: "smooth", block: "center" });
                            }}
                          >
                            <div className={chatStyles.quoteSender}>
                              {parentMsg.sender_id === currentUser.id ? "You" : parentMsg.sender.display_name}
                            </div>
                            <div className={chatStyles.quoteText}>
                              {parentMsg.message_type === "attachment" ? "📷 Image Attachment" : parentMsg.content}
                            </div>
                          </div>
                        )}

                        {/* Image attachments display */}
                        {msg.message_type === "attachment" && msg.attachment_url && (
                          <div className={chatStyles.attachmentContainer}>
                            <img src={msg.attachment_url} className={chatStyles.attachmentImage} alt="Attachment" />
                          </div>
                        )}

                        {/* Text Content */}
                        {msg.content && (
                          <div className={chatStyles.messageContent} id={`msg-${msg.id}`}>
                            {msg.content}
                          </div>
                        )}

                        {/* Timestamp & Status checks */}
                        <div className={chatStyles.messageFooter}>
                          {/* Disappearing timer indicator */}
                          {msg.disappears_at && (
                            <DisappearingTimer 
                              disappearsAt={msg.disappears_at} 
                              onExpire={() => {
                                // Locally filter out expired messages immediately
                                setMessages(prev => prev.filter(m => m.id !== msg.id));
                              }} 
                            />
                          )}

                          <span className={chatStyles.messageTime}>
                            {new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>

                          {isSentByMe && (
                            <span className={chatStyles.statusCheck}>
                              {isRead ? (
                                <CheckCheck size={14} style={{ color: "#38bdf8" }} />
                              ) : isDelivered ? (
                                <CheckCheck size={14} style={{ color: "var(--text-muted)" }} />
                              ) : (
                                <Check size={14} style={{ color: "var(--text-muted)" }} />
                              )}
                            </span>
                          )}
                        </div>

                        {/* Reaction badges underneath */}
                        {Object.keys(reactionMap).length > 0 && (
                          <div className={chatStyles.reactionsContainer}>
                            {Object.entries(reactionMap).map(([emoji, details]) => (
                              <div 
                                key={emoji} 
                                className={`${chatStyles.reactionBadge} ${details.active ? chatStyles.reactionBadgeActive : ""}`}
                                onClick={() => toggleReaction(msg.id, emoji)}
                                title={`Reacted by: ${details.users.join(", ")}`}
                              >
                                <span>{emoji}</span>
                                <span className={chatStyles.reactionCount}>{details.users.length}</span>
                              </div>
                            ))}
                          </div>
                        )}

                      </div>
                    )}
                  </div>
                );
              })}

              {/* Counterpart active typing indicator bubble */}
              {getTypingText() !== "" && (
                <div className={chatStyles.messageRow} style={{ justifyContent: "flex-start" }}>
                  <div className={chatStyles.typingIndicatorBubble}>
                    <div className={chatStyles.typingDot} />
                    <div className={chatStyles.typingDot} />
                    <div className={chatStyles.typingDot} />
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Bottom Input Panel */}
            <div className={chatStyles.inputPanel}>
              
              {/* Replying Preview bar */}
              {replyingTo && (
                <div className={chatStyles.replyPreviewBar}>
                  <div className={chatStyles.replyPreviewInfo}>
                    <span className={chatStyles.replyPreviewUser}>
                      Replying to {replyingTo.sender_id === currentUser.id ? "yourself" : replyingTo.sender.display_name}
                    </span>
                    <span className={chatStyles.replyPreviewText}>
                      {replyingTo.message_type === "attachment" ? "📷 Image Attachment" : replyingTo.content}
                    </span>
                  </div>
                  <button className={layoutStyles.iconButton} onClick={() => setReplyingTo(null)}>
                    <X size={16} />
                  </button>
                </div>
              )}

              {/* Attachment Preview panel */}
              {mockAttachment && (
                <div style={{ display: "flex", alignItems: "center", gap: "10px", padding: "8px", background: "var(--bg-sidebar)", borderRadius: "8px", marginBottom: "4px" }}>
                  <img src={mockAttachment} style={{ width: "40px", height: "40px", objectFit: "cover", borderRadius: "4px" }} alt="preview" />
                  <span style={{ fontSize: "12px", color: "var(--text-secondary)", flex: 1 }}>📷 Mocked Photo attachment selected</span>
                  <button className={layoutStyles.iconButton} onClick={() => setMockAttachment(null)}>
                    <X size={16} />
                  </button>
                </div>
              )}

              <div className={chatStyles.inputRow}>
                {/* File Attachment Trigger */}
                <button className={layoutStyles.iconButton} onClick={triggerMockAttachment} title="Select Attachment">
                  <Paperclip size={20} />
                </button>

                {/* Message input */}
                <textarea 
                  className={chatStyles.textInput}
                  placeholder="Signal Message"
                  rows={1}
                  value={inputText}
                  onChange={handleTypingInput}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleSendMessage();
                    }
                  }}
                />

                {/* Disappearing Option Selector */}
                <select 
                  style={{ background: "none", border: "none", color: "var(--text-secondary)", outline: "none", cursor: "pointer", fontSize: "12px" }}
                  value={disappearingDuration}
                  onChange={(e) => setDisappearingDuration(Number(e.target.value))}
                  title="Disappearing messages timer"
                >
                  <option value={0}>⏲️ Off</option>
                  <option value={5}>5s</option>
                  <option value={10}>10s</option>
                  <option value={30}>30s</option>
                  <option value={60}>1m</option>
                </select>

                {/* Emoji popover selector */}
                <div className={chatStyles.emojiTrigger}>
                  <button className={layoutStyles.iconButton} onClick={() => setEmojiPickerOpen(!emojiPickerOpen)} title="Insert Emoji">
                    <Smile size={20} />
                  </button>
                  {emojiPickerOpen && (
                    <div className={chatStyles.emojiPopover}>
                      {["😀", "😂", "❤️", "👍", "👎", "🔥", "🎉", "⚡", "💡", "🛠️", "🚀", "🤫"].map(emoji => (
                        <button 
                          key={emoji} 
                          className={chatStyles.emojiOption} 
                          onClick={() => {
                            setInputText(prev => prev + emoji);
                            setEmojiPickerOpen(false);
                          }}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Send Button */}
                <button 
                  className={layoutStyles.iconButton} 
                  style={{ backgroundColor: "var(--signal-blue)", color: "white", padding: "8px" }} 
                  onClick={handleSendMessage}
                  title="Send Message"
                >
                  <Send size={16} />
                </button>
              </div>
            </div>
          </>
        ) : (
          /* Empty Chat Screen Placeholder */
          <div className={layoutStyles.emptyPane}>
            <svg className={layoutStyles.emptyLogo} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <circle cx="12" cy="12" r="11.5" fill="#2C6BED" stroke="white"/>
              <path d="M12 7V17M7 12H17" stroke="white" strokeWidth="2.5" strokeLinecap="round"/>
            </svg>
            <h1 className={layoutStyles.emptyTitle}>Welcome to Signal</h1>
            <p className={layoutStyles.emptySubtitle}>
              Select a conversation from the list or start a new chat to begin messaging.
            </p>
          </div>
        )}
      </main>

      {/* --- ADD CONTACT MODAL --- */}
      {showAddContact && (
        <div className={layoutStyles.modalOverlay}>
          <div className={layoutStyles.modalCard}>
            <div className={layoutStyles.modalHeader}>
              <span className={layoutStyles.modalTitle}>Add Contact / Start Chat</span>
              <button className={layoutStyles.iconButton} onClick={() => setShowAddContact(false)}>
                <X size={18} />
              </button>
            </div>
            <div className={layoutStyles.modalBody}>
              <div className={layoutStyles.formGroup}>
                <label className={layoutStyles.formLabel}>Search registered users</label>
                <div className={layoutStyles.searchWrapper} style={{ background: "var(--bg-main)" }}>
                  <Search size={16} style={{ color: "var(--text-muted)" }} />
                  <input 
                    type="text" 
                    className={layoutStyles.searchInput} 
                    placeholder="Search by username or phone number..." 
                    value={contactSearchQuery}
                    onChange={(e) => handleSearchContacts(e.target.value)}
                  />
                </div>
              </div>
              <div className={layoutStyles.contactsList}>
                {contactSearchResults.length === 0 ? (
                  <div style={{ padding: "16px", textAlign: "center", color: "var(--text-muted)", fontSize: "13px" }}>
                    Type to search for users...
                  </div>
                ) : (
                  contactSearchResults.map(u => (
                    <div key={u.id} className={layoutStyles.contactSelectRow} onClick={() => handleAddContact(u.username)}>
                      <div className={layoutStyles.contactSelectInfo}>
                        <img src={u.avatar_url || "/placeholder-avatar.png"} className={layoutStyles.contactSelectAvatar} alt="avatar" />
                        <div style={{ display: "flex", flexDirection: "column" }}>
                          <span className={layoutStyles.contactSelectName}>{u.display_name}</span>
                          <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>@{u.username} | {u.phone_number}</span>
                        </div>
                      </div>
                      <Plus size={16} style={{ color: "var(--signal-blue)" }} />
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* --- CREATE GROUP MODAL --- */}
      {showCreateGroup && (
        <div className={layoutStyles.modalOverlay}>
          <div className={layoutStyles.modalCard}>
            <div className={layoutStyles.modalHeader}>
              <span className={layoutStyles.modalTitle}>Create Group Chat</span>
              <button className={layoutStyles.iconButton} onClick={() => setShowCreateGroup(false)}>
                <X size={18} />
              </button>
            </div>
            <div className={layoutStyles.modalBody}>
              <div className={layoutStyles.formGroup}>
                <label className={layoutStyles.formLabel}>Group Name</label>
                <input 
                  type="text" 
                  className={layoutStyles.formInput} 
                  placeholder="e.g. Project Devs 💻"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                />
              </div>
              <div className={layoutStyles.formGroup}>
                <label className={layoutStyles.formLabel}>Select Members</label>
                <div className={layoutStyles.contactsList} style={{ maxHeight: "150px" }}>
                  {contacts.length === 0 ? (
                    <div style={{ padding: "16px", textAlign: "center", color: "var(--text-muted)", fontSize: "13px" }}>
                      No contacts available. Add contacts first.
                    </div>
                  ) : (
                    contacts.map(c => (
                      <div 
                        key={c.id} 
                        className={layoutStyles.contactSelectRow} 
                        onClick={() => toggleGroupMemberSelection(c.id)}
                      >
                        <div className={layoutStyles.contactSelectInfo}>
                          <img src={c.avatar_url || "/placeholder-avatar.png"} className={layoutStyles.contactSelectAvatar} alt="avatar" />
                          <span className={layoutStyles.contactSelectName}>{c.display_name}</span>
                        </div>
                        <input 
                          type="checkbox" 
                          checked={selectedGroupMemberIds.includes(c.id)}
                          onChange={() => {}} // Handled by click row
                        />
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
            <div className={layoutStyles.modalFooter}>
              <button className={layoutStyles.buttonSecondary} onClick={() => setShowCreateGroup(false)}>Cancel</button>
              <button className={layoutStyles.buttonPrimary} onClick={handleCreateGroup}>Create Group</button>
            </div>
          </div>
        </div>
      )}

      {/* --- GROUP SETTINGS / MEMBERS MODAL --- */}
      {showGroupDetails && activeConversation && activeConversation.is_group && (
        <div className={layoutStyles.modalOverlay}>
          <div className={layoutStyles.modalCard}>
            <div className={layoutStyles.modalHeader}>
              <span className={layoutStyles.modalTitle}>{activeConversation.name} - Members Info</span>
              <button className={layoutStyles.iconButton} onClick={() => setShowGroupDetails(false)}>
                <X size={18} />
              </button>
            </div>
            <div className={layoutStyles.modalBody}>
              {/* Group Admin Panel Controls */}
              {activeConversation.members.find(m => m.user_id === currentUser.id)?.is_admin && (
                <div className={layoutStyles.formGroup} style={{ borderBottom: "1px solid var(--border-color)", paddingBottom: "12px" }}>
                  <label className={layoutStyles.formLabel}>Add New Member</label>
                  <div className={layoutStyles.searchWrapper} style={{ background: "var(--bg-sidebar)", marginBottom: "8px" }}>
                    <Search size={16} style={{ color: "var(--text-muted)" }} />
                    <input 
                      type="text" 
                      className={layoutStyles.searchInput} 
                      placeholder="Search contacts..." 
                      value={newMemberSearchQuery}
                      onChange={(e) => handleSearchNewMembers(e.target.value)}
                    />
                  </div>
                  {addMemberSearchResults.length > 0 && (
                    <div className={layoutStyles.contactsList} style={{ maxHeight: "110px" }}>
                      {addMemberSearchResults.map(u => (
                        <div key={u.id} className={layoutStyles.contactSelectRow} onClick={() => handleAddGroupMember(u.id)}>
                          <span className={layoutStyles.contactSelectName}>{u.display_name}</span>
                          <Plus size={14} style={{ color: "var(--signal-blue)" }} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Members List */}
              <div className={layoutStyles.formGroup}>
                <label className={layoutStyles.formLabel}>Active Members ({activeConversation.members.length})</label>
                <div className={layoutStyles.contactsList} style={{ maxHeight: "200px" }}>
                  {activeConversation.members.map(member => {
                    const isAdmin = member.is_admin;
                    const isSelf = member.user_id === currentUser.id;
                    const currentUserIsAdmin = activeConversation.members.find(m => m.user_id === currentUser.id)?.is_admin;

                    return (
                      <div key={member.user_id} className={layoutStyles.contactSelectRow} style={{ cursor: "default" }}>
                        <div className={layoutStyles.contactSelectInfo}>
                          <img src={member.user.avatar_url || "/placeholder-avatar.png"} className={layoutStyles.contactSelectAvatar} alt="avatar" />
                          <span className={layoutStyles.contactSelectName}>
                            {member.user.display_name} {isSelf && "(You)"}
                          </span>
                          {isAdmin && (
                            <span style={{ fontSize: "10px", color: "var(--signal-blue)", background: "rgba(44, 107, 237, 0.1)", padding: "2px 6px", borderRadius: "10px", fontWeight: "600" }}>
                              Admin
                            </span>
                          )}
                        </div>
                        {currentUserIsAdmin && !isSelf && (
                          <button 
                            className={layoutStyles.iconButton} 
                            onClick={() => handleRemoveGroupMember(member.user_id)} 
                            title="Remove Member"
                          >
                            <Trash size={14} style={{ color: "var(--danger-red)" }} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className={layoutStyles.modalFooter} style={{ justifyContent: "space-between" }}>
              <button 
                className={layoutStyles.buttonSecondary} 
                style={{ borderColor: "var(--danger-red)", color: "var(--danger-red)" }} 
                onClick={() => handleRemoveGroupMember(currentUser.id)}
              >
                Leave Group
              </button>
              <button className={layoutStyles.buttonPrimary} onClick={() => setShowGroupDetails(false)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {/* --- PROFILE SETTINGS MODAL --- */}
      {showSettings && (
        <div className={layoutStyles.modalOverlay}>
          <div className={layoutStyles.modalCard}>
            <div className={layoutStyles.modalHeader}>
              <span className={layoutStyles.modalTitle}>Signal Settings</span>
              <button className={layoutStyles.iconButton} onClick={() => setShowSettings(false)}>
                <X size={18} />
              </button>
            </div>
            <div className={layoutStyles.modalBody}>
              <div className={chatStyles.settingsGroup}>
                <div className={chatStyles.settingsRow}>
                  <span className={chatStyles.settingsLabel}>Dark Appearance</span>
                  <label className={chatStyles.toggleSwitch}>
                    <input 
                      type="checkbox" 
                      checked={theme === 'dark'} 
                      onChange={toggleTheme}
                    />
                    <span className={chatStyles.slider}></span>
                  </label>
                </div>
                
                <div className={chatStyles.settingsRow}>
                  <span className={chatStyles.settingsLabel}>Mocked End-to-End Encryption</span>
                  <span style={{ fontSize: "13px", color: "var(--success-green)", fontWeight: "600" }}>Active 🔒</span>
                </div>
                
                <div className={chatStyles.settingsRow}>
                  <span className={chatStyles.settingsLabel}>Linked Devices</span>
                  <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>Coming Soon</span>
                </div>
                
                <div className={chatStyles.settingsRow}>
                  <span className={chatStyles.settingsLabel}>Stories</span>
                  <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>Coming Soon</span>
                </div>

                <div className={layoutStyles.formGroup} style={{ marginTop: "10px" }}>
                  <label className={layoutStyles.formLabel}>User Registration Details</label>
                  <div style={{ background: "var(--bg-sidebar)", padding: "10px", borderRadius: "6px", fontSize: "13px" }}>
                    <p style={{ marginBottom: "4px" }}><strong>Phone:</strong> {currentUser.phone_number}</p>
                    <p style={{ marginBottom: "4px" }}><strong>Username:</strong> @{currentUser.username}</p>
                    <p><strong>Joined:</strong> {new Date(currentUser.created_at).toLocaleDateString()}</p>
                  </div>
                </div>
              </div>
            </div>
            <div className={layoutStyles.modalFooter}>
              <button className={layoutStyles.buttonPrimary} onClick={() => setShowSettings(false)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
