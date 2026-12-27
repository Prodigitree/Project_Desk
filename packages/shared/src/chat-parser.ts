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
}

export interface ParseMergedChatInput {
  title?: string;
  messages?: ChatMessageNode[];
  raw_text?: string;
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

  if (Array.isArray(input.messages) && input.messages.length > 0) {
    walkNodes(input.messages, 1, participants, lines, stats);
  } else if (input.raw_text && input.raw_text.trim().length > 0) {
    const rawLines = input.raw_text
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);

    stats.maxDepth = 1;
    for (const rawLine of rawLines) {
      stats.count += 1;
      const trimmed = rawLine.trim();
      const speakerMatch = /^([^:：]{1,32})[:：]\s*(.+)$/.exec(trimmed);
      if (speakerMatch) {
        participants.add(speakerMatch[1].trim());
      }
      lines.push(trimmed);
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
  };
}
