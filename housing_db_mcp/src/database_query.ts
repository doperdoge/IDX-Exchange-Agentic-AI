import "dotenv/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import mysql from "mysql2/promise";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  searchAgent,
  marketAgent,
  recommendationAgent,
  knowledgeAgent,
  runOpenClaw,
} from "./openclaw-agents.js";
import { classifyIntent, formatCombinedResponse } from "./housing-intent.js";

const pool = mysql.createPool({
    host:     process.env.MYSQL_HOST,
    port:     Number(process.env.MYSQL_PORT),
    user:     process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    database: process.env.MYSQL_DATABASE,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
});

const server = new McpServer({
    name: "housing_db",
    version: "1.0.0"
})

server.registerTool(
    "get_housing_information",
    {
        description: "Find housing information for a query",
        //Verifies there is an object to look at 
        inputSchema: z.object({
            request: z.string().min(1),
        }),
    },
    async ({request}) => {
        const filters = await parsePropertyQuery(request);
        const active_listing = await searchActiveListings(filters);
        
        if (filters.city){
            const sold_comp = await getSoldComps(filters.city as string);

            return {
                content: [
                    {
                        type: "text",
                        text: JSON.stringify({active_listing, sold_comp}, null, 2),
                    },
                ],
            };
        }
        else{
            return {
                content: [
                    {
                        type: "text",
                        text: JSON.stringify({active_listing}),
                    },
                ],
            };
        }
    }
)

server.registerTool(
    "get_listings_by_id",
    {
        description: "Get listing details for listing IDs, for example the IDs returned by vector_embedding_search. " +
            "Pass a city to keep only listings in that city",
        inputSchema: z.object({
            ids: z.array(z.string().min(1)).min(1).max(200),
            city: z.string().min(1).optional(),
        }),
    },
    async ({ids, city}) => {
        const listings = await getListingsById(ids, city);
        return {
            content: [{ type: "text", text: JSON.stringify({listings}, null, 2) }],
        };
    }
)

server.registerTool(
    "session_memory",
    {
        description: "Maintain session information and ask follow ups on missing information. " +
            "Leave out userId for a new user and one is generated; pass the returned userId on later calls",
        inputSchema: z.object({
            request: z.string().min(1),
            userId: z.string().min(1).optional(),
        }),
    },
    async ({request, userId}) => {
        // New user: generate an id (or use the one given, e.g. a WhatsApp number) and save it
        const isNewUser = !userId || !hasSession(userId);
        const id = isNewUser ? createSession(userId) : userId!;

        // Only save the details the user mentioned, so earlier answers are kept
        const filters = await parsePropertyQuery(request);
        const entry: Partial<UserSession> = {};
        if (filters.city != null)     entry.city = filters.city;
        if (filters.maxPrice != null) entry.maxPrice = filters.maxPrice;
        if (filters.beds != null)     entry.beds = filters.beds;
        if (filters.baths != null)    entry.baths = filters.baths;
        if (filters.type != null)     entry.type = filters.type;
        if (filters.pool != null)     entry.pool = filters.pool;

        updateSession(id, entry);
        const curr_session = getSession(id);

        // Details still needed before searching, so the agent can ask follow ups
        const missing = (["city", "maxPrice", "beds", "baths", "type"] as const)
            .filter(key => curr_session[key] == null);

        return {
            content: [
                {
                    type: "text",
                    text: JSON.stringify({userId: id, isNewUser, curr_session, missing})
                }
            ]
        }
    }
)

server.registerTool(
  "orchestration",
  {
    description: "Direct queries to the proper agents",
    inputSchema: z.object({
      request: z.string().min(1),
      userId: z.string().min(1),
    }),
  },
  async ({ request, userId }) => {
    try {
        const results = await orchestrate(request, userId);

        return {
            content: [{ type: "text", text: results.response }],
        };
    } catch (error) {
        console.error("Orchestration failed:", error);

        return {
            isError: true,
            content: [
                { type: "text", text: `Orchestration failed: ${error instanceof Error ? error.message : error}` },
            ],
        };
    }
    }
);

server.registerTool(
    "whatsapp_message",
    {
        description: "Answer a user's WhatsApp message. Returns the reply already formatted for WhatsApp; send it to the user exactly as returned",
        inputSchema: z.object({
            message: z.string().min(1),
            userId: z.string().min(1), // WhatsApp number, e.g. +15555550123
        }),
    },
    async ({message, userId}) => {
        const reply = await onWhatsAppMessage(message, userId);
        return {
            content: [{ type: "text", text: reply }],
        };
    }
)

server.registerTool(
    "draft_email",
    {
        description: "Draft an email for the user to review. Show the draft to the user and ask for approval before sending",
        inputSchema: z.object({
            to: z.string().min(1),
            subject: z.string().min(1),
            body: z.string().min(1),
        }),
    },
    async ({to, subject, body}) => {
        const draft = await draftEmail(to, subject, body);
        return {
            content: [{ type: "text", text: JSON.stringify(draft) }],
        };
    }
)

server.registerTool(
    "send_email",
    {
        description: "Send an email draft. Only call this after the user has explicitly approved the draft from draft_email. " +
            "If no email account is set up, the send is simulated and nothing is actually sent",
        inputSchema: z.object({
            to: z.string().min(1),
            subject: z.string().min(1),
            body: z.string().min(1),
        }),
    },
    async ({to, subject, body}) => {
        try {
            const status = await sendApprovedEmail({to, subject, body});
            const text = status === "sent"
                ? `Email sent to ${to}`
                : `SIMULATED: no email account is set up, so nothing was actually sent. ` +
                  `This email would have gone to ${to} with subject "${subject}".`;
            return {
                content: [{ type: "text", text }],
            };
        } catch (error) {
            console.error("Sending email failed:", error);
            return {
                isError: true,
                content: [{ type: "text", text: `Email was not sent: ${error instanceof Error ? error.message : error}` }],
            };
        }
    }
)

// server.registerTool(
//   "orchestration",
//   { description: "Test the MCP connection" },
//   async () => {
//     console.error("Reached orchestration handler");
//     return {
//       content: [{ type: "text", text: "MCP test OK" }],
//     };
//   },
// );
// server.registerTool(
//   "orchestration_probe",
//   { description: "Temporary MCP connection probe" },
//   async () => {
//     console.error("Reached orchestration probe");
//     return {
//       content: [{ type: "text", text: "MCP test OK" }],
//     };
//   },
// );

//___________________________________Handle and Parse User Query____________________________________
export async function query<T>(sql: string, params: any[] = []): Promise<T[]> {
    const [rows] = await pool.execute(sql, params);
    return rows as T[];
}

export async function getCurrentTime() {
    return { currentTime: new Date().toISOString() };
}

export async function handleMessage(message: string) {
    if (message.toLowerCase().includes("time")) {
        return await getCurrentTime();
    }
    return { response: "I could not understand the request." };
}

type PropertyFilters = {
    city:     string | null;
    maxPrice: number | null;
    beds:     number | null;
    baths:    number | null;
    sqft:     number | null;
    type:     string | null;
    pool:     string | null;
    hasView:  string | null;
};

export async function parsePropertyQuery(query: string): Promise<PropertyFilters> {
    const cityMatch   = query.match(/in ([A-Za-z\s]+?)(?:\s+under|\s+with|\s+at|$)/i);
    const priceMatch  = query.match(/under \$?([\d,.]+)(k|m)?/i);
    const bedsMatch   = query.match(/(\d+)[\s-]*(bed|beds|bedroom|bedrooms)/i);
    const bathsMatch  = query.match(/(\d+(?:\.5)?)[\s-]*(bath|baths|bathroom)/i);
    const sqftMatch   = query.match(/(\d+)[\s,]*(sqft|sq ft|square feet)/i);
    const poolMatch   = /pool/i.test(query);
    const viewMatch   = /view/i.test(query);
    const typeMap: Record<string,string> = {
        condo: "Condominium", townhome: "Townhouse",
        "single family": "SingleFamilyResidence", land: "UnimprovedLand"
    };
    const typeKey = Object.keys(typeMap).find(k => query.toLowerCase().includes(k));
    let maxPrice = null;
    if (priceMatch) {
        maxPrice = Number(priceMatch[1].replace(/,/g, ""));
        if (priceMatch[2]?.toLowerCase() === "k") maxPrice *= 1000;
        if (priceMatch[2]?.toLowerCase() === "m") maxPrice *= 1_000_000;
    }
    return {
        city:     cityMatch?.[1]?.trim() || null,
        maxPrice,
        beds:     bedsMatch  ? Number(bedsMatch[1])  : null,
        baths:    bathsMatch ? Number(bathsMatch[1]) : null,
        sqft:     sqftMatch  ? Number(sqftMatch[1])  : null,
        type:     typeKey ? typeMap[typeKey] : null,
        pool:     poolMatch ? "1" : null,   // the database stores yes as "1"
        hasView:  viewMatch  ? "1" : null,
    };
}

export async function searchActiveListings(filters: PropertyFilters, page = 1, limit = 10) {
    const offset = (page - 1) * limit;
    let sql = `
        SELECT
        L_ListingID, L_DisplayId, L_Address, L_City, L_Zip,
        L_SystemPrice AS price, L_Keyword2 AS beds, LM_Dec_3 AS baths,
        LM_Int2_3 AS sqft, L_Type_ AS type, L_Status AS status,
        LMD_MP_Latitude AS lat, LMD_MP_Longitude AS lng,
        YearBuilt, AssociationFee, DaysOnMarket,
        PoolPrivateYN, ViewYN, FireplaceYN, PhotoCount,
        LA1_UserFirstName, LA1_UserLastName, LO1_OrganizationName
        FROM rets_property WHERE L_Status = "Active"
    `;
    const params: any[] = [];
    if (filters.city)     { sql += " AND L_City = ?";           params.push(filters.city); }
    if (filters.maxPrice) { sql += " AND L_SystemPrice <= ?";   params.push(filters.maxPrice); }
    if (filters.beds)     { sql += " AND L_Keyword2 >= ?";      params.push(filters.beds); }
    if (filters.baths)    { sql += " AND LM_Dec_3 >= ?";        params.push(filters.baths); }
    if (filters.sqft)     { sql += " AND LM_Int2_3 >= ?";       params.push(filters.sqft); }
    if (filters.type)     { sql += " AND L_Type_ = ?";          params.push(filters.type); }
    if (filters.pool)     { sql += " AND PoolPrivateYN = ?";    params.push(filters.pool); }
    if (filters.hasView)  { sql += " AND ViewYN = ?";           params.push(filters.hasView); }
    sql += " ORDER BY L_SystemPrice ASC LIMIT ? OFFSET ?";
    params.push(limit, offset); 
    return query<ListingRow>(sql, params);
}

// Look up listings by ID, e.g. the IDs returned by vector_embedding_search, keeping their order
export async function getListingsById(ids: string[], city?: string) {
    let sql = `
        SELECT
        L_ListingID, L_DisplayId, L_Address, L_City, L_Zip,
        L_SystemPrice AS price, L_Keyword2 AS beds, LM_Dec_3 AS baths,
        LM_Int2_3 AS sqft, L_Type_ AS type, L_Status AS status,
        YearBuilt, AssociationFee, DaysOnMarket, PoolPrivateYN, ViewYN
        FROM rets_property WHERE L_ListingID IN (${ids.map(() => "?").join(", ")})
    `;
    const params: any[] = [...ids];
    if (city) { sql += " AND L_City = ?"; params.push(city); }
    const rows = await query<ListingRow>(sql, params);
    return rows.sort((a, b) => ids.indexOf(a.L_ListingID) - ids.indexOf(b.L_ListingID));
}

export async function getSoldComps(city: string, months = 12) {
    const sql = `
        SELECT
        ListingKey, UnparsedAddress, City, CloseDate, ClosePrice,
        OriginalListPrice, ListPrice, DaysOnMarket,
        BedroomsTotal, BathroomsTotalInteger, LivingArea,
        PropertyType, PropertySubType, YearBuilt,
        ListAgentFullName, ListOfficeName, BuyerOfficeName
        FROM california_sold
        WHERE City = ?
        AND CloseDate >= DATE_SUB(CURDATE(), INTERVAL ? MONTH)
        AND PropertyType = "Residential"
        ORDER BY CloseDate DESC
        LIMIT 50
    `;
    return query<SoldRow>(sql, [city, months]);
}


//Types for the sql query
interface ListingRow {
    L_ListingID: string, 
    L_DisplayId: string, 
    L_Address: string, 
    L_City: string, 
    L_Zip: string,
    price: number, 
    beds: number, 
    baths: number,
    sqft: number, 
    type: string, 
    status: string,
    lat: number, 
    lng: number,
    YearBuilt: number, 
    AssociationFee: number, 
    DaysOnMarket: number,
    PoolPrivateYN: string, 
    ViewYN: string, 
    FireplaceYN: string, 
    PhotoCount: number,
    LA1_UserFirstName: string, 
    LA1_UserLastName: string, 
    LO1_OrganizationName:  string
}

interface SoldRow {
    ListingKey: string, 
    UnparsedAddress: string, 
    City: string, 
    CloseDate: string, 
    ClosePrice: number,
    OriginalListPrice: number, 
    ListPrice: number, 
    DaysOnMarket: number,
    BedroomsTotal: number, 
    BathroomsTotalInteger: number, 
    LivingArea: number,
    PropertyType: string, 
    PropertySubType: string, 
    YearBuilt: number,
    ListAgentFullName: string, 
    ListOfficeName: string, 
    BuyerOfficeName: string
}

//______________________________________Session Memory____________________________________
interface UserSession {
  city?: string | null;
  maxPrice?: number | null;
  beds?: number | null;
  baths?: number | null;
  type?: string | null;
  pool?: string | null;
  lastResults?: ListingRow[];
  conversationStep: number;
}

// Sessions are saved to sessions.json in the project folder so they survive a restart
const SESSIONS_FILE = fileURLToPath(new URL("../sessions.json", import.meta.url));

function loadSessions(): Map<string, UserSession> {
  if (!existsSync(SESSIONS_FILE)) return new Map();
  return new Map(Object.entries(JSON.parse(readFileSync(SESSIONS_FILE, "utf8"))));
}

function saveSessions() {
  writeFileSync(SESSIONS_FILE, JSON.stringify(Object.fromEntries(sessions), null, 2));
}

const sessions = loadSessions();

export function hasSession(userId: string): boolean {
  return sessions.has(userId);
}

// Creates a new user with a generated id, or with the given id (e.g. a WhatsApp number)
export function createSession(userId: string = randomUUID()): string {
  sessions.set(userId, { conversationStep: 0 });
  saveSessions();
  return userId;
}

export function getSession(userId: string): UserSession {
  if (!sessions.has(userId)) {
    createSession(userId);
  }
  return sessions.get(userId)!;
}

export function updateSession(userId: string, updates: Partial<UserSession>) {
  const session = getSession(userId);
  sessions.set(userId, { ...session, ...updates, conversationStep: session.conversationStep + 1 });
  saveSessions();
}

export function clearSession(userId: string) {
  sessions.delete(userId);
  saveSessions();
}

//_____________________________________Orchestrator logic______________________________________
// export async function orchestrate(query: string, userId: string) {
//   const intent = await classifyIntent(query);
//   // intent: "search" | "market" | "recommend" | "knowledge" | "mixed"
//   switch (intent) {
//     case "search":
//       return await searchAgent(query, userId);
//     case "market":
//       return await marketAgent(query, userId);
//     case "recommend":
//       const session = getSession(userId);
//       return await recommendationAgent(query, userId);
//     case "knowledge":
//       return await knowledgeAgent(query, userId);
//     case "mixed": {
//       const [listings, stats] = await Promise.all([
//         searchAgent(query, userId),
//         marketAgent(query, userId)
//       ]);
//       return formatCombinedResponse(listings, stats);
//     }
//     default:
//       return { response: "I'm not sure how to help with that. Try asking about properties or market trends." };
//   }
// }

interface AgentResult {
  response: string;
  listings?: ListingRow[];
}

export async function orchestrate(query: string, userId: string): Promise<AgentResult> {
  let intent = classifyIntent(query);
  const filters = await parsePropertyQuery(query);
  const lastSearch = hasSession(userId) ? getSession(userId) : undefined;

  // Follow-ups like "only the ones with a pool" have no words like "find" or "homes", so they
  // are classified as knowledge questions. If the user already searched, treat them as a search.
  if (intent === "knowledge" && lastSearch?.lastResults && Object.values(filters).some(value => value != null)) {
    intent = "search";
  }

  switch (intent) {
    case "search": {
      // A follow-up without a city keeps the filters from the user's last search
      if (!filters.city && lastSearch?.city) {
        filters.city = lastSearch.city;
        filters.maxPrice ??= lastSearch.maxPrice ?? null;
        filters.beds     ??= lastSearch.beds ?? null;
        filters.baths    ??= lastSearch.baths ?? null;
        filters.type     ??= lastSearch.type ?? null;
        filters.pool     ??= lastSearch.pool ?? null;
      }
      // Only look up listings when the user gave a detail besides the city (price, beds, pool, ...).
      // With just a city, or a description like "quiet, near good schools", the query would only
      // return the cheapest listings, so the search agent's own answer is shown instead
      const hasFilters = Object.entries(filters).some(([key, value]) => key !== "city" && value != null);
      const [response, listings] = await Promise.all([
        searchAgent(query, userId),
        hasFilters ? searchActiveListings(filters) : undefined,
      ]);
      // Save this search so the next follow-up can build on it
      if (listings) {
        updateSession(userId, {
          city: filters.city, maxPrice: filters.maxPrice, beds: filters.beds,
          baths: filters.baths, type: filters.type, pool: filters.pool, lastResults: listings,
        });
      }
      return { response, listings };
    }

    case "market":
      return { response: await marketAgent(query, userId) };

    case "recommend":
      return { response: await recommendationAgent(query, userId) };

    case "knowledge":
      return { response: await knowledgeAgent(query, userId) };

    case "mixed": {
      const [listings, stats] = await Promise.all([
        searchAgent(query, userId),
        marketAgent(query, userId),
      ]);
      return { response: formatCombinedResponse(listings, stats) };
    }

    default:
      return {
        response:
          "I'm not sure how to help with that. Try asking about properties or market trends.",
      };
  }
}

//_____________________________________WhatsApp Communication Layer____________________________
// userId is the user's WhatsApp number, e.g. +15555550123
export async function onWhatsAppMessage(message: string, userId: string) {
  // Typing indicator while processing
  await sendTypingIndicator(userId);
  let reply: string;
  try {
    const result = await orchestrate(message, userId);
    reply = formatForWhatsApp(result);
  } catch (err) {
    console.error("Orchestration error:", err);
    reply = "Sorry, I hit an issue. Please try again.";
  }
  // The OpenClaw gateway sends this reply back to the WhatsApp chat
  return reply;
}

// Returns Markdown: the OpenClaw WhatsApp gateway converts it to WhatsApp formatting
// (**bold** -> bold, headings -> bold, tables -> bullet lists) before sending
function formatForWhatsApp(result: AgentResult): string {
  if (result.listings?.length) {
    return result.listings.slice(0,5).map(l =>
      `🏠 **${l.L_Address}, ${l.L_City}**\n` +
      `💰 $${Number(l.price).toLocaleString()} | 🛏 ${Number(l.beds)}bd/${Number(l.baths)}ba | 📐 ${Number(l.sqft).toLocaleString()} sqft\n` +
      `📅 ${l.DaysOnMarket} days on market`
    ).join("\n\n");
  }
  return result.response || "No results found.";
}

// Sends through the WhatsApp account linked to the OpenClaw gateway
export async function sendWhatsAppMessage(to: string, text: string) {
  await runOpenClaw(["message", "send", "--channel", "whatsapp", "--target", to, "--message", text]);
}

// OpenClaw has no command for a typing indicator: the gateway shows "typing..." on its own
// while an agent is running, so here we only log that the message is being processed.
async function sendTypingIndicator(userId: string) {
  console.error(`Processing WhatsApp message from ${userId}`);
}

//____________________________________Email Tool______________________________________________
import nodemailer from "nodemailer";
const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASSWORD },
});

interface EmailDraft {
  to: string;
  subject: string;
  body: string;
}

// STEP 1: Draft — never send without approval
export async function draftEmail(to: string, subject: string, body: string) {
  return { draft: { to, subject, body }, status: "pending_approval" };
}
// STEP 2: Send only after explicit human confirmation
// Returns "simulated" when no email account is set up in .env: nothing is sent, the email is only logged
export async function sendApprovedEmail(draft: EmailDraft): Promise<"sent" | "simulated"> {
  if (!process.env.EMAIL_USER || !process.env.EMAIL_PASSWORD) {
    console.error(`[SIMULATED EMAIL] To: ${draft.to} | Subject: ${draft.subject}\n${draft.body}`);
    return "simulated";
  }
  await transporter.sendMail({
    from: process.env.EMAIL_USER,
    to: draft.to,
    subject: draft.subject,
    html: draft.body.replace(/\n/g, "<br>"),  // keep line breaks from plain-text drafts
  });
  return "sent";
}

//_____________________________________Start Server____________________________________________
async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  console.error("Failed to start MCP server:", error);
  process.exit(1);
});