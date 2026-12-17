# Dating & Hookup: Paystack setup

The Dating section initializes Paystack transactions from the Trending Now server and opens Paystack Popup in the app. The existing recurring plan is charged at KES 190 per month.
- Webhook endpoint: https://trendingpornchat.onrender.com/api/paystack/webhook
- Custom-domain equivalent: https://chat.trendingporn.top/api/paystack/webhook

## Render environment variables

Set these in the Render service's Environment settings. Never commit their values or paste secret values into chat.

| Variable | Purpose |
| --- | --- |
| `PAYSTACK_PUBLIC_KEY` | Paystack public key (`pk_...`) exposed to the signed-in frontend for secure InlineJS card checkout. |
| `PAYSTACK_SECRET_KEY` | Paystack secret API key (`sk_...`) used only by the server for mobile-money charges, transaction/subscription verification and webhook processing. |
| `PAYSTACK_WEBHOOK_SECRET` | Paystack webhook signing secret beginning with `whsec_`. The server supports the modern timestamped `Paystack-Signature` header and the legacy `X-Paystack-Signature` header. |
| `PAYSTACK_DATING_PLAN_CODE` | Exact plan code for the KES 190 monthly Chat Premium recurring plan. |


Use matching test-mode credentials and test-mode webhook signing secret while testing. Use live-mode credentials and live signing secret for production. The plan code must belong to the same Paystack integration as the secret API key.

## Paystack dashboard

1. Open Developers → API configuration.
2. Add the webhook URL above.
3. Subscribe to `subscription.create` and `charge.success` events.
4. Generate a webhook signing secret and set it as `PAYSTACK_WEBHOOK_SECRET` in Render.
5. Copy the recurring plan code for the KES 190 monthly Chat Premium plan into `PAYSTACK_DATING_PLAN_CODE`.

Card checkout uses Paystack InlineJS with `PAYSTACK_PUBLIC_KEY`, the signed-in member email, and `PAYSTACK_DATING_PLAN_CODE`. The browser never receives the secret key. The server uses `PAYSTACK_SECRET_KEY` for mobile-money push charges and webhook verification. It grants dating-chat access only after a signed webhook, successful Paystack transaction verification, an active matching subscription, the exact configured plan code, KES currency, KES 190 amount, the `dating_chat_subscription` metadata purpose, and an exact match between the Paystack customer email and the same Trending Now account ID.

## Test checklist

- A member can create an 18+ profile with up to five JPG, PNG or WebP photos.
- A member can discover profiles, like people, and get a match only after both members like each other.
- An unpaid member can see a match but cannot read or send dating messages.
- A successful KES 190 recurring card payment on the configured plan, initiated using the public key and plan code, unlocks dating messages only after webhook verification.
- A one-off payment, different plan, different amount, different currency, mismatched email, invalid signature, or duplicate event must not grant extra access.
- When the paid period ends without a successful renewal, dating messages are locked again.
- Blocking a member hides the profile and closes the match; reporting creates a moderation record.
