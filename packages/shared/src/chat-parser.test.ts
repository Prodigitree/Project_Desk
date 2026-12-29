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

  it("parses native WeChat <recordinfo> XML with nested escaped <recordxml>", () => {
    const xml = `
      <recordinfo>
        <datalist count="2">
          <dataitem datatype="1" dataid="1">
            <sourcename>张伟</sourcename>
            <sourcetime>2026-12-27 10:00</sourcetime>
            <datadesc>这是外层合并转发</datadesc>
          </dataitem>
          <dataitem datatype="17" dataid="2">
            <sourcename>李娜</sourcename>
            <sourcetime>2026-12-27 10:05</sourcetime>
            <datatitle>群聊的聊天记录</datatitle>
            <recordxml>&lt;recordinfo&gt;&lt;datalist&gt;&lt;dataitem datatype=&quot;1&quot;&gt;&lt;sourcename&gt;王强&lt;/sourcename&gt;&lt;sourcetime&gt;2026-12-27 09:55&lt;/sourcetime&gt;&lt;datadesc&gt;请先接入微信和飞书协议&lt;/datadesc&gt;&lt;/dataitem&gt;&lt;/datalist&gt;&lt;/recordinfo&gt;</recordxml>
          </dataitem>
        </datalist>
      </recordinfo>
    `;

    const parsed = parseMergedChat({ raw_text: xml });
    assert.equal(parsed.message_count, 3);
    assert.equal(parsed.max_depth, 2);
    assert.deepEqual(parsed.participants, ["张伟", "李娜", "王强"]);
    assert.match(parsed.flat_transcript, /\[嵌套第2层\] 王强/);
    assert.match(parsed.flat_transcript, /请先接入微信和飞书协议/);
  });

  it("keeps multi-line messages grouped under the same sender instead of splitting line-by-line", () => {
    const parsed = parseMergedChat({
      raw_text:
        "张三 2026-12-28 14:20\n第一行说明\n1. 要点一\n2. 要点二\nhttps://example.com\n\n李四: 收到，按这个改\n补充一句",
    });

    assert.equal(parsed.message_count, 2);
    assert.deepEqual(parsed.participants, ["张三", "李四"]);
    assert.equal(parsed.nodes[0].sender, "张三");
    assert.equal(parsed.nodes[0].timestamp, "2026-12-28 14:20");
    assert.match(parsed.nodes[0].content, /第一行说明\n1\. 要点一\n2\. 要点二\nhttps:\/\/example\.com/);
    assert.equal(parsed.nodes[1].sender, "李四");
    assert.match(parsed.nodes[1].content, /收到，按这个改\n补充一句/);
  });
});
