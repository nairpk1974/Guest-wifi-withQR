# 21. Laptop sign-in fix ("Form is not secure" / "didn't send any data")

## Symptom

Phones sign in fine. On a **laptop** (Edge, Chrome), after the code is entered or a Wi-Fi request is approved, the browser shows **"Form is not secure"**. Then `http://10.50.x.1:1000/fgtauth` fails with *"didn't send any data"* (ERR_EMPTY_RESPONSE). It happens at both offices.

## Cause

The last step posts the sign-in from the portal page, which is **https**, to the FortiGate's **http** address on port 1000. Desktop browsers treat an https page sending a form to http as an insecure form, and they warn about it or break it. Phone captive-portal pop-ups don't.

## Fix (version 0e282fc+1)

When `GUEST_HANDOFF_URL` is set, the portal sends the browser to a small **plain-http hand-off page** on the server, reached by its IP address. That page posts to the FortiGate, so the post goes from http to http and no warning appears.

- The sign-in details in the link are encrypted (Fernet, the server's DATA_ENCRYPTION_KEY) and expire after 3 minutes.
- An IP address is used because the guest site sends HSTS, and HSTS would force `http://guest.irfmw.com` back to https.
- Nothing changes when `GUEST_HANDOFF_URL` is empty, or when the FortiGate uses https for its sign-in (`auth-secure-http enable`).

## Setup

1. Docker-vm `.env`: `GUEST_HANDOFF_URL=http://192.168.0.10:8088`, where 8088 is `HTTP_PORT`.
2. Deploy. nginx serves `/portal/handoff` and `/static/guest/` on the http port; everything else there still redirects to https.
3. **Both FortiGates:** guests must reach TCP **8088** on 192.168.0.10 before sign-in. Add it to the service used by the portal exempt policy (`BGW-PORTAL-SVC`; policy 18 "BGW-guest-to-portal" on the 30G, and the matching policy on the 60F).
