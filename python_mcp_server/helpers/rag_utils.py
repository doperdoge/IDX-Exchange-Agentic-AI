from dotenv import load_dotenv
from google import genai
import os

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

load_dotenv()
client = genai.Client()

def get_embedding(text: str, model="gemini-embedding-001") -> list[float]:
    text = text.replace("\n", " ").strip()[:8000]  # max token safety
    response = client.models.embed_content(model=model, contents=text)
    return response.embeddings[0].values