import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseMergedChat } from "./chat-parser.ts";

describe("Merged & nested chat parser", () => {
  it("recursively flattens 3-level nested merged chat records", () => {
    const parsed = parseMergedChat({
      messages: [
        {
          sender: "张伟",
          timestamp: "10:00",
          content: "转发一下刚才产品讨论",
          children: [
            {
              sender: "李娜",
              timestamp: "09:50",
              content: "接口字段先按这版定",
              children: [
                {
                  sender: "王强",
                  timestamp: "09:40",
                  content: "已确认兼容旧客户端",
                },
              ],
            },
          ],
        },
      ],
    });

    assert.equal(parsed.message_count, 3);
    assert.equal(parsed.max_depth, 3);
    assert.deepEqual(parsed.participants, ["张伟", "李娜", "王强"]);
    assert.match(parsed.flat_transcript, /\[嵌套第2层\] 李娜/);
    assert.match(parsed.flat_transcript, /\[嵌套第3层\] 王强/);
    assert.match(parsed.summary_title, /3条/);
  });

  it("parses raw plain-text chat export fallback", () => {
    const parsed = parseMergedChat({
      title: "需求确认",
      raw_text: "Alice: 周一前给出原型\nBob: 没问题，明天上午发",
    });

    assert.equal(parsed.summary_title, "需求确认");
    assert.equal(parsed.message_count, 2);
    assert.equal(parsed.max_depth, 1);
    assert.deepEqual(parsed.participants, ["Alice", "Bob"]);
  });
});
