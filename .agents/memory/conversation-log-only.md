---
name: Conversation logging only
description: PRISM stores records of client conversations and does not perform message delivery.
---

PRISM's messaging interface is a conversation log. It records what the team says happened with a client; it does not send messages through WhatsApp, email, SMS, or other channels, and it must not simulate queued, sent, delivered, or read states.

**Why:** The user clarified that the workspace is for logging conversations, not a messaging client.

**How to apply:** Keep UI language focused on logging, do not display delivery/read receipts, and do not simulate delivery progression. Mark a quote as sent only as a user-recorded event, not as proof of an external send.
