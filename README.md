# DocuMind

DocuMind is a PDF RAG assistant using Gemini for embeddings and answers, and Qdrant Cloud for persistent vector search.

## Live Link
https://documind-9m19.onrender.com/

## Architecture

```mermaid
flowchart LR
  PDF[PDF upload] --> Extract[Extract text]
  Extract --> Chunk[Structure-aware contextual chunks]
  Chunk --> Embed[Gemini embeddings]
  Embed --> Qdrant[(Qdrant Cloud collection)]
  Question[User question] --> Expand[Deterministic labels and optional query expansion]
  Expand --> QEmbed[Gemini embeddings]
  QEmbed --> Search[Dense and BM25 keyword retrieval]
  Qdrant --> Search
  Search --> RRF[Reciprocal Rank Fusion]
  RRF --> Rerank[Gemini relevance reranking]
  Rerank --> Context[Top-K evidence chunks]
  Context --> Gemini[Gemini Flash]
  Gemini --> Answer[Answer and sources]
```

## Technology

- Node.js and Express.js
- CommonJS JavaScript
- Google Gemini SDK
- `@qdrant/js-client-rest`
- Qdrant Cloud
- Multer and pdf-parse
- HTML, CSS, and vanilla JavaScript

## Qdrant Cloud Setup

1. Create a Qdrant Cloud cluster.
2. Copy the HTTPS cluster URL, for example `https://example-region.cloud.qdrant.io`.
3. Create or copy a cluster API key.
4. Copy `.env.example` to `.env`.
5. Configure:

```text
QDRANT_URL=https://your-cluster.example.cloud.qdrant.io
QDRANT_API_KEY=your_qdrant_api_key
QDRANT_COLLECTION=documind_documents
```

The Node.js backend sends credentials directly to Qdrant. Never place Qdrant credentials in frontend JavaScript or commit `.env`.

No local Qdrant container or Docker service is required.

## Gemini Setup

```text
GEMINI_API_KEY=your_gemini_api_key
GEMINI_GENERATION_MODEL=gemini-flash-lite-latest
GEMINI_EMBEDDING_MODEL=gemini-embedding-001
```

## Environment

```text
PORT=5000
GEMINI_API_KEY=
GEMINI_GENERATION_MODEL=gemini-flash-lite-latest
GEMINI_EMBEDDING_MODEL=gemini-embedding-001

QDRANT_URL=
QDRANT_API_KEY=
QDRANT_COLLECTION=documind_documents

CHUNK_SIZE=1000
CHUNK_OVERLAP=200
TOP_K=5
RAG_MIN_SCORE=0.25
RERANK_CANDIDATES=15
ENABLE_RERANK=true
ENABLE_QUERY_EXPANSION=true
KEYWORD_SCAN_LIMIT=10000
CHAT_HISTORY_WINDOW=12
MAX_UPLOAD_MB=10
RATE_LIMIT_WINDOW_MS=900000
RATE_LIMIT_MAX=100
```

## Qdrant Collections and Vectors

DocuMind initializes `documind_documents` only when needed. Each document chunk is upserted as a point with:

- UUID point ID derived from document ID and chunk index
- Gemini embedding vector
- `documentId` payload
- `filename` payload
- `text` payload
- `sectionTitle` payload
- `chunkIndex` payload
- `pageNumber` payload
- `uploadTimestamp` payload

The collection uses Cosine distance. Its vector dimension is obtained from the actual Gemini embeddings and is compared with existing collection configuration. A mismatch is reported without deleting or recreating the collection.

## Search and Document Filtering

Each browser tab has a DocuMind session ID. The frontend sends it in the `X-Documind-Session` header for document and chat requests. The backend lists and resolves only completed PDFs uploaded under that session, then filters Qdrant retrieval to those document IDs (and to the selected subset, when selected). Results are also checked against the allowed IDs before being sent to Gemini, so older vectors stored in Qdrant are not used as answer context.

Chunking prefers headings, exam labels, paragraph breaks, and sentence boundaries. Each point stores clean raw chunk text and its nearest section title; the embedding input also contains a compact filename/section/page header. IDs remain deterministic for idempotent re-indexing.

Each query uses dense cosine retrieval plus a lightweight in-memory BM25 ranking over Qdrant payloads, merged with Reciprocal Rank Fusion (RRF). The collection remains a single-vector collection; no collection is deleted, recreated, or migrated. `documentIds` filters are applied to both branches and checked again locally before results are used. A wider candidate pool is optionally reranked by one fast structured Gemini scoring request before selecting `TOP_K` chunks. Reranking failures fall back to hybrid order. Exam-label queries receive deterministic variants; complex comparisons can additionally use one fast Gemini query-expansion request. Both features use the existing Gemini client and embedding rate limiter.

`ENABLE_RERANK` and `ENABLE_QUERY_EXPANSION` default to `true`; set either to `false` to disable it. `RERANK_CANDIDATES` defaults to 15 and `TOP_K` remains the final context count (default 5). `KEYWORD_SCAN_LIMIT` caps the number of Qdrant payloads scanned for BM25 per search (default 10,000). Existing `RAG_MIN_SCORE` behavior remains available for semantic-score filtering.

## Install and Run

```bash
npm install
cp .env.example .env
npm start
```

Open `http://localhost:5000`.

Development mode:

```bash
npm run dev
```

Docker is not required for Qdrant Cloud.

## API

- `POST /api/documents/upload`
- `GET /api/documents`
- `GET /api/documents/:id`
- `DELETE /api/documents/:id`
- `POST /api/chat`
- `GET /api/chat/:conversationId`
- `GET /api/health`

## Tests

```bash
npm test
npm run test:qdrant
```

`npm test` runs offline with mocked Gemini/Qdrant behavior and includes a 12-question evaluation fixture covering factual, exact-keyword, exam-label, comparison, and unanswerable cases. It reports retrieval metrics (Recall@K/MRR) separately from answer relevance and validates strict selected-document refusal behavior. Set `RUN_LIVE_EVAL=true` with a `RAG_EVAL_LIVE_CASES` JSON array to run opted-in live cases; each case supplies `question`, `documentIds`, `expectedDocumentId`, optional `expectedPageNumber`, and optional `answerTerms`. The Qdrant connectivity test is skipped unless credentials are configured and performs a read-only status check.

## Common Qdrant Errors

- Missing credentials: set `QDRANT_URL` and `QDRANT_API_KEY`.
- Invalid API key: create a valid cluster API key and restart the server.
- Wrong endpoint: use the cluster HTTPS URL without `/localhost` or `/6333`.
- Dimension mismatch: keep the configured embedding model or migrate existing vectors deliberately.
- Network timeout: verify network access and the cluster status.
- Collection unavailable: verify cluster permissions and collection name.

## Limitations

- Conversation history and application document metadata are in memory.
- OCR is not included.
- Authentication and persistent application metadata are not included.
