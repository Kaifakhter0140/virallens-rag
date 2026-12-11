import { Router } from "express";
import multer from "multer";
import { pool } from "../db";
import { AuthRequest, requireAuth } from "../middleware/auth";
import {
  extractDocumentContent,
  embedTexts,
  toPgVector,
} from "../services/gemini";
import { chunkPages } from "../services/chunker";

const router = Router();

// Keep uploads in RAM (max 15 MB) so no orphaned raw files ever linger on disk after delete
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowedMimes = ["application/pdf", "text/plain", "text/markdown"];
    const allowedExt = /\.(pdf|txt|md)$/i.test(file.originalname);
    if (allowedMimes.includes(file.mimetype) || allowedExt) {
      cb(null, true);
    } else {
      cb(new Error("Only PDF, TXT, and Markdown (.md) files are supported."));
    }
  },
});

// Every route in this file requires a logged-in user
router.use(requireAuth);

// GET /api/documents — list ONLY the logged-in user's documents
router.get("/", async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(
      `SELECT
         d.id,
         d.title,
         d.current_version AS "currentVersion",
         d.updated_at AS "updatedAt",
         dv.id AS "activeVersionId",
         dv.filename,
         dv.file_size AS "fileSize",
         dv.summary,
         (SELECT COUNT(*)::int FROM document_chunks dc WHERE dc.version_id = dv.id) AS "chunkCount"
       FROM documents d
       JOIN document_versions dv
         ON dv.document_id = d.id AND dv.is_active = TRUE
       WHERE d.user_id = $1
       ORDER BY d.updated_at DESC`,
      [req.userId]
    );

    res.json({ documents: result.rows });
  } catch (err) {
    console.error("List documents error:", err);
    res.status(500).json({ error: "Failed to load documents." });
  }
});

// POST /api/documents/upload — upload a new document OR replace an existing one with a new version
router.post("/upload", upload.single("file"), async (req: AuthRequest, res) => {
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: "Please attach a PDF, TXT, or MD file." });
    return;
  }

  const userId = req.userId!;
  const explicitDocumentId =
    typeof req.body?.documentId === "string" && req.body.documentId.trim()
      ? req.body.documentId.trim()
      : null;

  try {
    // 1. Extract structured Markdown (preserving tables) + 2-sentence summary
    const extracted = await extractDocumentContent(
      file.buffer,
      file.mimetype,
      file.originalname
    );

    // 2. Slice into page-numbered, table-safe chunks
    const chunks = chunkPages(extracted.pages);
    if (chunks.length === 0) {
      res.status(400).json({
        error: "No readable text or tables were found in this document.",
      });
      return;
    }

    // 3. Generate normalized 768-dim vector embeddings for every chunk
    const embeddings = await embedTexts(
      chunks.map((c) => c.content),
      "RETRIEVAL_DOCUMENT"
    );

    // 4. Save atomically in PostgreSQL (either new doc or atomic version swap)
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      let documentId: string;
      let newVersionNumber: number;
      let isNewVersion = false;

      if (explicitDocumentId) {
        // Explicit "Upload New Version" button — verify this user owns the document!
        const existing = await client.query(
          `SELECT id, current_version FROM documents WHERE id = $1 AND user_id = $2 FOR UPDATE`,
          [explicitDocumentId, userId]
        );
        if (existing.rowCount === 0) {
          await client.query("ROLLBACK");
          res.status(404).json({ error: "Document not found." });
          return;
        }
        documentId = existing.rows[0].id;
        newVersionNumber = existing.rows[0].current_version + 1;
        isNewVersion = true;
      } else {
        // Auto-detect filename match for the same user (prevents duplicate stale policies)
        const existingByName = await client.query(
          `SELECT id, current_version FROM documents WHERE user_id = $1 AND LOWER(title) = LOWER($2) FOR UPDATE`,
          [userId, file.originalname]
        );

        if (existingByName.rowCount && existingByName.rowCount > 0) {
          documentId = existingByName.rows[0].id;
          newVersionNumber = existingByName.rows[0].current_version + 1;
          isNewVersion = true;
        } else {
          const insertedDoc = await client.query(
            `INSERT INTO documents (user_id, title, current_version)
             VALUES ($1, $2, 1)
             RETURNING id`,
            [userId, file.originalname]
          );
          documentId = insertedDoc.rows[0].id;
          newVersionNumber = 1;
        }
      }

      if (isNewVersion) {
        // Deactivate ALL previous versions so old answers can never leak
        await client.query(
          `UPDATE document_versions SET is_active = FALSE WHERE document_id = $1 AND user_id = $2`,
          [documentId, userId]
        );

        await client.query(
          `UPDATE documents SET current_version = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3`,
          [newVersionNumber, documentId, userId]
        );
      }

      // Insert the new active version
      const versionRes = await client.query(
        `INSERT INTO document_versions
           (document_id, user_id, version_number, filename, file_size, is_active, summary)
         VALUES ($1, $2, $3, $4, $5, TRUE, $6)
         RETURNING id, version_number AS "versionNumber", filename, file_size AS "fileSize", summary`,
        [
          documentId,
          userId,
          newVersionNumber,
          file.originalname,
          file.size,
          extracted.summary,
        ]
      );
      const version = versionRes.rows[0];

      // Insert all chunks + embeddings tied to this user & version
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        await client.query(
          `INSERT INTO document_chunks
             (document_id, version_id, user_id, chunk_index, page_number, content_type, content, embedding)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::vector)`,
          [
            documentId,
            version.id,
            userId,
            chunk.chunkIndex,
            chunk.pageNumber,
            chunk.contentType,
            chunk.content,
            toPgVector(embeddings[i]),
          ]
        );
      }

      await client.query("COMMIT");

      res.status(201).json({
        document: {
          id: documentId,
          title: file.originalname,
          currentVersion: newVersionNumber,
          filename: version.filename,
          fileSize: version.fileSize,
          summary: version.summary,
          chunkCount: chunks.length,
        },
        isNewVersion,
      });
    } catch (dbErr) {
      await client.query("ROLLBACK");
      throw dbErr;
    } finally {
      client.release();
    }
  } catch (err: any) {
    console.error("Upload error:", err);
    res.status(500).json({
      error: err?.message || "Failed to process and index document.",
    });
  }
});

// DELETE /api/documents/:id — hard cascading delete across documents, versions, and vector chunks
router.delete("/:id", async (req: AuthRequest, res) => {
  const documentId = String(req.params.id);

  try {
    const result = await pool.query(
      `DELETE FROM documents WHERE id = $1 AND user_id = $2 RETURNING id`,
      [documentId, req.userId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: "Document not found." });
      return;
    }

    res.json({ deleted: true, id: documentId });
  } catch (err) {
    console.error("Delete document error:", err);
    res.status(500).json({ error: "Failed to delete document." });
  }
});

export default router;