# Trending Porn Chat

**Trending Now** is a single-channel, adults-only broadcast web app. Members sign in, read admin posts, react with emoji, and report content; members cannot send messages or publish. Admins can publish, edit the channel bio and description, update the channel picture, and review reports.

The interface includes an 18+ self-confirmation gate, a shareable channel link, and a scannable QR code. The entry gate is a self-declaration, not independent age verification. The app does not include seeded or fabricated posts.

## Stack

React, TypeScript, Vite, Express, tRPC, Drizzle ORM, and MySQL-compatible managed persistence. Sign-in uses Manus OAuth. The provided tropical icon is used for the favicon and the default channel picture.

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

Apply the checked-in database migration with `pnpm db:migrate`. Use the platform's managed database and runtime configuration for deployed use.

## Runtime configuration

The app requires the managed Manus OAuth settings and a MySQL-compatible `DATABASE_URL`. Set `INITIAL_ADMIN_EMAIL` as a protected server-side environment value to grant the initial admin role to the matching Manus account. Do not place this value in source code or client configuration. Members can only read, react, and report; server procedures enforce admin-only publishing, channel settings, post removal, and report review.

## Content boundaries

This app is intended for adults. Do not post content involving minors, non-consensual intimate imagery, or illegal exploitation. Members can report a post for admin review.
