import { ExtractedPage } from "./gemini";

export interface DocumentChunk {
  chunkIndex: number;
  pageNumber: number;
  contentType: "text" | "table";
  content: string;
}

const MAX_TEXT_CHARS = 1200;
const TEXT_OVERLAP_CHARS = 200;
const MAX_TABLE_CHARS = 2000;

interface Block {
  type: "text" | "table";
  content: string;
}

/**
 * Separates a page's Markdown into alternating "text" and "table" blocks
 * so tables are never accidentally mixed or sliced mid-row.
 */
function splitIntoBlocks(markdown: string): Block[] {
  const lines = markdown.split(/\r?\n/);
  const blocks: Block[] = [];

  let currentLines: string[] = [];
  let currentType: "text" | "table" | null = null;

  const flush = () => {
    const text = currentLines.join("\n").trim();
    if (text && currentType) {
      blocks.push({ type: currentType, content: text });
    }
    currentLines = [];
    currentType = null;
  };

  for (const line of lines) {
    const isTableLine = line.trim().startsWith("|") && line.trim().endsWith("|");
    const lineType: "text" | "table" = isTableLine ? "table" : "text";

    if (currentType && currentType !== lineType) {
      flush();
    }
    currentType = lineType;
    currentLines.push(line);
  }
  flush();

  return blocks;
}

/**
 * Splits a large Markdown table by rows while repeating the header + separator
 * on every chunk so columns never lose their meaning.
 */
function chunkTable(tableMd: string): string[] {
  if (tableMd.length <= MAX_TABLE_CHARS) {
    return [tableMd];
  }

  const lines = tableMd.split("\n").filter((l) => l.trim().length > 0);
  if (lines.length <= 3) return [tableMd];

  const header = lines.slice(0, 2).join("\n"); // | Col1 | Col2 | \n | --- | --- |
  const dataRows = lines.slice(2);

  const chunks: string[] = [];
  let current = header;

  for (const row of dataRows) {
    if (current.length + row.length + 1 > MAX_TABLE_CHARS && current !== header) {
      chunks.push(current);
      current = `${header}\n${row}`;
    } else {
      current += `\n${row}`;
    }
  }

  if (current !== header) {
    chunks.push(current);
  }

  return chunks;
}

/**
 * Splits prose into overlapping chunks along paragraph boundaries.
 */
function chunkText(text: string): string[] {
  if (text.length <= MAX_TEXT_CHARS) {
    return [text];
  }

  const paragraphs = text.split(/\n\s*\n/).filter((p) => p.trim().length > 0);
  const chunks: string[] = [];
  let current = "";

  for (const para of paragraphs) {
    // Handle a single giant paragraph without blank lines
    if (para.length > MAX_TEXT_CHARS) {
      if (current) {
        chunks.push(current.trim());
        current = "";
      }
      for (let i = 0; i < para.length; i += MAX_TEXT_CHARS - TEXT_OVERLAP_CHARS) {
        chunks.push(para.slice(i, i + MAX_TEXT_CHARS).trim());
      }
      continue;
    }

    if ((current + "\n\n" + para).length > MAX_TEXT_CHARS && current) {
      chunks.push(current.trim());
      // Keep the tail of the previous chunk as overlap for continuity
      const overlap = current.slice(-TEXT_OVERLAP_CHARS);
      current = `${overlap}\n\n${para}`;
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }

  if (current.trim()) {
    chunks.push(current.trim());
  }

  return chunks;
}

/**
 * Converts extracted pages into indexed, page-numbered, table-safe chunks.
 */
export function chunkPages(pages: ExtractedPage[]): DocumentChunk[] {
  const allChunks: DocumentChunk[] = [];
  let chunkIndex = 0;

  for (const page of pages) {
    const blocks = splitIntoBlocks(page.markdown);

    for (const block of blocks) {
      const pieces =
        block.type === "table"
          ? chunkTable(block.content)
          : chunkText(block.content);

      for (const piece of pieces) {
        if (piece.trim().length < 5) continue;
        allChunks.push({
          chunkIndex: chunkIndex++,
          pageNumber: page.pageNumber,
          contentType: block.type,
          content: piece.trim(),
        });
      }
    }
  }

  return allChunks;
}