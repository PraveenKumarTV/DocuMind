# DocuMind

DocuMind is a document RAG assistant using Gemini for embeddings and answers, and Qdrant Cloud for persistent vector search.

## Live Link
https://documind-9m19.onrender.com/

## Architecture

```mermaid
flowchart LR
  Upload[PDF, Office, CSV or image upload] --> Detect[Detect file type]
  Detect --> Extract[Native PDF or Office text extraction]
  Detect --> OCR[OCR.space for images and scanned PDFs]
  Extract --> Chunk[Structure-aware contextual chunks]
  OCR --> Chunk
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
- Multer, pdf-parse, and officeparser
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

## OCR.space Setup

Get an OCR.space API key from [OCR.space](https://ocr.space/ocrapi) and set it as `OCR_SPACE_API_KEY` in the server `.env` file. Do not expose it in frontend configuration.

## Environment

```text
PORT=5000
GEMINI_API_KEY=
GEMINI_GENERATION_MODEL=gemini-flash-lite-latest
GEMINI_EMBEDDING_MODEL=gemini-embedding-001
OCR_SPACE_API_KEY=
OCR_SPACE_LANGUAGE=eng
OCR_SPACE_ENGINE=2
OCR_SPACE_TIMEOUT_MS=60000
OCR_SPACE_MAX_FILE_MB=1
OCR_SPACE_CONCURRENCY=1
OCR_SPACE_ENDPOINT=https://api.ocr.space/parse/image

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
MAX_EXTRACTED_TEXT_CHARS=1000000
OFFICE_MAX_UNCOMPRESSED_MB=100
OFFICE_MAX_ZIP_ENTRIES=2000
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

Each browser tab has a DocuMind session ID. The frontend sends it in the `X-Documind-Session` header for document and chat requests. The backend lists and resolves only completed documents uploaded under that session, then filters Qdrant retrieval to those document IDs (and to the selected subset, when selected). Results are also checked against the allowed IDs before being sent to Gemini, so older vectors stored in Qdrant are not used as answer context.

Chunking prefers headings, exam labels, paragraph breaks, and sentence boundaries. Each point stores clean raw chunk text and its nearest section title; the embedding input also contains a compact filename/section/page header. IDs remain deterministic for idempotent re-indexing.

Each query uses dense cosine retrieval plus a lightweight in-memory BM25 ranking over Qdrant payloads, merged with Reciprocal Rank Fusion (RRF). The collection remains a single-vector collection; no collection is deleted, recreated, or migrated. `documentIds` filters are applied to both branches and checked again locally before results are used. A wider candidate pool is optionally reranked by one fast structured Gemini scoring request before selecting `TOP_K` chunks. Reranking failures fall back to hybrid order. Exam-label queries receive deterministic variants; complex comparisons can additionally use one fast Gemini query-expansion request. Both features use the existing Gemini client and embedding rate limiter.

Document selection restricts which uploaded sources can be retrieved and cited; it does not prevent answering from general knowledge. If documents contain only the question or lack relevant details, DocuMind can still answer where possible, labels that explanation as general knowledge, and returns no unsupported document citation.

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

- `POST /api/documents/upload` (PDF, DOCX/ODT, XLSX/ODS/CSV, PPTX/ODP, JPG/JPEG, PNG, BMP, TIFF, GIF)
- `POST /api/documents/:id/retry-ocr` (retry a failed image scan)
- `GET /api/documents/:id/preview` (session-scoped uploaded-image preview)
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

`npm test` runs offline with mocked Gemini/Qdrant behavior and includes a 12-question evaluation fixture covering factual, exact-keyword, exam-label, comparison, and unanswerable cases. It reports retrieval metrics (Recall@K/MRR) separately from answer relevance, verifies that missing document evidence can receive a general-knowledge answer, and checks that no unsupported citations are returned. Set `RUN_LIVE_EVAL=true` with a `RAG_EVAL_LIVE_CASES` JSON array to run opted-in live cases; each case supplies `question`, `documentIds`, `expectedDocumentId`, optional `expectedPageNumber`, and optional `answerTerms`. The Qdrant connectivity test is skipped unless credentials are configured and performs a read-only status check.

## Common Qdrant Errors

- Missing credentials: set `QDRANT_URL` and `QDRANT_API_KEY`.
- Invalid API key: create a valid cluster API key and restart the server.
- Wrong endpoint: use the cluster HTTPS URL without `/localhost` or `/6333`.
- Dimension mismatch: keep the configured embedding model or migrate existing vectors deliberately.
- Network timeout: verify network access and the cluster status.
- Collection unavailable: verify cluster permissions and collection name.

## Supported uploads, Office extraction, and privacy

DocuMind accepts PDF, DOCX/ODT Word documents, XLSX/ODS/CSV spreadsheets, PPTX/ODP presentations, and JPG/JPEG, PNG, BMP, TIFF, and GIF images. Text files from supported formats are sent through the existing chunking, Gemini embedding, and Qdrant indexing pipeline, so they can be selected and queried like PDFs. DOCX/XLSX/PPTX and OpenDocument files are parsed by `officeparser`; CSV is read as UTF-8. Legacy binary DOC/XLS/PPT, macro-enabled Office formats, and WEBP are not supported. Save legacy files to a supported modern format first.

The upload limit is controlled by `MAX_UPLOAD_MB` (default 10 MB). Office archives are checked before parsing, with `OFFICE_MAX_UNCOMPRESSED_MB` (default 100 MB) and `OFFICE_MAX_ZIP_ENTRIES` (default 2,000) bounds. Extracted text is limited by `MAX_EXTRACTED_TEXT_CHARS` (default 1,000,000 characters). These limits help prevent excessive memory use on malformed or unusually large documents.

Image uploads use OCR.space from the backend; the OCR API key is never sent to the browser. Add `OCR_SPACE_API_KEY` to the server `.env` file. The default language is `eng`, and OCR.space Engine 2 is used by default. Configure `OCR_SPACE_LANGUAGE`, `OCR_SPACE_ENGINE`, `OCR_SPACE_TIMEOUT_MS`, `OCR_SPACE_MAX_FILE_MB`, `OCR_SPACE_CONCURRENCY`, or `OCR_SPACE_ENDPOINT` as needed. OCR requests are serialized by default to respect provider limits. The default OCR size limit of 1 MB matches OCR.space's free-tier file limit; check your OCR.space plan before raising it. OCR.space currently documents JPG/JPEG, PNG, BMP, TIFF, and GIF support; WEBP is rejected with a clear message. The free plan also has a PDF page limit and request quota, so larger scanned PDFs or high-volume use may require another plan.

Supported image uploads are OCRed and their text is indexed into the existing document search pipeline. PDFs retain native text extraction; when a PDF contains pages with no selectable text, it is sent to OCR.space once and OCR text is merged only into those pages, avoiding duplicate indexed text. OCR plan size/page limits apply, and OCR failure on a mixed PDF does not discard its native text. OCR text is also sent to the configured Gemini model to extract structured fields; fields not present are returned as “Not found” or an empty list. Uploaded image files and extracted OCR text are kept server-side for preview/retry and document results for the current in-memory session. Image/document contents sent to OCR.space and Gemini are handled by those providers under their respective terms and privacy policies; avoid uploading content unless that processing is acceptable.

## Limitations

- Conversation history and application document metadata are in memory.
- Authentication and persistent application metadata are not included.
