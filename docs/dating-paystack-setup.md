# Dating & Hookup: Paystack setup

The Dating section initializes Paystack transactions from the Trending Now server and opens Paystack Popup in the app. The existing recurring plan is charged at KES 190 per month.
- Webhook endpoint: https://trendingpornchat.onrender.com/api/paystack/webhook
- Custom-domain equivalent: https://chat.trendingporn.top/api/paystack/webhook

## Render environment variables

Set these in the Render service's Environment settings. Never commit their values or paste secret values into chat.

| Variable | Purpose |
| --- | --- |
| `PAYSTACK_SECRET_KEY` | Paystack secret API key used only by the server to verify transactions and fetch subscriptions. |
| `PAYSTACK_WEBHOOK_SECRET` | Paystack webhook signing secret beginning with `whsec_`. The server supports the modern timestamped `Paystack-Signature` header and the legacy `X-Paystack-Signature` header. |
| `PAYSTACK_DATING_PLAN_CODE` | Exact plan code for the KES 190 monthly Chat Premium recurring plan. |


Use matching test-mode credentials and test-mode webhook signing secret while testing. Use live-mode credentials and live signing secret for production. The plan code must belong to the same Paystack integration as the secret API key.

## Paystack dashboard

1. Open Developers → API configuration.
2. Add the webhook URL above.
3. Subscribe to `subscription.create` and `charge.success` events.
4. Generate a webhook signing secret and set it as `PAYSTACK_WEBHOOK_SECRET` in Render.
5. Copy the recurring plan code for the KES 190 monthly Chat Premium plan into `PAYSTACK_DATING_PLAN_CODE`.

The server initializes checkout using the signed-in member email and the configured recurring plan. It grants dating-chat access only after a signed webhook, successful Paystack transaction verification, an active matching subscription, the exact configured plan code, KES currency, KES 190 amount, and an exact match between the Paystack customer email and one Trending Now account email. The Paystack secret key is never sent to the browser.

## Test checklist

- A member can create an 18+ profile with up to five JPG, PNG or WebP photos.
- A member can discover profiles, like people, and get a match only after both members like each other.
- An unpaid member can see a match but cannot read or send dating messages.
- A successful KES 190 recurring payment on the configured plan unlocks dating messages for that account.
- A one-off payment, different plan, different amount, different currency, mismatched email, invalid signature, or duplicate event must not grant extra access.
- When the paid period ends without a successful renewal, dating messages are locked again.
- Blocking a member hides the profile and closes the match; reporting creates a moderation record.
