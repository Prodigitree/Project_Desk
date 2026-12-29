export interface ChatMessageNode {
  sender: string;
  timestamp?: string;
  content: string;
  children?: ChatMessageNode[];
}

export interface ParsedChatThread {
  participants: string[];
  message_count: number;
  max_depth: number;
  flat_transcript: string;
  summary_title: string;
  nodes: ChatMessageNode[];
}

export interface ParseMergedChatInput {
  title?: string;
  messages?: ChatMessageNode[];
  raw_text?: string;
}

function unescapeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function extractTag(block: string, tag: string): string | undefined {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
  const match = re.exec(block);
  if (!match) return undefined;
  return unescapeXmlEntities(match[1]).trim();
}

/**
 * Extract top-level <dataitem ...>...</dataitem> blocks safely even when nested
 * <recordxml> contains inner <dataitem> elements.
 */
function extractTopLevelDataItems(xml: string): string[] {
  const items: string[] = [];
  const openRe = /<dataitem(?:\s[^>]*)?>/gi;
  const closeTag = "</dataitem>";
  let pos = 0;

  while (pos < xml.length) {
    openRe.lastIndex = pos;
    const openMatch = openRe.exec(xml);
    if (!openMatch) break;

    let depth = 1;
    let cursor = openMatch.index + openMatch[0].length;
    const contentStart = cursor;

    while (depth > 0 && cursor < xml.length) {
      const nextOpenRe = /<dataitem(?:\s[^>]*)?>/gi;
      nextOpenRe.lastIndex = cursor;
      const nextOpen = nextOpenRe.exec(xml);
      const nextCloseIdx = xml.toLowerCase().indexOf(closeTag, cursor);

      if (nextCloseIdx === -1) {
        cursor = xml.length;
        break;
      }

      if (nextOpen && nextOpen.index < nextCloseIdx) {
        depth += 1;
        cursor = nextOpen.index + nextOpen[0].length;
      } else {
        depth -= 1;
        if (depth === 0) {
          items.push(xml.slice(contentStart, nextCloseIdx));
        }
        cursor = nextCloseIdx + closeTag.length;
      }
    }

    pos = cursor;
  }

  return items;
}

function extractTopLevelTagContent(xml: string, tagName: string): string | undefined {
  const lower = xml.toLowerCase();
  const openRe = new RegExp(`<${tagName}(?:\\s[^>]*)?>`, "gi");
  const closeTag = `</${tagName.toLowerCase()}>`;
  const openMatch = openRe.exec(xml);
  if (!openMatch) return undefined;

  let depth = 1;
  let cursor = openMatch.index + openMatch[0].length;
  const contentStart = cursor;

  while (depth > 0 && cursor < xml.length) {
    const nextOpenRe = new RegExp(`<${tagName}(?:\\s[^>]*)?>`, "gi");
    nextOpenRe.lastIndex = cursor;
    const nextOpen = nextOpenRe.exec(xml);
    const nextCloseIdx = lower.indexOf(closeTag, cursor);

    if (nextCloseIdx === -1) return undefined;

    if (nextOpen && nextOpen.index < nextCloseIdx) {
      depth += 1;
      cursor = nextOpen.index + nextOpen[0].length;
    } else {
      depth -= 1;
      if (depth === 0) {
        return xml.slice(contentStart, nextCloseIdx);
      }
      cursor = nextCloseIdx + closeTag.length;
    }
  }
  return undefined;
}

/**
 * Parse WeChat native `<recordinfo><datalist><dataitem>...</dataitem></datalist></recordinfo>`
 * including arbitrarily nested `<recordxml>` (raw or HTML-escaped).
 */
export function parseWeChatRecordXml(rawXml: string, maxDepthGuard = 10): ChatMessageNode[] {
  if (maxDepthGuard <= 0) return [];
  const trimmed = rawXml.trim();
  const normalized =
    !trimmed.startsWith("<") &&
    (trimmed.includes("&lt;recordinfo") || trimmed.includes("&lt;dataitem"))
      ? unescapeXmlEntities(trimmed)
      : trimmed;

  const datalistContent = extractTopLevelTagContent(normalized, "datalist") ?? normalized;
  const itemBlocks = extractTopLevelDataItems(datalistContent);
  const nodes: ChatMessageNode[] = [];

  for (const block of itemBlocks) {
    const sender = extractTag(block, "sourcename") ?? "未知发送者";
    const timestamp = extractTag(block, "sourcetime");
    const datadesc = extractTag(block, "datadesc") ?? "";
    const datatitle = extractTag(block, "datatitle");
    const content = datadesc || datatitle || "[非文本消息]";

    let children: ChatMessageNode[] | undefined;
    const nestedXml = extractTag(block, "recordxml");
    if (nestedXml && (nestedXml.includes("<dataitem") || nestedXml.includes("&lt;dataitem"))) {
      const parsedChildren = parseWeChatRecordXml(nestedXml, maxDepthGuard - 1);
      if (parsedChildren.length > 0) children = parsedChildren;
    } else if (block.toLowerCase().includes("<datalist")) {
      const innerList = extractTag(block, "datalist");
      if (innerList) {
        const parsedChildren = parseWeChatRecordXml(innerList, maxDepthGuard - 1);
        if (parsedChildren.length > 0) children = parsedChildren;
      }
    }

    nodes.push({
      sender,
      ...(timestamp ? { timestamp } : {}),
      content,
      ...(children ? { children } : {}),
    });
  }

  return nodes;
}

function walkNodes(
  nodes: readonly ChatMessageNode[],
  depth: number,
  participants: Set<string>,
  lines: string[],
  stats: { count: number; maxDepth: number }
): void {
  if (depth > stats.maxDepth) {
    stats.maxDepth = depth;
  }
  const indent = depth > 1 ? "  ".repeat(depth - 1) : "";

  for (const node of nodes) {
    stats.count += 1;
    const sender = node.sender?.trim() || "未知发送者";
    participants.add(sender);
    const ts = node.timestamp ? ` (${node.timestamp})` : "";
    const content = (node.content ?? "").trim();

    if (depth > 1) {
      lines.push(`${indent}[嵌套第${depth}层] ${sender}${ts}: ${content}`);
    } else {
      lines.push(`${sender}${ts}: ${content}`);
    }

    if (Array.isArray(node.children) && node.children.length > 0) {
      walkNodes(node.children, depth + 1, participants, lines, stats);
    }
  }
}

export function parseMergedChat(input: ParseMergedChatInput): ParsedChatThread {
  const participants = new Set<string>();
  const lines: string[] = [];
  const stats = { count: 0, maxDepth: 0 };
  const collectedNodes: ChatMessageNode[] = [];

  if (Array.isArray(input.messages) && input.messages.length > 0) {
    collectedNodes.push(...input.messages);
    walkNodes(input.messages, 1, participants, lines, stats);
  } else if (input.raw_text && input.raw_text.trim().length > 0) {
    const raw = input.raw_text;
    const looksLikeWeChatXml =
      /<recordinfo|<dataitem|&lt;recordinfo|&lt;dataitem/i.test(raw);

    if (looksLikeWeChatXml) {
      const xmlNodes = parseWeChatRecordXml(raw);
      if (xmlNodes.length > 0) {
        collectedNodes.push(...xmlNodes);
        walkNodes(xmlNodes, 1, participants, lines, stats);
      }
    }

    if (stats.count === 0) {
      // Group consecutive lines belonging to the same sender into one readable message
      const rawLines = raw.split(/\r?\n/);
      stats.maxDepth = 1;

      const parseHeaderLine = (
        line: string
      ): { sender: string; timestamp?: string; rest: string } | null => {
        const trimmed = line.trim();
        if (!trimmed) return null;
        // Pattern 1: "张三 2026-12-28 14:23" or "张三 14:23:05" (optional trailing colon)
        const tsMatch =
          /^([^\s:：\[\]()（）]{1,24})\s+\(?(\d{2,4}[-/年]\d{1,2}[-/月]\d{1,2}日?(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?|\d{1,2}:\d{2}(?::\d{2})?)\)?\s*[:：]?\s*(.*)$/.exec(
            trimmed
          );
        if (tsMatch) {
          return {
            sender: tsMatch[1].trim(),
            timestamp: tsMatch[2].trim(),
            rest: tsMatch[3].trim(),
          };
        }
        // Pattern 2: strict "发言人: 内容" — skip URLs, numbered lists, bullets, and section headings ending with colon
        if (/^(https?:|ftp:|mailto:)/i.test(trimmed)) return null;
        if (/^(\d+[.)、]|[-•*+>])/.test(trimmed)) return null;
        const speakerMatch = /^([^\s:：]{1,18})[:：]\s*(.+)$/.exec(trimmed);
        if (speakerMatch) {
          const sender = speakerMatch[1].trim();
          const rest = speakerMatch[2].trim();
          if (sender && rest) {
            return { sender, rest };
          }
        }
        return null;
      };

      const grouped: ChatMessageNode[] = [];
      let current: ChatMessageNode | null = null;

      for (const rawLine of rawLines) {
        const trimmed = rawLine.trim();
        if (!trimmed) {
          if (current && !current.content.endsWith("\n\n")) {
            current.content += "\n";
          }
          continue;
        }
        const header = parseHeaderLine(trimmed);
        if (header) {
          if (current) {
            current.content = current.content.replace(/\n{3,}/g, "\n\n").trim();
            grouped.push(current);
          }
          participants.add(header.sender);
          current = {
            sender: header.sender,
            ...(header.timestamp ? { timestamp: header.timestamp } : {}),
            content: header.rest,
          };
        } else if (current) {
          current.content = current.content
            ? `${current.content}\n${trimmed}`
            : trimmed;
        } else {
          current = {
            sender: "消息",
            content: trimmed,
          };
        }
      }
      if (current) {
        current.content = current.content.replace(/\n{3,}/g, "\n\n").trim();
        if (current.content) grouped.push(current);
      }

      for (const node of grouped) {
        stats.count += 1;
        collectedNodes.push(node);
        if (node.sender === "消息" && !node.timestamp) {
          lines.push(node.content);
        } else {
          const ts = node.timestamp ? ` (${node.timestamp})` : "";
          lines.push(`${node.sender}${ts}: ${node.content}`);
        }
      }
    }
  }

  const participantList = Array.from(participants);
  const defaultTitle =
    participantList.length > 0
      ? `转发记录（${participantList.slice(0, 3).join("、")}${participantList.length > 3 ? "等" : ""}，${stats.count}条）`
      : `转发记录（${stats.count}条）`;

  return {
    participants: participantList,
    message_count: stats.count,
    max_depth: stats.maxDepth,
    flat_transcript: lines.join("\n"),
    summary_title: input.title?.trim() || defaultTitle,
    nodes: collectedNodes,
  };
}
