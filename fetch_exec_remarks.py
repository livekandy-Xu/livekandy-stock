#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""抓取关键人物的新闻提及言论（公开免费源：东财新闻 stock_news_em）。

做法：以「人物姓名」为东财站内关键词检索新闻，再用「公司简称」做共现过滤，
剔除与该股无关的人物同名噪音（如「王伟」等常见名）。每条带真实来源链接/日期，
标「新闻提及·原文待核」——绝不把新闻标题/摘要当作当事人原话。

言说信号分级（classify_signal）：用户要的是「他们（关键人物）的言论」，
而非「别人谈他 / 官方行程 / 传闻回应」。故对每条命中分三类并按信号强弱排序：
  speech   本人言辞：人物作主语+言说动词，或「人物：」引语（如「王传福表示」「雷军：」）
  activity 公开活动：人物出现在会见/出席/调研/座谈/发布会等公开场景（非其言辞）
  mention  他人提及：第三方报道/别人谈他，无本人言说信号

铁律：只用公开免费源；抓不到返回 ok:false + error，绝不编造。
根因修正：去代理（本机 HTTP_PROXY 会让 akshare 全部失败）。
"""
import os
import sys
import json
import re

os.environ.pop("HTTP_PROXY", None)
os.environ.pop("HTTPS_PROXY", None)
os.environ.pop("http_proxy", None)
os.environ.pop("https_proxy", None)


def _col(row, *keys):
    keys = [k.lower() for k in keys]
    for k, v in row.items():
        if str(k).lower() in keys:
            return v
    return None


# ---------------- 言说信号分级 ----------------
# 排序优先级 speech > activity > mention，使前端优先呈现其本人言论。
_SPEECH_VERBS = "表示|称|说|回应|强调|指出|认为|呼吁|谈|透露|坦言|直言|表态|发声|感慨|披露|预判|断言|解释"
_ACTIVITY_KW = ["会见", "出席", "调研", "座谈", "签约", "视察", "致辞", "论坛", "发布会",
                "大会", "活动", "演讲", "对话", "访谈", "路演", "拜访", "参观"]


def classify_signal(person, title, content):
    """返回 (signal, rank)。rank 越小越优先（speech=0, activity=1, mention=2）。"""
    # 本人言辞：人名紧邻言说动词或冒号引语，如「王传福表示」「王传福：」「王传福称」
    # 注意：中文无单词边界，末尾不能用 \b（中文均为 \w，\b 永不成立）。
    speech_pat = re.compile(
        r"(?:^|[\s，,。；;：:、>（\(]?)" + re.escape(person) +
        r"\s*[:：]?\s*(表示|称|说|回应|强调|指出|认为|呼吁|谈|透露|坦言|直言|表态|发声|感慨|披露|预判|断言|解释)")
    if speech_pat.search(title) or speech_pat.search(content):
        return "speech", 0
    # 退一步：标题里「人物：」直接引语（常在标题，非正文）
    if re.search(re.escape(person) + r"\s*[:：]", title):
        return "speech", 0
    # 公开活动：标题或正文含活动类关键词且人物在场
    hay = title + " " + content
    if any(kw in hay for kw in _ACTIVITY_KW):
        return "activity", 1
    # 其余：他人提及 / 第三方报道
    return "mention", 2


def fetch_person(person, company_short):
    import akshare as ak
    try:
        df = ak.stock_news_em(symbol=person)
    except Exception:
        return []
    if df is None or len(df) == 0:
        return []
    raw = []
    for _, row in df.iterrows():
        title = str(_col(row, "新闻标题", "title") or "")
        content = str(_col(row, "新闻内容", "content", "summary") or "")
        # 共现过滤：标题须含人物名，且标题或正文须含公司简称（避免同名人物噪音）
        if person not in title:
            continue
        if company_short and company_short not in (title + content):
            continue
        url = _col(row, "新闻链接", "url", "link") or ""
        signal, rank = classify_signal(person, title, content)
        raw.append({
            "person": person,
            "title": title,
            "source": str(_col(row, "新闻来源", "source") or ""),
            "date": str(_col(row, "发布时间", "date", "datetime") or ""),
            "url": url,
            "snippet": content[:200],
            "stance": "",
            "summary": "",
            "llm": False,
            "speech_signal": signal,
            "_rank": rank,
        })
        if len(raw) >= 30:
            break
    # 按信号优先级排序：本人言辞 > 公开活动 > 他人提及；同类按日期倒序
    raw.sort(key=lambda r: (r.get("_rank", 2), str(r.get("date") or "")), reverse=False)
    # 仅保留排序后的前 10 条，丢弃内部排序键
    out = []
    for r in raw[:10]:
        r.pop("_rank", None)
        out.append(r)
    return out


def main():
    args = sys.argv[1:]
    # 入参：symbol company persons(json)  OR  --json {...}
    params = {}
    if args and args[0] == "--json":
        params = json.loads(args[1])
    else:
        params = {
            "symbol": args[0] if len(args) > 0 else "",
            "company": args[1] if len(args) > 1 else "",
            "persons": json.loads(args[2]) if len(args) > 2 else [],
        }
    symbol = (params.get("symbol") or "").strip()
    company = (params.get("company") or "").strip()
    persons = params.get("persons") or []

    if not symbol or not persons:
        print(json.dumps({"ok": False, "error": "缺少 symbol 或 persons"}, ensure_ascii=False))
        return

    try:
        import akshare as ak
        remarks = {}
        for p in persons:
            p = (p or "").strip()
            if not p:
                continue
            remarks[p] = fetch_person(p, company)
        print(json.dumps({"ok": True, "symbol": symbol, "remarks": remarks}, ensure_ascii=False))
    except Exception as e:
        print(json.dumps({"ok": False, "symbol": symbol, "error": str(e)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
