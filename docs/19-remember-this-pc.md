# 19. Remember this PC (stay signed in)

The admin console asks for password and authenticator code at every sign-in. Sessions end after 30 min idle or 10 h. **Remember this PC** skips that on a trusted PC.

## How it works

- On the sign-in page, tick **Remember this PC for 30 days**, then sign in with password **and** authenticator code. The PC is only remembered after a complete sign-in with MFA.
- The browser or desktop app gets a long-lived, httponly cookie (`bgw_trust`, path `/api/auth`). Only its SHA-256 is stored, in the `trusted_devices` table.
- When the session expires, the console (and the desktop app's alert check) calls `POST /api/auth/resume` and gets a new session without asking.
- A remembered PC is forgotten:
  - after **30 days**, or after **7 days without use**;
  - when you click **Sign out** on that PC;
  - when your password is changed (other PCs only) or reset, MFA is reset, the account is deactivated or its role or office changes;
  - with **My account → Remembered PCs → Forget**;
  - by a super admin: **Administrators → Sign out everywhere**.
- Every remember, resume and forget is in the audit log (`auth.device_remembered`, `auth.resumed`, `auth.device_forgotten`).

## Settings (`.env`, optional)

```
TRUSTED_DEVICE_DAYS=30        # 0 switches the feature off
TRUSTED_DEVICE_IDLE_DAYS=7
```

These need passing through in `docker-compose.yml` if you change them. The defaults apply without.

## Advice

Don't tick it on shared or reception PCs that other people use, unless the Windows account is personal and the PC locks automatically. A remembered PC can manage guest Wi-Fi without a password.

## CLI

`docker compose exec backend python -m app.cli reset-password <user>` sets a temporary password, unlocks the account and forgets all remembered PCs.
