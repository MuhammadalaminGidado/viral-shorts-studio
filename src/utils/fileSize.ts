export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return 'Size unavailable';
  }
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function getUtf8ByteLength(text: string): number {
  if (!text) return 0;
  return new TextEncoder().encode(text).length;
}

export interface TextPreviewSnippet {
  snippet: string;
  truncated: boolean;
  lineCount: number;
}

export function buildTextPreviewSnippet(
  content: string,
  maxLines: number = 18,
  maxChars: number = 1400
): TextPreviewSnippet {
  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const lineCount = normalized.length === 0 ? 0 : lines.length;

  let truncated = false;
  let selectedLines = lines;
  if (lines.length > maxLines) {
    selectedLines = lines.slice(0, maxLines);
    truncated = true;
  }

  let snippet = selectedLines.join('\n');
  if (snippet.length > maxChars) {
    snippet = snippet.slice(0, maxChars).trimEnd();
    truncated = true;
  }

  return { snippet, truncated, lineCount };
}
