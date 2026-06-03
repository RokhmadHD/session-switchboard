# Session Switchboard

Firefox extension MVP for managing isolated sessions with native Container Tabs.

## Features

- Create named session containers.
- Choose `Isolated` sessions for separate cookies or `Shared` sessions for the normal Firefox login.
- List session containers and their open tab counts.
- Switch the current tab URL into a selected session.
- Create a new session and immediately switch the current tab into it.
- Save the current managed session metadata after login.
- Open a typed URL or search query inside the selected session.
- Delete a session and close its tabs.

## Multi-Account Flow

1. Open `facebook.com`.
2. Type a session name, for example `FB Main`, then click `New + switch`.
3. Log in. Firefox stores that login inside the `FB Main` container.
4. Click `Save` while the Facebook tab is still inside `FB Main`.
4. Open `facebook.com` again, create `FB Second`, and log in with another account.
5. To return to an account, open Facebook, choose the session, then click `Switch`.

Sessions are persistent containers. The `Save` button records the current managed
session and last URL; the actual login cookie is stored automatically by Firefox.
The extension cannot copy an existing login from a normal non-container tab into
a new container.

## Shared Sessions

Use `Shared` when a site should keep using the normal Firefox login, for example
Google, Gmail, or Google SSO. Shared sessions are not isolated; they use the
default Firefox cookie store, so Google should not ask you to log in again.

Use `Isolated` when you want a separate account on the same site, for example
multiple Facebook accounts.

## Seed Google Login

For an isolated session that still needs your existing Google login, check
`Seed Google` before clicking `New + switch`. The extension copies Google-related
cookies from the normal Firefox session into the new isolated container.

This is best-effort. It can reduce repeated Google login prompts, but Google may
still require login, 2FA, or account verification because the copied data is only
browser cookies, not every internal site storage signal.

## Proxy Check

Open the extension popup and click `P`, or open the extension options page from
`about:addons`. The checker loads `proxy-scraper/proxies.json`, filters proxies,
and can test one proxy or the first 20 visible proxies.

Live checks route a temporary request to `https://api.ipify.org` through the
selected proxy and store the result in extension storage.

Click `Use tab` to assign a proxy to the last active normal web tab. The tab is
reloaded and subsequent requests from that tab are routed through the selected
proxy. Use `Clear last tab` to remove the assignment for the last active web tab,
or `Clear all tabs` to remove every tab proxy assignment.

## Run Locally

1. Open Firefox.
2. Go to `about:debugging#/runtime/this-firefox`.
3. Click `Load Temporary Add-on...`.
4. Select `manifest.json` from this directory.

Firefox container support must be enabled. If the extension cannot create sessions, check `about:preferences#general` and enable container tabs.

## Sessions Page

Open the extension popup and click `S` to manage sessions in a full tab. The page
supports creating isolated/shared sessions, Seed Google, switching the current
tab, saving, deleting, and opening URLs in the selected session.

When used from the full page, session actions open the last active normal web
tab in a new tab instead of replacing the original tab.
