# PWA push notifications

The app uses browser Web Push with VAPID keys. No third-party push provider or browser-visible private key is required.

## Database

The production Supabase project needs this column on the existing chat-user table:

```sql
ALTER TABLE public.tp_chat_users
ADD COLUMN IF NOT EXISTS push_subscriptions jsonb NOT NULL DEFAULT '[]'::jsonb;
```

This column stores each signed-in member's browser subscriptions. The server accesses it using the existing Supabase server-only key; the browser never receives that key.

## Render environment

Set these server environment variables on the Render service:

- `VAPID_PUBLIC_KEY`: the P-256 public key for this deployment.
- `VAPID_PRIVATE_KEY`: the matching P-256 private key. Keep this secret; never add it to Git or client-side variables.
- `VAPID_SUBJECT`: a contact URI such as `mailto:admin@trendingporn.top`.

The public key is returned to signed-in clients by the `push.publicKey` tRPC query. The private key is used only by the server to sign and encrypt Web Push requests.

## Behaviour

- Installed PWAs show an opt-in prompt. The user must tap **Enable notifications** and grant browser permission.
- New broadcast posts, group messages, community-channel messages, and private messages trigger push notifications.
- Private messages are delivered only to the other participant; channel messages go only to channel members; group and broadcast posts go to other subscribed users.
- Expired push endpoints (HTTP 404/410) are automatically removed.
- Tapping a notification opens the relevant app section.

Push notifications require HTTPS and a browser/device that supports the Push API. On iPhone/iPad, the app must be installed on the Home Screen and the device must support Web Push.
