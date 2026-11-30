# 20. Omada controller integration

The admin console reads the TP-Link Omada cloud controller (Omada Central) through its **Open API**, and can act on it:

| Feature | Where | Who |
|---|---|---|
| Live AP status and guest clients (signal, traffic, connected time, matched to the guest's pass) | **Wi-Fi network** page | All roles (reception sees its own office) |
| **Kick** (disconnect at the AP) / **Block** / **Unblock** a device | Wi-Fi network page, and **Sessions** ("Kick at AP", "Block device") | Super Admin, Reception |
| Guest SSID **on / off** | Wi-Fi network page | Super Admin |
| Open the Omada / FortiGate web pages | Wi-Fi network page buttons; desktop app tray → **Controllers** | Omada: everyone. FortiGate: Super Admin only |

Every kick, block, unblock and SSID change is written to the audit log (`omada.*`).

The page refreshes every 30 s. Controller data is cached for 15 s, so a change can take up to 45 s to show.

## 1. Create the Open API app in Omada Central

1. Omada Central → **Global View** → **Settings** → **Platform Integration** → **Open API** → **Add New App**.
2. Name: `Guest WiFi console`. Mode: **Client**. Role: **Administrator**. Viewer is enough for viewing only, but kick, block and SSID on/off need Administrator. Site access: **BLR and HYD**.
3. Save, then open the app. Note the **Interface access address**, **Omada ID**, **Client ID** and **Client Secret**.

## 2. Add the values to `.env` on Docker-vm

Edit the file directly on the server. Do not paste the secret into chat or e-mail.

```
cd /opt/bessel-guestwifi
nano .env
```

Add:

```
OMADA_URL=https://<interface access address>
OMADA_ID=<Omada ID>
OMADA_CLIENT_ID=<Client ID>
OMADA_CLIENT_SECRET=<Client Secret>
```

Then run `docker compose up -d --force-recreate backend worker`.

The server needs outbound HTTPS to the Omada interface address.

## 3. Map each office to its Omada site

Admin console → **Locations & firewalls** → edit **BLR**:

1. Click **Load Omada sites**. "Connected. N Omada site(s)" confirms the API works.
2. **Omada site**: pick the Bangalore site.
3. **Omada web address**: the Omada Central link for that site (optional, used by the **Open Omada** button).
4. **FortiGate web address**: for example `https://192.168.0.1:4434` (optional, Super Admin only).

Repeat for **HYD**. Guest clients are recognised by the office's guest SSID name (BESSEL-GUEST-BLR / BESSEL-GUEST-HYD); devices on other SSIDs are only counted.

## Kick vs Block vs Revoke

- **Kick**: disconnects the device from the AP. If its pass is still valid, it can rejoin.
- **Block**: Omada refuses the device on **every SSID of that site** until it is unblocked. Use it for abuse. The console's list of blocked devices is under the office on the Wi-Fi network page.
- **Revoke pass / Disconnect** (Visitors, Sessions): ends the guest's pass at the firewall. This is the normal way to end access.

## Desktop app 1.3.0

- Links to the Omada and FortiGate web pages open in their own app windows.
- The first time a site with a self-signed certificate opens (the FortiGate), the app asks once to trust it and remembers it.
- The tray menu has a **Controllers** submenu.

## Not yet verified against the live controller

The read calls (sites, devices, clients, WLANs/SSIDs, SSID enable) follow the published Open API. The **kick / block / unblock** call path (`/openapi/v1/{omadacId}/sites/{siteId}/clients/{MAC}/reconnect|block|unblock`) could not be tested without your controller. If Kick or Block returns an "Omada error", open `<OMADA_URL>/doc.html`, find the client block/reconnect operations, and adjust `P_CLIENT_CMD` in `backend/app/omada.py`.

Database migration `0008_omada` adds three columns to `locations` (Omada site, Omada and FortiGate web addresses) and the table `omada_blocks`.
