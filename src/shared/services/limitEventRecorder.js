// Stores detected events. The unique dedupe key decides which process may
// announce one: during a deploy two containers share the database.
export async function recordEvents(events, tag) {
  const fresh = [];
  for (const event of events) {
    try {
      const { insertEvent } = await import("@/lib/db/repos/eventsRepo.js");
      if (await insertEvent(event)) fresh.push(event);
    } catch (error) {
      console.warn(`[${tag}] event not stored: ${error.message}`);
      // Without the log an alert still goes out.
      fresh.push(event);
    }
  }
  return fresh;
}

// Attaches each Discord message to the log event of the same reset or token.
export function attachNotifications(events, notifications, fallback) {
  for (const notification of notifications) {
    const match = events.find((event) => !event.notify && (notification.grantId
      ? event.type === "reset_token_received" && event.grantId === notification.grantId
      : event.type.endsWith("_early") && event.windowName === notification.windowName));
    if (match) match.notify = notification;
    else events.push({ ...fallback(notification), notify: notification });
  }
  return events;
}
