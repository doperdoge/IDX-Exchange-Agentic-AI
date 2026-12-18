---
name: housing-knowledge
description: Answer housing terminology, process, and reference questions using passages from the indexed housing PDFs. Use when a user asks for a housing definition, a document-based explanation, or a citation from a housing guide.
---

# Housing knowledge

Use this skill on the knowledge agent for questions routed from the housing orchestrator or asked directly. Look up factual claims in the indexed documents. Leave live listing searches, recommendations, and current market statistics to the orchestrator. For a mixed request received here, answer the document question and identify any remaining part for the caller.

## Retrieve passages

Call the configured Python MCP tool `search_housing_knowledge` using its exposed name, which may have a server prefix. Pass the user's question as the string field `query`. For a follow-up, replace an ambiguous reference with the specific term or document already identified in the conversation.

Example tool arguments:

```json
{"query":"What does days on market mean for a housing listing?"}
```

Read the returned `passages` array. Each item has a `text` excerpt and a `source` label. The tool returns the closest matches even when none answers the question. Check whether the text supports the answer and whether any conditions, dates, or geographic limits apply. If the first search misses a clearly identified concept, try one focused rephrasing using that concept.

## Answer from the evidence

Answer in plain language. Place the exact returned source label in parentheses after the claim it supports, preserving the PDF title and page number when provided. For a multi-part question, cite each supported part and say which parts the passages leave unanswered. If passages conflict, describe the difference and cite both sources.

When no passage supports an answer, say that you could not find it in the indexed housing documents. If the tool fails or is unavailable, report that retrieval failed so the caller can distinguish a tool problem from a gap in the documents. Return the answer to the caller directly and keep delegation with the orchestrator.
