# Trending Porn Chat

**Trending Now** is a single-channel, adults-only broadcast web app. Members sign in, read admin posts, react with emoji, and report content; members cannot send messages or publish. Admins can publish, edit the channel bio and description, update the channel picture, and review reports.

The interface includes an 18+ self-confirmation gate, a shareable channel link, and a scannable QR code. The entry gate is a self-declaration, not independent age verification. The app does not include seeded or fabricated posts.

## Stack

React, TypeScript, Vite, Express, tRPC, and Supabase Auth. Chat application records are stored in five dedicated, RLS-enabled tables in the existing Supabase Postgres project. These tables use the `tp_chat_` prefix and do not replace or modify the main website's profile or application tables.

## Development

```sh
pnpm install
pnpm dev
```

Common checks:

```sh
pnpm check
pnpm test
pnpm build
```

## Runtime configuration

Set these protected environment variables on the chat service:

- `SUPABASE_URL` — the existing Supabase project URL.
- `SUPABASE_PUBLISHABLE_KEY` — public key used by the chat's Supabase Auth integration.
- `SUPABASE_SERVICE_ROLE_KEY` — server-only Supabase service-role key used by the chat API to access its own prefixed tables. Never expose this key in browser code or commit it to GitHub.
- `INITIAL_ADMIN_EMAIL` — protected server-side email address that receives the initial chat admin role after verified sign-in.
- `MANUS_API_URL` and `MANUS_API_KEY` — retained for the existing media storage integration.

The chat database tables are `tp_chat_users`, `tp_chat_channel_settings`, `tp_chat_channel_posts`, `tp_chat_post_reactions`, and `tp_chat_post_reports`. Row-level security is enabled on all five. Access is performed only by the trusted server using the service-role key; the browser never receives that key.

Do not run the legacy MySQL Drizzle migration scripts for this Supabase-backed version.

## Content boundaries

This app is intended for adults. Do not post content involving minors, non-consensual intimate imagery, or illegal exploitation. Members can report a post for admin review.
