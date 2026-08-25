#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""data_server.enrich_remarks_with_quotes 的单元守卫。

被测铁律（本项目红线）：
  ① 抽取而非生成：LLM 只从新闻正文里抽取当事人本人原话，结果落在 remark.quotes；
  ② 诚实降级：无 key / 无正文 / LLM 异常 / 返回非法 JSON，一律保持该条 remark 原样，
     不写入 quotes、不编造、不抛异常；
  ③ 只处理 speech 信号条目：activity / mention 绝不冒充「本人言辞」；
  ④ 旧数据兼容：缺字段的脏条目不得让整批崩掉。

依赖注入：fetch_body / call_llm 均可注入，故本测试不发任何真实网络请求。
运行：python qa/test_quote_extract.py
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

# data_server 模块级会读 sys.argv[1] 当端口，测试进程不应传参
sys.argv = [sys.argv[0]]

import data_server as ds  # noqa: E402


PASSED = []
FAILED = []


def check(name, cond, detail=''):
    """记录一条断言结果（失败不中断，便于一次看到全部问题）。"""
    if cond:
        PASSED.append(name)
        print('OK   %s' % name)
    else:
        FAILED.append((name, detail))
        print('FAIL %s  %s' % (name, detail))


def make_remarks():
    """构造一份典型 remarks：1 条 speech + 1 条 activity + 1 条 mention。"""
    return {
        '王传福': [
            {'title': '王传福表示比亚迪将加大研发投入', 'url': 'https://finance.eastmoney.com/a/1.html',
             'date': '2026-08-01', 'source': '东方财富', 'snippet': '片段', 'llm': False,
             'speech_signal': 'speech'},
            {'title': '省长会见王传福', 'url': 'https://finance.eastmoney.com/a/2.html',
             'date': '2026-08-02', 'source': '东方财富', 'snippet': '座谈', 'llm': False,
             'speech_signal': 'activity'},
            {'title': '李云飞：王传福个人未投资长鑫', 'url': 'https://finance.eastmoney.com/a/3.html',
             'date': '2026-08-03', 'source': '东方财富', 'snippet': '回应', 'llm': False,
             'speech_signal': 'mention'},
        ]
    }


def fake_body(url):
    """恒返回一段非空正文。"""
    return '王传福在会上说：“电动化是上半场，智能化是下半场。”他还表示公司会加大投入。'


def empty_body(url):
    """模拟正文抓取失败（东财详情页不可达 / 被代理拦截）。"""
    return ''


def llm_two_quotes(messages, temperature=0.2, max_tokens=600, timeout=40):
    """模拟 LLM 正常返回两条原话。"""
    return json.dumps({'quotes': ['电动化是上半场，智能化是下半场。', '公司会加大投入。']},
                      ensure_ascii=False)


def llm_with_markdown(messages, temperature=0.2, max_tokens=600, timeout=40):
    """模拟 LLM 用 markdown 代码块包裹 JSON（正则应能抠出对象）。"""
    return '```json\n{"quotes": ["只此一句原话。"]}\n```'


def llm_tuple(messages, temperature=0.2, max_tokens=600, timeout=40):
    """模拟 call_llm_ex 的 (text, meta) 元组返回形态。"""
    return (json.dumps({'quotes': ['元组通道原话。']}, ensure_ascii=False),
            {'provider': 'primary', 'model': 'deepseek-chat'})


def llm_empty_quotes(messages, temperature=0.2, max_tokens=600, timeout=40):
    """模拟正文里确实没有本人原话 —— 这是诚实现状，不是 bug。"""
    return '{"quotes": []}'


def llm_garbage(messages, temperature=0.2, max_tokens=600, timeout=40):
    """模拟 LLM 返回非 JSON 垃圾。"""
    return '抱歉，我无法完成该请求。'


def llm_boom(messages, temperature=0.2, max_tokens=600, timeout=40):
    """模拟 LLM 调用抛异常（超时 / 鉴权失败 / 网关错误）。"""
    raise RuntimeError('HTTP 401: invalid api key')


def main():
    print('=== data_server.enrich_remarks_with_quotes 单元守卫 ===\n')

    # ---------------------------------------------------------- 1 正常抽取
    r = make_remarks()
    ret = ds.enrich_remarks_with_quotes(r, fetch_body=fake_body, call_llm=llm_two_quotes)
    sp, ac, mn = r['王传福']
    check('1a 正常抽取返回 True', ret is True, 'got=%r' % ret)
    check('1b speech 条目写入 quotes', sp.get('quotes') == ['电动化是上半场，智能化是下半场。', '公司会加大投入。'],
          'got=%r' % sp.get('quotes'))
    check('1c speech 条目标记 llm=True', sp.get('llm') is True, 'got=%r' % sp.get('llm'))
    check('1d 原始链接与信号未被改动',
          sp.get('url') == 'https://finance.eastmoney.com/a/1.html' and sp.get('speech_signal') == 'speech')
    check('1e activity 条目不被抽取', 'quotes' not in ac and ac.get('llm') is False, 'got=%r' % ac)
    check('1f mention 条目不被抽取', 'quotes' not in mn and mn.get('llm') is False, 'got=%r' % mn)

    # ---------------------------------------------------------- 2 未配 key
    # call_llm=None 时函数会回退到「llm_configured() 才用 call_llm_ex」，
    # 本机 .env 已配 key，故本用例显式清空环境变量后再验证，结束后原样恢复。
    saved = {k: os.environ.pop(k) for k in ('LLM_API_KEY', 'LLM_FALLBACK_API_KEY') if k in os.environ}
    try:
        r = make_remarks()
        before = json.dumps(r, ensure_ascii=False, sort_keys=True)
        ret = ds.enrich_remarks_with_quotes(r, fetch_body=fake_body, call_llm=None)
        after = json.dumps(r, ensure_ascii=False, sort_keys=True)
        check('2a 未配 key 返回 False', ret is False, 'got=%r' % ret)
        check('2b 未配 key 时 remarks 原样不动', before == after)
        check('2c 未配 key 时不写入任何 quotes',
              all('quotes' not in x for x in r['王传福']))
        check('2d llm_configured() 在无 key 时为 False', ds.llm_configured() is False)
    finally:
        os.environ.update(saved)
    check('2e 环境变量已原样恢复', all(k in os.environ for k in saved) if saved else True)

    # ---------------------------------------------------------- 3 无正文
    r = make_remarks()
    before = json.dumps(r, ensure_ascii=False, sort_keys=True)
    ret = ds.enrich_remarks_with_quotes(r, fetch_body=empty_body, call_llm=llm_two_quotes)
    after = json.dumps(r, ensure_ascii=False, sort_keys=True)
    check('3a 抓不到正文返回 False', ret is False, 'got=%r' % ret)
    check('3b 抓不到正文时 remarks 原样不动', before == after)

    # ---------------------------------------------------------- 4 LLM 异常
    r = make_remarks()
    before = json.dumps(r, ensure_ascii=False, sort_keys=True)
    try:
        ret = ds.enrich_remarks_with_quotes(r, fetch_body=fake_body, call_llm=llm_boom)
        crashed = False
    except Exception as e:  # pragma: no cover - 出现即为回归
        ret, crashed = None, True
        print('    exception: %r' % e)
    after = json.dumps(r, ensure_ascii=False, sort_keys=True)
    check('4a LLM 抛异常不崩溃', crashed is False)
    check('4b LLM 抛异常返回 False', ret is False, 'got=%r' % ret)
    check('4c LLM 抛异常时 remarks 原样不动', before == after)

    # ---------------------------------------------------------- 5 空 quotes / 垃圾输出
    r = make_remarks()
    before = json.dumps(r, ensure_ascii=False, sort_keys=True)
    ret = ds.enrich_remarks_with_quotes(r, fetch_body=fake_body, call_llm=llm_empty_quotes)
    after = json.dumps(r, ensure_ascii=False, sort_keys=True)
    check('5a 正文无本人原话时返回 False（诚实现状）', ret is False, 'got=%r' % ret)
    check('5b 正文无本人原话时不写入 quotes', before == after)

    r = make_remarks()
    before = json.dumps(r, ensure_ascii=False, sort_keys=True)
    ret = ds.enrich_remarks_with_quotes(r, fetch_body=fake_body, call_llm=llm_garbage)
    after = json.dumps(r, ensure_ascii=False, sort_keys=True)
    check('5c LLM 返回非 JSON 时降级', ret is False and before == after, 'got=%r' % ret)

    # ---------------------------------------------------------- 6 markdown 包裹 / 元组返回
    r = make_remarks()
    ret = ds.enrich_remarks_with_quotes(r, fetch_body=fake_body, call_llm=llm_with_markdown)
    check('6a markdown 代码块包裹的 JSON 仍能解析',
          ret is True and r['王传福'][0].get('quotes') == ['只此一句原话。'],
          'got=%r' % r['王传福'][0].get('quotes'))

    r = make_remarks()
    ret = ds.enrich_remarks_with_quotes(r, fetch_body=fake_body, call_llm=llm_tuple)
    check('6b 兼容 call_llm_ex 的 (text, meta) 元组返回',
          ret is True and r['王传福'][0].get('quotes') == ['元组通道原话。'],
          'got=%r' % r['王传福'][0].get('quotes'))

    # ---------------------------------------------------------- 7 脏数据 / 边界
    dirty = {
        '甲': 'not-a-list',
        '乙': [None, 'str', {'speech_signal': 'speech'},  # 无 url
               {'speech_signal': 'speech', 'url': ''},    # 空 url
               {'url': 'https://x.com/a'}],               # 无 speech_signal（旧缓存）
    }
    try:
        ret = ds.enrich_remarks_with_quotes(dirty, fetch_body=fake_body, call_llm=llm_two_quotes)
        crashed = False
    except Exception as e:  # pragma: no cover
        ret, crashed = None, True
        print('    exception: %r' % e)
    check('7a 脏数据/旧缓存不崩溃', crashed is False)
    check('7b 脏数据全部跳过、返回 False', ret is False, 'got=%r' % ret)

    check('7c 非 dict 入参安全返回 False',
          ds.enrich_remarks_with_quotes(None) is False and
          ds.enrich_remarks_with_quotes([]) is False)

    # ---------------------------------------------------------- 8 max_calls 封顶
    many = {'甲': [{'speech_signal': 'speech', 'url': 'https://x.com/%d' % i} for i in range(10)]}
    calls = {'n': 0}

    def counting_llm(messages, temperature=0.2, max_tokens=600, timeout=40):
        calls['n'] += 1
        return '{"quotes": ["Q"]}'

    ds.enrich_remarks_with_quotes(many, fetch_body=fake_body, call_llm=counting_llm, max_calls=3)
    check('8a max_calls 封顶生效（控成本）', calls['n'] == 3, 'got=%d' % calls['n'])
    check('8b 超出封顶的条目保持原样',
          sum(1 for x in many['甲'] if 'quotes' in x) == 3,
          'got=%d' % sum(1 for x in many['甲'] if 'quotes' in x))

    # ---------------------------------------------------------- 9 辅助函数
    check('9a _fetch_article_body 对非 http 输入直接返回空串',
          ds._fetch_article_body('') == '' and ds._fetch_article_body(None) == ''
          and ds._fetch_article_body('javascript:alert(1)') == '')
    check('9b _load_dotenv 存在且可重复调用', callable(ds._load_dotenv) and ds._load_dotenv() is None)

    # ---------------------------------------------------------- 汇总
    print('\n=== 结果：%d 通过 / %d 失败 / 共 %d ===' % (
        len(PASSED), len(FAILED), len(PASSED) + len(FAILED)))
    if FAILED:
        print('失败项：')
        for name, detail in FAILED:
            print('  - %s  %s' % (name, detail))
        sys.exit(1)
    print('\nALL QUOTE EXTRACTION TESTS PASSED')
    sys.exit(0)


if __name__ == '__main__':
    main()
