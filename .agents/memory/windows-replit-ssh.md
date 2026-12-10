---
name: Windows-to-Replit SSH keys
description: Windows PowerShell and Replit Secrets quirks when configuring unattended SSH forwarding.
---

For an unattended Replit SSH client, generate an unencrypted Ed25519 key only when its authorized key is tightly restricted to the required forwarding destination. In Windows PowerShell, `ssh-keygen -N ""` may lose the empty argument; omit `-N` and press Enter twice for an empty passphrase.

Multiline OpenSSH private keys submitted through a Replit Secret may arrive in an invalid format. Base64-encode the private-key file locally, store the one-line value as a secret, and decode it only at runtime into a temporary file with owner-only permissions. Never print or log the key.

**Why:** PowerShell rejected the empty passphrase argument, and the first multiline secret was rejected by OpenSSH as an invalid key format.

**How to apply:** Use a one-line Base64 secret for SSH private keys consumed by a Replit server, validate the decoded key format without logging its contents, pin the VPS host key, and restrict authorized-key forwarding to the exact relay host and port.
