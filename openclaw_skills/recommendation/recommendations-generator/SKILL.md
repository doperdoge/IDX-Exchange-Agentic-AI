---
name: recommendations-generator
description: Generate recommendations based on last session information or when a user queries a specific listing
---
# Recommend similar listings

Use `recommendation_engine` to find properties similar to a reference listing.

## Identify the reference listing

Use the listing ID (`source_id`) supplied by the user or selected in the current
conversation. Preserve the ID exactly as a string, including any leading zeros.

If the user says “this one” and several listings could match, ask which listing
they mean. If there is no reference listing, ask for its ID before calling the tool.

## Call the recommendation engine

Call the connected MCP tool `recommendation_engine` using its registered name,
which may include a server prefix. Pass the reference ID in the `listing` argument.

For example, if the user asks “Show me homes like listing 00123,” send:

```json
{"listing": "00123"}
```

## Present the results

- Keep the engine’s ranking when it provides one. Skip duplicate IDs and the
  reference listing itself.
- If the user asks for a specific number, return up to that many matches.
- Include each match’s listing ID. Mention price, location, or other details
  only when the tool supplies them.
- If the engine returns only IDs and scores, report those directly. Explain
  why properties are similar only when the returned data supports the explanation.
- If the lookup succeeds with no matches, say so. If the tool reports an error,
  tell the user the lookup failed.