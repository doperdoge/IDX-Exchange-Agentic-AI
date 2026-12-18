---
name: database-query
description: Query the local database using processed user filters to retrieve active housing listings and sold listing, and find listings by description with semantic search.
---

# Database Query

## Descriptive requests (semantic search)

When the user describes what they want in words the filters cannot capture (for example "quiet", "near good schools", "family-friendly", "modern kitchen", "walkable"), do not ask follow-up questions first. Instead:

1. Call `vector_embedding_search` with the user's full description as `query` and `top_k` 200 (it searches all listings, not one city).
2. Call `get_listings_by_id` with the returned IDs, and the city as `city` if the user named one.
3. Present the first 5 listings in the order returned (address, price, beds/baths, sqft, days on market), and say they were matched by description.
4. If none are left after the city filter, say no listings in that city matched the description.

Use the filter workflow below for requests made only of filters (city, price, beds, baths, sqft, type, pool, view).

## Filter requests

Use the `session_memory` MCP tool to keep track of the users inquiry session. If the user is inquiring about housing information and the tool returns missing values ask the user for clarification on the missing information. Once all information is provided, take the returned result from the tool and create a sentence using all the information provided. Use the `get_housing_information` MCP tool and use the sentence created before to query the database and return results

## Workflow

1. Read the user's database-related request.
2. If it is missing information ask follow up questions
3. Formulate a request using all the information passed by the user
4. Call the `query_database` MCP tool.
3. Pass the complete request in the `request` field.
4. The TypeScript MCP server will:
   - process the request into filters,
   - build the SQL query,
   - query the database,
   - return the results.
5. Present the results clearly to the user.

## Rules

- Do not write SQL directly.
- Do not ask the user for database credentials.
- Do not expose `.env` values.
- Do not invent filters or database results.
- If required information is missing, ask the user for clarification.
- If no records are found, clearly state that no matching records were found.
- If the database tool returns an error, explain that the database request failed.

## Tool input

Call the tool with an object like:

{
  "request": "Show me 3-bedroom condos in Irvine under $1.5M with a pool."
}