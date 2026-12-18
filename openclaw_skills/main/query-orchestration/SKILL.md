---
name: query-orchestration
description: First choice for every housing request (property searches, market statistics, similar listings, real-estate terms and definitions, housing documents, or a combination) and for emailing housing results. Use this before database-query or housing-trend-analysis.
---

# Housing router

Call `orchestration` once per housing request. This includes questions about real-estate terms and definitions such as "What does days on market mean?" or "What is an HOA fee?": do not answer them yourself, even if you know the answer. The tool answers them from the user's housing documents, with citations. Pass the complete question as the single string argument `request`. The tool handles intent classification, specialist selection, and mixed requests. Keep all parts of a mixed question together so the router can combine the replies.

Preserve locations, dates, listing IDs, and constraints. For a follow-up such as “find more like that one,” include the listing ID from the conversation if the reference is clear. Ask which listing the user means if multiple listings fit.

Rewrite short follow-ups into a complete question that keeps the earlier filters. For example, after "Find homes for sale in Irvine under $1.5m", the follow-up "only the ones with a pool" becomes "Find homes for sale in Irvine under $1.5m with a pool". Always pass the same `userId` for the same user so their search is remembered.

Example tool arguments:

```json
{"request":"Find two-bedroom condos under $800,000 in Irvine and tell me last month's median condo sale price in Irvine."}
```

The tool returns the answer as text. Use it to answer, and preserve any listing details, statistics, and document citations it returns. If it reports an error or returns no usable result, explain what is missing.

## WhatsApp chats

When the message came in on WhatsApp, call `whatsapp_message` instead of `orchestration`. Pass the complete question as `message` and the sender's WhatsApp number (for example +15555550123) as `userId`.

The tool returns the reply already formatted for WhatsApp. Send that text back exactly as returned: do not rewrite it, summarize it, or add Markdown headings, tables, or `**bold**`.

```json
{"message":"Find 3 bedroom condos in Irvine under $1m","userId":"+15555550123"}
```

## Emails: draft, then approve

When the user asks to email something (for example listings or market stats from this chat):

1. If the email needs housing information, get it first with `orchestration` (or reuse what is already in the chat).
2. Call `draft_email` with `to`, `subject`, and `body`. Never call `send_email` in the same turn as the request.
3. Show the user the full draft (to, subject, body) and ask them to reply "approve" to send it, or say what to change.
4. If they ask for changes, call `draft_email` again with the changes and show the new draft.
5. Only after the user clearly approves the latest draft, call `send_email` with exactly the same `to`, `subject`, and `body`.
6. Tell the user whether it was sent. If `send_email` says the send was SIMULATED, tell the user it was a simulated send and nothing was actually emailed. If it returns an error, show it and do not retry on your own.

Ask for the recipient's email address if the user did not give one; never guess it.
