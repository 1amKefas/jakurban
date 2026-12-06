import { createMemo, For } from 'solid-js';

const cleanAiDashes = (text = '') =>
  String(text)
    .replace(/(\d)\s*[–—]\s*(\d)/g, '$1-$2')
    .replace(/\s+[—–]\s+/g, ', ')
    .replace(/([A-Za-z0-9)])[—–]([A-Za-z0-9(])/g, '$1, $2');

const isTableSeparatorRow = (line) =>
  /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line);

const splitTableCells = (line) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replace(/\\\|/g, '|').trim());

const splitTrailingPunctuation = (url) => {
  const match = url.match(/^(.*?)([.,;:!?)\]]+)$/);
  if (!match) return { cleanUrl: url, trailing: '' };
  return { cleanUrl: match[1], trailing: match[2] };
};

const renderInline = (rawLine, isStreaming = false) => {
  let line = cleanAiDashes(rawLine);

  if (isStreaming) {
    line = line.replace(/\*\*$/, '');
  }

  // Mendukung ***bold italic***, **bold (termasuk *italic* di dalamnya)**, `code`, [link](url), *italic*, dan bare URL
  const tokenRegex =
    /(\*\*\*[^*\n]+\*\*\*|\*\*(?:[^*\n]|\*(?!\*))+\*\*|`[^`\n]+`|\[[^\]]+\]\([^)]+\)|\*[^\s*](?:[^*\n]*[^\s*])?\*|https?:\/\/[^\s<]+)/g;
  const parts = line.split(tokenRegex);

  return parts.map((part) => {
    if (!part) return null;

    if (part.startsWith('***') && part.endsWith('***') && part.length > 6) {
      return (
        <strong class="chat-md-bold">
          <em class="chat-md-italic">{part.slice(3, -3)}</em>
        </strong>
      );
    }

    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      const inner = part.slice(2, -2);
      return (
        <strong class="chat-md-bold">
          {inner.includes('*') ? renderInline(inner, isStreaming) : inner}
        </strong>
      );
    }

    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code class="chat-md-code">{part.slice(1, -1)}</code>;
    }

    const linkMatch = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      const rawHref = linkMatch[2].trim();
      const isSafeHref = /^https?:\/\/|^mailto:|^tel:/i.test(rawHref);
      const href = isSafeHref
        ? rawHref
        : /^javascript:/i.test(rawHref)
        ? '#'
        : `https://${rawHref}`;
      return (
        <a href={href} target="_blank" rel="noopener noreferrer" class="chat-md-link">
          {linkMatch[1]}
        </a>
      );
    }

    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em class="chat-md-italic">{part.slice(1, -1)}</em>;
    }

    if (/^https?:\/\/[^\s<]+$/i.test(part)) {
      const { cleanUrl, trailing } = splitTrailingPunctuation(part);
      return (
        <>
          <a href={cleanUrl} target="_blank" rel="noopener noreferrer" class="chat-md-link">
            {cleanUrl}
          </a>
          {trailing}
        </>
      );
    }

    if (isStreaming && part.includes('**')) {
      const [before, ...rest] = part.split('**');
      return (
        <>
          {before}
          <strong class="chat-md-bold">{rest.join('')}</strong>
        </>
      );
    }

    return part;
  });
};

export default function ChatMarkdown(props) {
  const blocks = createMemo(() => {
    const raw = String(props.text || '').replace(/\r\n/g, '\n');
    const lines = raw.split('\n');
    const result = [];
    let i = 0;

    while (i < lines.length) {
      const rawLine = lines[i];
      const trimmed = rawLine.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      // 1. Blok Kode Berpagar (```)
      if (trimmed.startsWith('```')) {
        const codeLines = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        result.push({ type: 'codeblock', content: codeLines.join('\n') });
        continue;
      }

      // 2. Blockquote (> ...)
      if (/^>\s?/.test(trimmed)) {
        const quoteLines = [];
        while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i++;
        }
        result.push({ type: 'blockquote', content: quoteLines.join(' ') });
        continue;
      }

      // 3. Tabel Markdown
      if (
        trimmed.includes('|') &&
        i + 1 < lines.length &&
        isTableSeparatorRow(lines[i + 1])
      ) {
        const headers = splitTableCells(trimmed);
        i += 2;
        const rows = [];

        while (i < lines.length && lines[i].trim().includes('|')) {
          const rowLine = lines[i].trim();
          if (!isTableSeparatorRow(rowLine)) {
            const cells = splitTableCells(rowLine);
            // Ratakan jumlah kolom agar konsisten dengan header
            while (cells.length < headers.length) cells.push('');
            rows.push(cells.slice(0, headers.length));
          }
          i++;
        }

        result.push({ type: 'table', headers, rows });
        continue;
      }

      // 4. Garis pemisah
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        result.push({ type: 'hr' });
        i++;
        continue;
      }

      // 5. Heading (# s.d. ######)
      const headingMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
      if (headingMatch) {
        result.push({
          type: 'heading',
          level: headingMatch[1].length,
          content: headingMatch[2]
        });
        i++;
        continue;
      }

      // 6. Unordered List
      const ulMatch = rawLine.match(/^(\s*)(?:[-*•])\s+(.*)$/);
      if (ulMatch) {
        const items = [];
        while (i < lines.length) {
          const m = lines[i].match(/^(\s*)(?:[-*•])\s+(.*)$/);
          if (!m) break;
          items.push({ nested: m[1].length >= 2, content: m[2] });
          i++;
        }
        result.push({ type: 'ul', items });
        continue;
      }

      // 7. Ordered List
      const olMatch = rawLine.match(/^(\s*)\d+[.)]\s+(.*)$/);
      if (olMatch) {
        const items = [];
        while (i < lines.length) {
          const m = lines[i].match(/^(\s*)\d+[.)]\s+(.*)$/);
          if (!m) break;
          items.push({ nested: m[1].length >= 2, content: m[2] });
          i++;
        }
        result.push({ type: 'ol', items });
        continue;
      }

      // 8. Paragraf biasa
      const paraLines = [trimmed];
      i++;
      while (i < lines.length) {
        const nextTrim = lines[i].trim();
        if (
          !nextTrim ||
          nextTrim.startsWith('```') ||
          /^>\s?/.test(nextTrim) ||
          /^#{1,6}\s+/.test(nextTrim) ||
          /^(-{3,}|\*{3,}|_{3,})$/.test(nextTrim) ||
          /^\s*(?:[-*•]|\d+[.)])\s+/.test(lines[i]) ||
          (nextTrim.includes('|') && i + 1 < lines.length && isTableSeparatorRow(lines[i + 1]))
        ) {
          break;
        }
        paraLines.push(nextTrim);
        i++;
      }

      result.push({ type: 'paragraph', content: paraLines.join(' ') });
    }

    return result;
  });

  return (
    <div class="chat-md-root">
      <For each={blocks()}>
        {(block) => {
          if (block.type === 'hr') return <hr class="chat-md-hr" />;

          if (block.type === 'codeblock') {
            return (
              <pre class="chat-md-pre">
                <code>{block.content}</code>
              </pre>
            );
          }

          if (block.type === 'blockquote') {
            return (
              <blockquote class="chat-md-quote">
                {renderInline(block.content, props.isStreaming)}
              </blockquote>
            );
          }

          if (block.type === 'heading') {
            return (
              <div class={`chat-md-heading level-${Math.min(block.level, 4)}`}>
                {renderInline(block.content, props.isStreaming)}
              </div>
            );
          }

          if (block.type === 'table') {
            return (
              <div class="chat-md-table-wrap">
                <table class="chat-md-table">
                  <thead>
                    <tr>
                      <For each={block.headers}>
                        {(col) => <th>{renderInline(col, props.isStreaming)}</th>}
                      </For>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={block.rows}>
                      {(row) => (
                        <tr>
                          <For each={row}>
                            {(cell) => <td>{renderInline(cell, props.isStreaming)}</td>}
                          </For>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
            );
          }

          if (block.type === 'ul') {
            return (
              <ul class="chat-md-list">
                <For each={block.items}>
                  {(item) => (
                    <li class={item.nested ? 'nested-item' : ''}>
                      {renderInline(item.content, props.isStreaming)}
                    </li>
                  )}
                </For>
              </ul>
            );
          }

          if (block.type === 'ol') {
            return (
              <ol class="chat-md-list ordered">
                <For each={block.items}>
                  {(item) => (
                    <li class={item.nested ? 'nested-item' : ''}>
                      {renderInline(item.content, props.isStreaming)}
                    </li>
                  )}
                </For>
              </ol>
            );
          }

          return (
            <p class="chat-md-paragraph">
              {renderInline(block.content, props.isStreaming)}
            </p>
          );
        }}
      </For>
    </div>
  );
}