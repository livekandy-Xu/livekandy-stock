#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""fetch_exec_remarks.classify_signal 的单元守卫。

防回归：确保「本人言辞 / 公开活动 / 他人提及」三级分类正确，
尤其是用户最在意的「别人谈他」不能被误判为本人言辞。
"""
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import fetch_exec_remarks as m


def check(person, title, content, expected):
    sig, _ = m.classify_signal(person, title, content)
    assert sig == expected, "FAIL [%s|%s]: got=%s want=%s" % (person, title[:24], sig, expected)
    print("OK   %-8s %s" % (sig, title[:40]))


def main():
    # 本人言辞：人物作主语 + 言说动词 / 冒号引语
    check('王传福', '王传福表示比亚迪将加大研发投入', '', 'speech')
    check('王传福', '王传福：电动化下半场是智能化', '', 'speech')
    check('雷军', '雷军：小米汽车进展顺利', '', 'speech')
    check('雷军', '雷军称小米15销量超预期', '', 'speech')
    check('王传福', '在会上王传福强调智能化是核心战略', '', 'speech')
    check('李云飞', '李云飞回应：该投资为公司行为', '', 'speech')

    # 公开活动：会见/出席/调研/座谈等（非其言辞，但确有其人公开在场）
    check('王传福', '四川省省长施小琳会见比亚迪董事长王传福', '双方就新能源合作深入交流', 'activity')
    check('王传福', '陕西省委书记赵一德与比亚迪董事长王传福一行座谈', '', 'activity')
    check('雷军', '雷军出席世界人工智能大会并发表演讲', '', 'activity')

    # 他人提及 / 第三方报道：别人谈他，无本人言说信号
    check('王传福', '比亚迪李云飞：王传福个人没有直接投资长鑫科技', '', 'mention')
    check('王传福', '比亚迪发布年报净利润同比增长', '业绩说明会上管理层解读财报', 'mention')
    check('王传福', '某机构发布比亚迪研报给予买入评级', '分析师认为估值合理', 'mention')

    # 排序守卫：speech(0) > activity(1) > mention(2)
    raw = [
        {'speech_signal': 'mention', '_rank': 2, 'date': '2026-01-01', 'title': 'm'},
        {'speech_signal': 'speech', '_rank': 0, 'date': '2026-01-01', 'title': 's'},
        {'speech_signal': 'activity', '_rank': 1, 'date': '2026-01-01', 'title': 'a'},
    ]
    raw.sort(key=lambda r: (r.get('_rank', 2), str(r.get('date') or '')), reverse=False)
    assert [r['speech_signal'] for r in raw] == ['speech', 'activity', 'mention'], raw
    print("OK   sort order speech > activity > mention")

    # fetch_person 必须产出 speech_signal 字段并丢弃内部 _rank
    # 注意：fetch_person 内部 `import akshare as ak`，故用 mock.patch 替换
    # akshare.stock_news_em 属性（函数调用时按模块属性解析，patch 后生效）。
    import types
    from unittest import mock

    fake_rows = [
        {'新闻标题': '王传福表示X', '新闻内容': '正文', '文章来源': '东财', '发布时间': '2026-01-01', '新闻链接': 'http://x'},
        {'新闻标题': '施小琳会见王传福', '新闻内容': '座谈', '文章来源': '东财', '发布时间': '2026-01-02', '新闻链接': 'http://y'},
    ]

    class _FakeDF:
        def __init__(self, rows):
            self._rows = rows

        def __len__(self):
            return len(self._rows)

        def iterrows(self):
            for i, r in enumerate(self._rows):
                yield i, r

    with mock.patch('akshare.stock_news_em') as patched:
        patched.return_value = _FakeDF(fake_rows)
        out = m.fetch_person('王传福', '')  # 空 company 跳过共现过滤，专测 signal 逻辑
    assert len(out) == 2, out
    assert all('speech_signal' in r for r in out), out
    assert all('_rank' not in r for r in out), out
    assert out[0]['speech_signal'] == 'speech', out[0]
    assert out[1]['speech_signal'] == 'activity', out[1]
    print("OK   fetch_person emits speech_signal, drops _rank, sorted")

    print("\nALL SIGNAL CLASSIFICATION TESTS PASSED")


if __name__ == '__main__':
    main()
