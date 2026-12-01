# 20. Omada controller integration

The admin console talks to the TP-Link Omada controllers through their **Open API**. Each office has its own hardware controller:

| Office | Controller | Site |
|---|---|---|
| BLR | RFMW_Controller (OC200 v1.0, 6.3.0.111) | 1 site |
| HYD | Omada_Hyd (OC200 v3.0, 6.3.0.111), 192.168.2.83 | 1 site |

The tplinkcloud.com page (Cloud Access) only gives remote access to these controllers. The app connects to each OC200 directly over the LAN/VPN from Docker-vm.

| Feature | Where | Who |
|---|---|---|
| Live AP status and guest clients (signal, traffic, connected time, matched to the guest's pass) | **Wi-Fi network** page | All roles (reception sees its own office) |
| **Kick** (disconnect at the AP) / **Block** / **Unblock** a device | Wi-Fi network page, and **Sessions** ("Kick at AP", "Block device") | Super Admin, Reception |
| Guest SSID **on / off** | Wi-Fi network page | Super Admin |
| Open the Omada / FortiGate web pages | Wi-Fi network page buttons; desktop app tray → **Controllers** | Omada: everyone. FortiGate: Super Admin only |

Every kick, block, unblock and SSID change is written to the audit log (`omada.*`). The page refreshes every 30 s; controller data is cached for 15 s.

## 1. Create an Open API app on EACH controller

Do this twice: once in **RFMW_Controller** (BLR) and once in **Omada_Hyd** (HYD).

1. Open the controller. In the tplinkcloud.com page, click the controller card (or the globe icon), or browse to its LAN address.
2. **Global View** (top-left drop-down) → **Settings** → **Platform Integration** → **Open API** → **Add New App**.
3. Name `Guest WiFi console`. Mode **Client**. Role **Administrator** (kick/block and SSID on/off need it). Site privileges: the controller's site.
4. Save, then open the app. Note the **Interface Access Address**, **Client ID** and **Client Secret**. The **Omada ID** is optional; the app reads it from the controller.

The Interface Access Address must be the controller's **LAN address**, for example `https://192.168.2.83`. Docker-vm must be able to reach it. Test from Docker-vm with `curl -k https://192.168.2.83/api/info`, which should print JSON containing `omadacId`.

## 2. Add the values to `.env` on Docker-vm

Edit the file on the server. Do not paste secrets into chat or e-mail.

```
cd /opt/bessel-guestwifi
nano .env
```

```
OMADA_BLR_URL=https://<BLR controller LAN IP>
OMADA_BLR_CLIENT_ID=<Client ID>
OMADA_BLR_CLIENT_SECRET=<Client Secret>
OMADA_BLR_CERT_SHA256=

OMADA_HYD_URL=https://192.168.2.83
OMADA_HYD_CLIENT_ID=<Client ID>
OMADA_HYD_CLIENT_SECRET=<Client Secret>
OMADA_HYD_CERT_SHA256=
```

Then run `docker compose up -d --force-recreate backend worker`.

## 3. Pin each controller's certificate, then map the site

The OC200 uses a self-signed certificate. The app only trusts it after you pin it:

1. Admin console → **Locations & firewalls** → edit **BLR** → click **Load Omada sites**.
2. The first time, it says *"controller certificate is self-signed … set OMADA_BLR_CERT_SHA256=<long hex>"*. Copy that line into `.env` and run the recreate command from step 2 again.
3. Click **Load Omada sites** again. "Connected. 1 Omada site(s)" confirms it. Pick the site and save.
4. Optionally fill in **Omada web address** (the button in the app) and **FortiGate web address** (Super Admin only).

Repeat for **HYD**. Guest clients are recognised by the office's guest SSID name (BESSEL-GUEST-BLR / BESSEL-GUEST-HYD).

If the controller certificate changes (reset, firmware or a new certificate), the page says *"controller certificate changed"*. Check that it is really your controller, then update the pin.

## Kick vs Block vs Revoke

- **Kick**: disconnects the device from the AP. If its pass is still valid, it can rejoin.
- **Block**: Omada refuses the device on **every SSID of that site** until it is unblocked. Use it for abuse. The console's list of blocked devices is under the office on the Wi-Fi network page.
- **Revoke pass / Disconnect** (Visitors, Sessions): ends the guest's pass at the firewall. This is the normal way to end access.

## Desktop app 1.3.0

- Links to the Omada and FortiGate web pages open in their own app windows.
- The first time a site with a self-signed certificate opens (the FortiGate), the app asks once to trust it and remembers it.
- The tray menu has a **Controllers** submenu.

## Not yet verified against the live controller

The read calls (sites, devices, clients, WLANs/SSIDs, SSID enable) follow the published Open API. The **kick / block / unblock** call path (`/openapi/v1/{omadacId}/sites/{siteId}/clients/{MAC}/reconnect|block|unblock`) could not be tested without your controller. If Kick or Block returns an "Omada error", open the controller's Open API page → API document, find the client block/reconnect operations, and adjust `P_CLIENT_CMD` in `backend/app/omada.py`.

Database migration `0008_omada` adds three columns to `locations` (Omada site, Omada and FortiGate web addresses) and the table `omada_blocks`.
