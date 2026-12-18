---
name: housing-trend-analysis
description: Based on user input respond with housing market analysis summaries
---

# Database Query

Use the `get_price_trend` MCP tool to retrieve information on the housing market for the user. If the current session used the `session_memory` MCP tool and has information, use the information unless a user specifies a different city. If the user is inquiring about housing information ask for a city in California and the number of months you want information from. Once all information is provided, pass the information to the `get_price_trend` MCP tool and retrieve the median price, DOM, list-to-close ratio, and 12-month trend for the specified California city.

## Workflow

1. Read the user's rquest.
2. If it is missing information ask follow up questions
3. Store the city and the number of months
4. Call the `housing_analysis_tool` MCP tool.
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
  "request": "What is the average price per sq ft in Pasadena?"
}