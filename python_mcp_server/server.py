import os
import sys
import logging 
import pandas as pd
import mysql.connector
import numpy as np
import json
import traceback
from sqlalchemy import create_engine, URL, text, JSON
from dotenv import load_dotenv
from google import genai
from mcp.server import MCPServer
from sklearn.metrics.pairwise import cosine_similarity

mcp = MCPServer("Python Server")

load_dotenv()

# Error logger
logging.basicConfig(stream=sys.stderr, level=logging.INFO)
logger = logging.getLogger(__name__)

#####################################################################################################################################################
# Engine Initialization ------------------------------------------------------------------------------------------------------------------
#####################################################################################################################################################
engine = create_engine(
    URL.create(
        "mysql+mysqlconnector",
        username = os.environ["MYSQL_USER"],
        password = os.environ["MYSQL_PASSWORD"],
        host = os.environ["MYSQL_HOST"],
        port = int(os.environ["MYSQL_PORT"]),
        database = os.environ["MYSQL_DATABASE"]
    )
)

##############################################################################################################################################################
# Get price trend tool --------------------------------------------------------------------------------------------------------------------------
###################################################################################################################################################################
@mcp.tool()
def get_price_trend(city: str, months: int = 24):
    try:
        query = """
            SELECT
                DATE_FORMAT(CloseDate, "%Y-%m") AS month,
                COUNT(*)                        AS sales,
                ROUND(AVG(ClosePrice), 0)       AS avg_price,
                ROUND(AVG(DaysOnMarket), 1)     AS avg_dom
            FROM california_sold
            WHERE City = %s
            AND PropertyType = "Residential"
            AND CloseDate >= DATE_SUB(CURDATE(), INTERVAL %s MONTH)
            GROUP BY DATE_FORMAT(CloseDate, "%Y-%m")
            ORDER BY month
        """
        df = pd.read_sql(query, engine, params=(city, months))
        df["price_change_pct"] = df["avg_price"].pct_change() * 100
        return json.loads(df.to_json(orient='records', date_format='iso'))
    except Exception as exc:
        logger.exception("get_price_trend failed")
        return {
            "error_type": type(exc).__name__,
            "error": str(exc),
        }
    
##################################################################################################################################################################
# Vector embedding search tool ---------------------------------------------------------------------------------------------------------------------
##################################################################################################################################################################
client = genai.Client()

def get_embedding(text: str, model="gemini-embedding-001") -> list[float]:
    text = text.replace("\n", " ").strip()[:8000]  # max token safety
    response = client.models.embed_content(model=model, contents=text)
    return response.embeddings[0].values

def find_similar_listings(
    query: str,
    listing_embeddings: list[tuple[str, list[float]]],
    top_k: int = 5
) -> list[str]:
    """Return top_k listing IDs most similar to the query."""
    query_vec = np.array(get_embedding(query)).reshape(1, -1)
    scores = []
    for listing_id, emb in listing_embeddings:
        sim = cosine_similarity(query_vec, np.array(emb).reshape(1, -1))[0][0]
        scores.append((listing_id, float(sim)))
    scores.sort(key=lambda x: x[1], reverse=True)
    return [lid for lid, _ in scores[:top_k]]

@mcp.tool()
def vector_embedding_search(query, top_k):
    try:
        with engine.connect() as connection:
            result = connection.execution_options(stream_results=True).execute(text("SELECT source_id, embedding from row_embeddings").columns(embedding=JSON()))

            embeddings = [
                (str(row.source_id), row.embedding)
                for row in result
            ]

        return find_similar_listings(query, embeddings, int(top_k))
    except Exception as exc:
        logger.exception("vector_embedding_search failed")
        return {
            "error_type": type(exc).__name__,
            "error": str(exc),
            "traceback": traceback.format_exc(),
        }
    
#######################################################################################################################################################################################
# Recommendation Engine -----------------------------------------------------------------------------------------------------------------------------------------------------
#######################################################################################################################################################################################
def calculate_similarity_score(
        target: dict,
        candidate: dict,
        target_emb: list[float],
        candidate_emb: list[float]
    ) -> float:
    score = 0.0
    # Structured similarity (60% of total score)
    if target["L_SystemPrice"] != None and candidate["L_SystemPrice"] != None:
        price_diff = abs(target["L_SystemPrice"] - candidate["L_SystemPrice"])
        if price_diff < 50_000:   score += 20
        elif price_diff < 150_000: score += 12
        elif price_diff < 300_000: score += 5
    if target["L_Keyword2"] == candidate["L_Keyword2"]:       score += 15
    if target["L_City"]     == candidate["L_City"]:           score += 15
    if target["LM_Int2_3"] != None and candidate["LM_Int2_3"] != None:
        sqft_diff = abs(target["LM_Int2_3"] - candidate["LM_Int2_3"])
        if sqft_diff < 300:  score += 10
        elif sqft_diff < 700: score += 5
    # Semantic similarity (40% of total score)
    sem_sim = cosine_similarity(
        np.array(target_emb).reshape(1,-1),
        np.array(candidate_emb).reshape(1,-1)
    )[0][0]
    score += sem_sim * 40
    return round(score, 2)

# Check if recommended price is supported by recent comps
def validate_with_comps(city: str, sqft: int, price: int) -> dict:
    sql = """
        SELECT
          AVG(ClosePrice / NULLIF(LivingArea,0)) AS avg_ppsf,
          COUNT(*) AS comp_count
        FROM california_sold
        WHERE City = %s AND PropertyType = 'Residential'
          AND LivingArea BETWEEN %s AND %s
          AND CloseDate >= DATE_SUB(CURDATE(), INTERVAL 6 MONTH)
    """
    with engine.connect() as connection:
        cursor = connection.exec_driver_sql(sql, (city, sqft * 0.8, sqft * 1.2))
        result = [dict(row) for row in cursor.mappings()]

    avg_ppsf = result[0]["avg_ppsf"] or 0
    comp_price = avg_ppsf * sqft
    return {
        "comp_price":  round(comp_price),
        "list_price":  price,
        "comp_count":  result[0]["comp_count"],
        "delta_pct":   round((price - comp_price) / comp_price * 100, 1)
    }

@mcp.tool()
def recommendation_engine(listing: str) -> dict:
    try:
        listing = str(listing)
        best_matches = {}

        # Select listing details for one :source_id.
        listing_query = text("SELECT * FROM rets_property WHERE L_ListingID = :source_id LIMIT 1")

        # Select the embedding for one :source_id.
        target_embedding_query = text("SELECT embedding FROM row_embeddings WHERE source_id = :source_id LIMIT 1").columns(
            embedding=JSON()
        )

        # Select source_id and embedding for all candidates.
        candidates_query = text("SELECT source_id, embedding from row_embeddings").columns(
            embedding=JSON()
        )

        with engine.connect() as connection:
            params = {"source_id": listing}

            target_row = connection.execute(
                listing_query, params
            ).mappings().one_or_none()
            if target_row is None:
                raise ValueError(f"No listing found for {listing!r}")
            target_map = dict(target_row)

            embedding_row = connection.execute(
                target_embedding_query, params
            ).mappings().one_or_none()
            if embedding_row is None or embedding_row["embedding"] is None:
                raise ValueError(f"No embedding found for {listing!r}")
            target_embedding = embedding_row["embedding"]

            embeddings = [
                (str(row["source_id"]), row["embedding"])
                for row in connection.execute(candidates_query).mappings()
            ]

            for candidate_id, candidate_embedding in embeddings:
                if candidate_id == listing or candidate_embedding is None:
                    continue

                candidate_row = connection.execute(
                    listing_query, {"source_id": candidate_id}
                ).mappings().one_or_none()
                if candidate_row is None:
                    continue

                score = calculate_similarity_score(
                    target=target_map,
                    candidate=dict(candidate_row),
                    target_emb=target_embedding,
                    candidate_emb=candidate_embedding,
                )

                if score >= 70:
                    best_matches[candidate_id] = score

        if best_matches:
            validation = validate_with_comps(
                target_map["L_City"],
                target_map["LM_Int2_3"],
                target_map["L_SystemPrice"],
            )
            return {candidate_id: validation for candidate_id in best_matches}

        return best_matches

    except Exception as exc:
        logger.exception("recommendation_engine failed")
        return {
            "error_type": type(exc).__name__,
            "error": str(exc),
            "traceback": traceback.format_exc(),
        }

##########################################################################################################################################################################################################################
# RAG --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
##########################################################################################################################################################################################################################
# 1. Chunk documents
def chunk_text(text: str, chunk_size=600, overlap=100) -> list[str]:
    chunks, start = [], 0
    while start < len(text):
        end = min(start + chunk_size, len(text))
        chunks.append(text[start:end])
        start += chunk_size - overlap
    return chunks

# 2. Index chunks
def index_documents(docs: list[dict]) -> list[dict]:
    indexed = []
    for doc in docs:
        for chunk in chunk_text(doc["content"]):
            indexed.append({
                "source": doc["title"],
                "chunk":  chunk,
                "embedding": get_embedding(chunk)
            })
    return indexed

# 3. Retrieve relevant chunks for a query
def retrieve(query: str, index: list[dict], top_k=4) -> list[dict]:
    q_emb = np.array(get_embedding(query)).reshape(1,-1)
    scored = [
        (doc, cosine_similarity(q_emb, np.array(doc["embedding"]).reshape(1,-1))[0][0])
        for doc in index
    ]
    scored.sort(key=lambda x: x[1], reverse=True)
    return [doc for doc, _ in scored[:top_k]]

# 4. Generate grounded answer
def rag_answer(query: str, index: list[dict]) -> str:
    chunks = retrieve(query, index)
    context = "\n\n".join(c["chunk"] for c in chunks)
    prompt = f"Answer using only the context below:\n\n{context}\n\nQuestion: {query}"
    resp = client.chat.completions.create(
        model="gpt-4o-mini",
        messages=[{"role": "user", "content": prompt}]
    )
    return resp.choices[0].message.content

#generate the docs from the rag docs
import json
from pathlib import Path

index_path = Path(__file__).resolve().parent / "helpers" / "housing_index.json"
housing_index = json.loads(index_path.read_text(encoding="utf-8"))

@mcp.tool()
def search_housing_knowledge(query: str) -> dict:
    """Search housing reference documents for definitions and explanations."""
    matches = retrieve(query, housing_index)
    return {
        "passages": [
            {"source": match["source"], "text": match["chunk"]}
            for match in matches
        ]
    }

#################################################################################################################################################################
# Starts the server ------------------------------------------------------------------------------------------------------------------------------------
#################################################################################################################################################################
if __name__ == "__main__":
    mcp.run(transport="stdio")