# IDX-Exchange-Agentic-AI

A multi-agent housing assistant that answers questions over WhatsApp. Messages go through OpenClaw to a router that picks specialist agents. The agents call tools on two MCP servers, which read California listing data from MySQL.

It can:

- **Search listings** by city, price, beds, baths, size, type, pool or view, and remember filters across follow-up messages.
- **Search by description** ("quiet family home near good schools") using vector embeddings.
- **Report market statistics** from sold listings (monthly prices and days on market).
- **Recommend similar listings** to one the user names.
- **Answer real-estate questions** from reference PDFs, with page citations (RAG).
- **Draft and send emails** with results, after the user approves the draft.

![Architecture diagram](docs/architecture-diagram.png)

The full architecture and data notes are in [docs/architecture-and-schema-notes.pdf](docs/architecture-and-schema-notes.pdf).

Copies of the OpenClaw skills are stored in [openclaw_skills/](openclaw_skills) for reference.

## Week 0 Deliverable
- .env created and openclaw and whatsapp linked
- sql set up complete. sql database and table set up in docker container

## Week 1 Deliverable
- Whats App - Google Doc with sources for openclaw agent operation (located in docs)
- Flow document (located in docs)

## Week 2 Deliverable
- Create text parser to turn messages into filters for SQL queries
- Returns an object with the necessary information for sql queries 

## Week 3 Deliverable
- Created a typescript mcp server to allow openclaw access to the tools (get_housing_information)
- Returns the sql query as a json for the agent to return to the user 
- Located in housing_db_mcp/src/database_query.ts

## Week 4 Deliverable
- Create user sessions based on if this is the first time they are conversing with the agent 
- Use the user's phone number or whatsapp username as a userID
- Uses specific skill specifications to have the agent refine the conversation to get more information for database queries

## Week 5 Deliverable
- Create a python mcp server to allow openclaw access to the tools for market summary and trend analysis 
- Fixed the trend analysis to be accepted into sql. Changed the pd.read_sql(params) to () instead of []
- Returned median, DOM, list-to-close ratio, and a 12 month default (the current `get_price_trend` tool returns monthly averages only; see Known limitations)

## Week 6 Deliverable
- Created a helpers folder to build embeddings. This is done to prevent embedding building in agent runtime which will cause a timeout to occur as embedding generation takes time 
- Switched embeddings to Gemini
- Store the embeddings in a sql table for quick access 
- Find similar embeddings with the `vector_embedding_search` MCP tool (uses `find_similar_listings`)
- Query the listing ids and return the listings to the agent for response formulation

## Week 7 Deliverable
- Add in similarity score calculation 
- Recommend based on similarity score 
- Check against california sold to verify the listings 

## Week 8 Deliverable
- Added a new helper script to store rag information in a json file 
- Retrieves and returns the necessary rag sources and items using the methods provided in the handbook

## Week 9 Deliverable
- Created multiple agents in openclaw for their corresponding tasks and assigned their skills in the agents /skills/SKILL.md folder
- Uses typescript and routes the queries based on relevance and intent to the agents
- Intent method and function are stored in housing-intent.ts 
- Agents and which agents to run are stored in openclaw-agents.ts

## Week 10 Deliverable
- Add a whatsapp communication layer to allow for proper formatting of messages 
- Turned on OpenClaw status reactions, so the user's message gets a reaction while the agent works on the request (set in the OpenClaw config, see Setup step 4)

## Week 11 Deliverable
- Added email drafting and sending functionality

## Setup

### Requirements

- Node.js 22 or later
- Python 3
- MySQL with the active listings (`rets_property`), sold listings (`california_sold`) and embeddings (`row_embeddings`) tables
- OpenClaw, with WhatsApp linked
- A Gemini API key (for embeddings)

### 1. Environment variables

Create a `.env` file in both `housing_db_mcp/` and `python_mcp_server/`:

```
MYSQL_HOST=
MYSQL_PORT=
MYSQL_USER=
MYSQL_PASSWORD=
MYSQL_DATABASE=
```

`python_mcp_server/.env` also needs your Gemini key (`GEMINI_API_KEY`).

Optional, in `housing_db_mcp/.env`:

| Variable | Purpose |
| --- | --- |
| `EMAIL_USER`, `EMAIL_PASSWORD` | Gmail address and app password. Left empty, `send_email` only simulates the send. |
| `OPENCLAW_BIN` | Path to the OpenClaw CLI, if it is not found on `PATH` |
| `OPENCLAW_TIMEOUT_MS` | Time limit for one agent call (default 5 minutes) |

`.env` files are ignored by git. Never commit them.

### 2. Build the TypeScript server

```
cd housing_db_mcp
npm install
npm run build
```

### 3. Install the Python server

```
cd python_mcp_server
pip install mcp python-dotenv google-genai sqlalchemy mysql-connector-python pandas numpy scikit-learn pypdf
```

To rebuild the data the Python tools rely on:

```
python helpers/embeddings_builder.py   # listing embeddings -> embeddings table
python helpers/build_index.py          # reference PDFs -> helpers/housing_index.json
```

### 4. Register the servers in OpenClaw

Add both servers to `mcp.servers` in `~/.openclaw/openclaw.json`. The long timeout matters: orchestration waits on other agents and can take a few minutes.

```json
"mcp": {
  "servers": {
    "housing_db_mcp": {
      "command": "node",
      "args": ["<repo>/housing_db_mcp/build/database_query.js"],
      "cwd": "<repo>/housing_db_mcp",
      "requestTimeoutMs": 360000
    },
    "python-tools-server": {
      "command": "python",
      "args": ["<repo>/python_mcp_server/server.py"],
      "cwd": "<repo>/python_mcp_server"
    }
  }
}
```

The OpenClaw agents (`main`, `property-search`, `market-statistics`, `recommendation`, `knowledge`) live in the OpenClaw workspace. Copies of their skills are in [openclaw_skills/](openclaw_skills), one folder per agent: copy each into that agent's workspace `skills/` folder (`main` uses `~/.openclaw/workspace`, the others `~/.openclaw/workspace-<agent>`).

To show a reaction on the user's message while the agent works, also set these in `openclaw.json`:

```json
"messages": {
  "ackReaction": "👀",
  "ackReactionScope": "direct",
  "statusReactions": { "enabled": true }
}
```

Restart the gateway after changing the config or rebuilding the server.

## Testing on WhatsApp

Send `/new` before each test so the agent starts fresh.

| Scenario | Example message |
| --- | --- |
| Filter search | `Find homes for sale in Irvine under $1.5m` |
| Follow-up | `Only show the ones with a pool` |
| Semantic search | `Find me a quiet family home near good schools in Irvine` |
| Market statistics | `What are home prices doing in Irvine?` |
| Mixed | `Find condos for sale in Irvine and what is the median price in Irvine?` |
| Recommendation | `Show me homes similar to 44 Fallbrook in Irvine` |
| Knowledge (RAG) | `What does days on market mean?` |
| Email | `Draft an email to test@example.com with the Irvine condos under $1m`, then `approve` |

To see which tools an agent used:

```
openclaw sessions tail --agent main --tail 100
```

Replace `main` with `property-search`, `market-statistics`, `recommendation` or `knowledge` to check a specialist agent.

## Known limitations

- Intent classification and filter parsing are rule-based, so unusual wording can be misrouted. For example, the city must follow "in".
- Only part of the active listings table has embeddings, so semantic search and recommendations can't return every listing.
- `recommendation_engine` checks candidates one query at a time and can take several minutes.
- Market statistics use monthly averages; no tool calculates a true median.
- Replies can take from 20 seconds to 5 minutes, because each one runs one or more agents.

## Project structure

```
housing_db_mcp/              TypeScript MCP server (router, search, session memory, email)
  src/database_query.ts      MCP tools, database queries, orchestrate(), WhatsApp and email layer
  src/housing-intent.ts      Rule-based intent classifier
  src/openclaw-agents.ts     Calls the specialist agents through the OpenClaw CLI
  sessions.json              Session memory per user (created at runtime, not committed)
python_mcp_server/           Python MCP server (market trends, vector search, recommendations, RAG)
  server.py                  MCP tools
  helpers/embeddings_builder.py   Builds the embeddings table
  helpers/build_index.py     Builds the RAG index from helpers/rag_docs
  helpers/housing_index.json RAG index (chunks + embeddings)
  helpers/rag_docs/          Reference PDFs for the knowledge agent
docs/                        Architecture diagram, data notes and the Week 1 WhatsApp docs
openclaw_skills/             Copies of the OpenClaw agent skills, one folder per agent
```

## MCP tools

| Tool | Server | What it does |
| --- | --- | --- |
| `orchestration` | housing_db_mcp | Routes a housing question to the right agents and returns one answer |
| `whatsapp_message` | housing_db_mcp | Same as `orchestration`, with the reply formatted for WhatsApp |
| `get_housing_information` | housing_db_mcp | Active listings matching parsed filters, plus sold comps for the city |
| `get_listings_by_id` | housing_db_mcp | Listing details for a list of listing IDs |
| `session_memory` | housing_db_mcp | Creates or updates a user's saved search filters |
| `draft_email` / `send_email` | housing_db_mcp | Drafts an email, then sends it after approval (simulated without a Gmail login) |
| `get_price_trend` | python_mcp_server | Monthly sold-price and days-on-market averages for a city |
| `vector_embedding_search` | python_mcp_server | Listing IDs most similar to a text description |
| `recommendation_engine` | python_mcp_server | Listings similar to a given listing, checked against recent comps |
| `search_housing_knowledge` | python_mcp_server | Top passages from the reference PDFs |
