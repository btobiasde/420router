# Resets and events

Claude and Codex subscriptions can have a 5-hour limit, a weekly limit or both. Sometimes they are reset early, and sometimes an account receives a token to reset its limit itself. 420router notices both.

## Events

The **History** page, a tab of **Limits**, shows the next weekly reset, the current use and the reset tokens of every account. Below it lists what happened:

| Event | Meaning |
| --- | --- |
| Weekly limit reset | The regular weekly reset |
| Reset early | The weekly or 5-hour limit was reset before the planned time, with the use before and after |
| Received a reset token | A new token, with its expiry date if known |
| Used a reset token | A token was redeemed |
| Weekly limit reached | The account is at 100 % of its weekly limit |

Codex early resets appear in Events and Discord after two matching readings at least 30 seconds apart. A reading from the previous window between them does not cancel the first. Regular 5-hour resets are left out on purpose. Events are kept for 180 days. Recording starts with the installation, earlier events are not available.

![History page](screenshots/events.png)

## Redeem a reset token

The **Limits** page lists the available tokens of an account. You can redeem one there with a click. A scheduled reset is not a token: Claude only shows redeemable credits when the provider reports eligible grants for that account.

## Discord alerts

Under **Settings > Notifications** you can add up to 10 webhooks each for Claude and Codex, choose the roles to ping and write your own message. Alerts are sent for early resets and new reset tokens. If one webhook fails, the others still get the message. An empty Codex list uses the Claude webhooks.

## Start the 5-hour window on time

The 5-hour window starts with the first request. **Auto-ping** sends a tiny request for you, either right after a reset or at fixed times, so that the windows fit your working day. It is off by default and available for Claude and Codex accounts with OAuth login.

## Where the data comes from

The router uses the figures that arrive with normal requests. It asks Claude itself only when there was no fresh reading for an hour, shortly after a weekly deadline and every six hours for reset tokens. Codex is checked every 10 minutes.
