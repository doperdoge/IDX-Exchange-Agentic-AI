import json
from pathlib import Path

from pypdf import PdfReader
from rag_utils import index_documents

BASE_DIR = Path(__file__).resolve().parent
INDEX_PATH = BASE_DIR / "housing_index.json"


def main():
    docs = []
    for path in sorted((BASE_DIR / "rag_docs").glob("*.pdf")):
        print(f"Reading {path.name}", flush=True)
        for page_num, page in enumerate(PdfReader(path).pages, start=1):
            text = (page.extract_text() or "").strip()
            if text:
                docs.append({
                    "title": f"{path.stem}, page {page_num}",
                    "content": text,
                })

    if not docs:
        raise ValueError("No extractable PDF text found in housing_docs")

    print(f"Generating embeddings for {len(docs)} pages...", flush=True)
    index = index_documents(docs)
    for chunk in index:
        chunk["embedding"] = list(map(float, chunk["embedding"]))

    temp_path = INDEX_PATH.with_suffix(".tmp")
    temp_path.write_text(json.dumps(index), encoding="utf-8")
    temp_path.replace(INDEX_PATH)
    print(f"Saved {len(index)} chunks to {INDEX_PATH.name}")


if __name__ == "__main__":
    main()
