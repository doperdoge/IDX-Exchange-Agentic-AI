export type HousingIntent = "search" | "market" | "recommend" | "knowledge" | "mixed";

// Rule-based routing. Order matters: a trend or definition can mention homes
// without asking for individual listings.
export function classifyIntent(query: string): HousingIntent {
  const text = query.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
  const property = /\b(homes?|houses?|apartments?|condos?|townhouses?|rentals?|properties|property|listings?|places?)\b/;
  const definition = /\b(what (?:is|are)|what does|define|explain|how (?:does|do))\b/;
  const marketMetric = /\b(median|average|typical)\b.{0,32}\b(price|cost|rent|value|days|rates?)s?\b|\b(price|rent|market|housing) trends?\b|\b(days on market|housing inventory|market statistics|market stats|sales volume|months of supply|market conditions)\b/;
  const marketMovement = /\b(prices?|rents?|values?|housing market|real estate market)\b.{0,45}\b(rising|falling|up|down|increased?|decreased?|changed?|doing|trending|last year|last month)\b/;
  const marketQuestion = /\b(how (?:is|was)|how's) (?:the )?(?:housing |real estate )?market\b|\bhow much (?:do|does) .{0,45}\b(cost|rent for|sell for)\b/;

  const asksForSearch = text.split(/\b(?:and|also|then)\b|[;?!]/).some(part =>
    property.test(part) && /\b(find|search|show|list|looking for|available|for sale|for rent)\b/.test(part)
    && !(marketMetric.test(part) || marketMovement.test(part))
  );
  const asksForMarket = marketMetric.test(text) || marketMovement.test(text) || marketQuestion.test(text);
  const asksForDefinition = definition.test(text) &&
    (/\b(mean|means|meaning|calculated|work|works)\b/.test(text) ||
     (!/\b(in|for|near|currently|today|last|this|now)\b/.test(text) && !marketMovement.test(text)));

  if (asksForSearch && asksForMarket && !asksForDefinition) return "mixed";
  if (asksForDefinition) return "knowledge";
  if (/\b(similar to|comparable to|more like|alternatives to)\b|\b(like|similar) (?:this|that|listing)\b/.test(text)) return "recommend";
  if (asksForMarket) return "market";
  if (asksForSearch || (property.test(text) && /\b(under|below|near|in|bedrooms?|beds?)\b/.test(text))) return "search";
  return "knowledge";
}

export function formatCombinedResponse(listings: string, stats: string): string {
  return [
    "## Property listings",
    listings.trim() || "The property-search agent returned no response.",
    "## Market statistics",
    stats.trim() || "The market-statistics agent returned no response.",
  ].join("\n\n");
}
