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

# Engine Initialization ------------------------------------------------------------------------------------------------------------------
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

# Get price trend tool --------------------------------------------------------------------------------------------------------------------------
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

# Vector embedding search tool ---------------------------------------------------------------------------------------------------------------------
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

# Recommendation Engine

# Starts the server ------------------------------------------------------------------------------------------------------------------------------------
if __name__ == "__main__":
    mcp.run(transport="stdio")