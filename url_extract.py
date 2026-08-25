# -*- coding: utf-8 -*-
"""外链正文抓取模块（供 /api/extract_url 使用）。

设计原则（与项目「整体化数据铁律」一致）：
  1. 抓不到就诚实降级，绝不编造内容。
  2. 只用公开免费接口，不接任何收费抓取服务，不做签名逆向。
  3. 零新增依赖：requests + bs4 + lxml 均已在 py-backend/.venv 中。

三级降级（extractMode）：
  auto_html      正文密度算法抓到主体文本（> MIN_BODY_CHARS 字）
  auto_subtitle  视频字幕全文（B站 / YouTube）
  auto_meta      只拿到 og:title / og:description 等摘要信息
  manual_paste   前端传入 manual_text，由用户手工粘贴
  （全部失败 → ok=False + needManual=True，由前端弹手动粘贴框）
"""

import ipaddress
import json
import re
import socket
import urllib.parse

try:
    import requests
except Exception:  # pragma: no cover - 环境缺依赖时降级为不可用
    requests = None

try:
    from bs4 import BeautifulSoup
except Exception:  # pragma: no cover
    BeautifulSoup = None


UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36")

DEFAULT_HEADERS = {
    "User-Agent": UA,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
}

TIMEOUT = 15
MAX_BYTES = 4 * 1024 * 1024      # 单页最多读 4MB，防超大页面拖死服务
MAX_TEXT_CHARS = 20000           # 送进 LLM 的正文上限（token 成本控制）
MIN_BODY_CHARS = 200             # 低于此长度视为「没抓到正文」，转 L2/L3

# 抽取时直接丢弃的结构性标签
_DROP_TAGS = ("script", "style", "noscript", "nav", "footer", "header",
              "aside", "form", "iframe", "svg", "button", "select")

# 站点标识 → 展示名
SOURCE_LABELS = {
    "bilibili": "B站", "youtube": "YouTube", "douyin": "抖音",
    "xhs": "小红书", "xueqiu": "雪球", "weixin": "微信公众号",
    "generic": "网页",
}


# ============== 安全：URL 校验与 SSRF 防护 ==============

_PRIVATE_HOSTS = {"localhost", "127.0.0.1", "0.0.0.0", "::1", "metadata.google.internal"}


def _is_private_ip(host):
    """解析域名并判断是否指向内网/环回/链路本地地址（防 SSRF 打穿本机服务）。"""
    try:
        infos = socket.getaddrinfo(host, None)
    except Exception:
        return False  # 解析不了，交给 requests 自己报错
    for info in infos:
        addr = info[4][0]
        try:
            ip = ipaddress.ip_address(addr)
        except Exception:
            continue
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return True
    return False


def validate_url(url):
    """返回 (ok, err)。仅允许 http/https 且不指向内网。"""
    u = (url or "").strip()
    if not u:
        return False, "链接为空"
    if not re.match(r"^https?://", u, re.I):
        return False, "仅支持 http/https 链接"
    try:
        parsed = urllib.parse.urlparse(u)
    except Exception:
        return False, "链接格式无法解析"
    host = (parsed.hostname or "").lower()
    if not host:
        return False, "链接缺少主机名"
    if host in _PRIVATE_HOSTS or _is_private_ip(host):
        return False, "出于安全考虑，不允许抓取内网地址"
    return True, None


def detect_source(url):
    host = (urllib.parse.urlparse(url).hostname or "").lower()
    if "bilibili.com" in host or host == "b23.tv":
        return "bilibili"
    if "youtube.com" in host or "youtu.be" in host:
        return "youtube"
    if "douyin.com" in host or host == "v.douyin.com":
        return "douyin"
    if "xiaohongshu.com" in host or host == "xhslink.com":
        return "xhs"
    if "xueqiu.com" in host:
        return "xueqiu"
    if "weixin.qq.com" in host or "mp.weixin.qq.com" in host:
        return "weixin"
    return "generic"


# ============== HTTP ==============

_SESSION = None


def _session():
    """复用同一 Session：部分站点（如 B站）首访会下发 cookie，后续接口请求需要带上。"""
    global _SESSION
    if _SESSION is None and requests is not None:
        _SESSION = requests.Session()
    return _SESSION


def _get(url, headers=None, timeout=TIMEOUT):
    if requests is None:
        raise RuntimeError("requests 未安装，无法抓取网页")
    h = dict(DEFAULT_HEADERS)
    if headers:
        h.update(headers)
    sess = _session()
    r = sess.get(url, headers=h, timeout=timeout, allow_redirects=True, stream=True)
    chunks, total = [], 0
    for chunk in r.iter_content(65536):
        chunks.append(chunk)
        total += len(chunk)
        if total >= MAX_BYTES:
            break
    raw = b"".join(chunks)
    text = raw.decode(_detect_encoding(raw, r.encoding), errors="replace")
    return r.status_code, text, r.url


def _detect_encoding(raw, header_enc):
    """确定解码字符集。

    注意：stream=True 且已用 iter_content 消费后，requests 的 apparent_encoding
    会抛 "content already consumed"，因此这里改为自行嗅探（header → HTML meta → 试解码）。
    """
    enc = (header_enc or "").strip().lower()
    if enc and enc != "iso-8859-1":
        return enc
    head = raw[:4096]
    m = re.search(rb'charset\s*=\s*["\']?\s*([A-Za-z0-9_\-]+)', head, re.I)
    if m:
        try:
            cand = m.group(1).decode("ascii", errors="ignore").lower()
            if cand:
                raw[:2048].decode(cand)   # 试解码，失败则说明声明不可信
                return cand
        except Exception:
            pass
    for cand in ("utf-8", "gb18030"):
        try:
            raw[:4096].decode(cand)
            return cand
        except Exception:
            continue
    return "utf-8"


# ============== 正文密度算法 ==============

_WS_RE = re.compile(r"\s+")


def _clean_line(t):
    """把任意空白（含换行、全角空格、&nbsp;）压成单个半角空格。

    必须连换行一起压：中文站点常把「标题\n摘要\n收起」塞在一个块里，
    若只压空格，这个块会被当成一条 prose 通过，输出后再按 \n 炸成 3 行短噪音。
    """
    return _WS_RE.sub(" ", (t or "")).strip()


def _link_density(node):
    """链接文本占比。导航/侧栏接近 1，正文接近 0。"""
    try:
        total = len(_clean_line(node.get_text(" ")))
        if total <= 0:
            return 1.0
        link = sum(len(_clean_line(a.get_text(" "))) for a in node.find_all("a"))
        return min(1.0, link / float(total))
    except Exception:
        return 1.0


# ---- 行级噪音特征（依据 8 篇真实样本实测归纳，见 qa/_t_extract_blocks.py） ----

_PUNCT_RE = re.compile(r"[。，；：！？、,.;:!?]")

# 任意长度都算噪音的推广/声明类
_PROMO_RE = re.compile(
    r"扫描二维码|扫一扫|下载APP|客户端下载|新浪财经APP|海量资讯、精准解读"
    r"|责任编辑\s*[：:]|免责声明|版权声明|未经授权|转载请注明|关注公众号"
    r"|郑重声明|不构成投资建议|风险自担|与本站立场无关"
    r"|炒股就看|金麒麟分析师研报|助您挖掘潜力|新浪财经公众号")

# 以下规则只在「短行」上生效，避免误伤以日期开头的正常段落
_DATE_HEAD_RE = re.compile(r"^\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?|^\d{1,2}[:：]\d{2}(\s|$)")
_LIST_NUM_RE = re.compile(r"^\d{1,2}\s*/\s*\S")          # 滚动列表「01 / 标题」
_FUNC_WORD_RE = re.compile(
    r"^(正文|全文|收起|展开|分享|分享到|评论|点赞|收藏|举报|返回|更多|加载中"
    r"|上一页|下一页|相关链接|相关阅读|相关新闻|热门推荐|推荐阅读|热门评论"
    r"|热门文章|专题推荐|APP专享|VIP课程|广告|扫码)")
_META_KV_RE = re.compile(r"^(来源|作者|记者|编辑|责编|出品|校对|摄影)\s*[：:]")
_SYMBOL_ONLY_RE = re.compile(r"^[\s\d\.\-/:%…·、|]+$")
_CRUMB_RE = re.compile(r"[>›»]")


def _is_noise_line(t):
    """行级噪音判定（与容器无关，纯文本特征）。"""
    if not t:
        return True
    if _PROMO_RE.search(t):
        return True
    n = len(t)
    if _SYMBOL_ONLY_RE.match(t):
        return True
    if n < 45 and _DATE_HEAD_RE.search(t):
        return True
    if n < 60 and (_LIST_NUM_RE.search(t) or _FUNC_WORD_RE.search(t)
                   or _META_KV_RE.search(t)):
        return True
    if n < 40 and _CRUMB_RE.search(t):
        return True
    return False


def _looks_like_prose(line):
    """过滤导航残留：太短且不含中文标点/句号的行，多半是菜单项。"""
    if len(line) >= 40:
        return True
    if len(line) < 12:
        return False
    return bool(_PUNCT_RE.search(line))


def _block_texts(node):
    """收集容器内的「块级文本单元」（纯文本列表，供旧调用点使用）。"""
    return [b["text"] for b in _blocks(node)]


def _blocks(node):
    """收集容器内的块级文本单元，附带 tag 与自身链接密度。

    中文站点大量使用 <div> 而非 <p> 承载正文，故除 <p> 外
    还纳入「不含子块的叶子 div / li / section」，避免父子重复计数。
    """
    out = []
    try:
        els = node.find_all(["p", "li", "div", "section", "blockquote",
                             "h1", "h2", "h3", "h4"])
    except Exception:
        return out
    for el in els:
        if el.name in ("div", "section", "li"):
            if el.find(["p", "li", "div", "section", "blockquote"]):
                continue
        t = _clean_line(el.get_text(" "))
        if not t:
            continue
        out.append({"text": t, "tag": el.name, "ld": _link_density(el),
                    "path": _anc_path(el)})
    return out


def _anc_path(el):
    """祖先链（自根向下的 id 序列），用于判断两个块在 DOM 上是否同宗。"""
    try:
        return [id(a) for a in reversed(list(el.parents))]
    except Exception:
        return []


def _dom_gap(pa, pb):
    """相邻两块的「结构距离」：0 = 同父兄弟；越大说明跨到别的区块去了。"""
    n = 0
    for x, y in zip(pa, pb):
        if x != y:
            break
        n += 1
    return max(0, (len(pa) - n) + (len(pb) - n) - 2)


# 跨区惩罚系数：正文段落彼此同父（gap=0，无惩罚）；
# 文末的「郑重声明」「相关推荐卡片」等挂在另一棵子树上，gap 通常 ≥ 3，
# 惩罚足以抵消其正分，从而被最大子段算法排除在正文区间之外。
_GAP_PENALTY = 45.0
_GAP_CAP = 10


# 块分类：prose 计正分，head（疑似小标题）计 0 分只在区间内保留，noise 计负分
_CLS_PROSE, _CLS_HEAD, _CLS_NOISE = "prose", "head", "noise"


def _classify_block(b):
    t, ld, tag = b["text"], b["ld"], b["tag"]
    if _is_noise_line(t):
        return _CLS_NOISE
    if ld > 0.5:                       # 整块基本都是链接 → 导航/推荐位
        return _CLS_NOISE
    n = len(t)
    if ld <= 0.35 and (n >= 40 or (n >= 12 and _PUNCT_RE.search(t))):
        return _CLS_PROSE
    if ld <= 0.15 and n <= 40 and (tag in ("h1", "h2", "h3", "h4") or n >= 4):
        return _CLS_HEAD           # 小标题：夹在正文中间时保留，落在边缘则被裁掉
    return _CLS_NOISE


def _kadane(scores):
    """最大连续子段。正文是页面中「连续的一段高分块」，
    前后的导航/推荐/尾部推广都是负分，因此最大子段即正文区间。
    并列时不扩张（严格大于才更新），保证区间两端不挂零分小标题。
    """
    best_sum, best_lo, best_hi = 0.0, 0, -1
    cur_sum, cur_lo = 0.0, 0
    for i, s in enumerate(scores):
        if cur_sum <= 0:
            cur_sum, cur_lo = s, i
        else:
            cur_sum += s
        if cur_sum > best_sum:
            best_sum, best_lo, best_hi = cur_sum, cur_lo, i
    return best_sum, best_lo, best_hi


def extract_main_text(html):
    """返回 (text, title, meta)。实现简化版 readability。"""
    if BeautifulSoup is None:
        return "", "", {}
    soup = BeautifulSoup(html or "", "lxml")

    title = ""
    if soup.title and soup.title.string:
        title = _clean_line(soup.title.string)

    meta = {}
    for m in soup.find_all("meta"):
        key = (m.get("property") or m.get("name") or "").lower()
        val = m.get("content") or ""
        if key and val:
            meta[key] = _clean_line(val)

    for tag in soup(list(_DROP_TAGS)):
        tag.decompose()
    # 常见噪音容器（class/id 含 nav/menu/comment/sidebar/footer 等）
    # 注意：decompose() 会让该节点的后代变成"已销毁"状态，若继续遍历到它们，
    # el.get(...) 会抛 'NoneType' object has no attribute 'get'。故先快照再逐个判活。
    noise_re = re.compile(
        r"(^|[-_ ])(nav|menu|sidebar|footer|header|comment|advert|ad-|share|related"
        r"|breadcrumb|crumb|recommend|hotlist|qrcode|toolbar|page-tools|copyright)")
    for el in list(soup.find_all(attrs={"class": True})):
        if getattr(el, "decomposed", False) or el.parent is None:
            continue
        try:
            cls = " ".join(el.get("class") or []).lower()
        except Exception:
            continue
        if noise_re.search(cls):
            el.decompose()

    body = soup.body or soup
    if body is None:
        return "", title, meta

    # 直接在整个 body 的块序列上找最大连续子段，不再「挑容器」：
    # 挑容器的老做法会因为父容器字符总数更大而选中「正文 + 整页尾部」，
    # 这正是新浪样本噪音占比 56% 的根因。
    blocks = _blocks(body)
    if len(blocks) < 2:
        return "", title, meta

    kinds = [_classify_block(b) for b in blocks]
    scores = []
    for idx, (b, k) in enumerate(zip(blocks, kinds)):
        if k == _CLS_PROSE:
            s = float(len(b["text"]))
        elif k == _CLS_HEAD:
            s = 0.0
        else:
            s = -(len(b["text"]) + 25.0)
        if idx > 0:
            gap = _dom_gap(blocks[idx - 1]["path"], b["path"])
            if gap:
                s -= min(gap, _GAP_CAP) * _GAP_PENALTY
        scores.append(s)

    _s, lo, hi = _kadane(scores)
    if hi < lo:
        return "", title, meta

    lines = [blocks[i]["text"] for i in range(lo, hi + 1)
             if kinds[i] != _CLS_NOISE]
    # 去重（很多站点正文会重复渲染一遍摘要）
    seen, uniq = set(), []
    for ln in lines:
        if ln in seen:
            continue
        seen.add(ln)
        uniq.append(ln)
    text = "\n".join(uniq).strip()
    return text[:MAX_TEXT_CHARS], title, meta


def _meta_fallback(title, meta):
    """L2：只拿 og:title / og:description 等摘要信息。"""
    t = meta.get("og:title") or meta.get("twitter:title") or title or ""
    d = (meta.get("og:description") or meta.get("description")
         or meta.get("twitter:description") or "")
    parts = [p for p in (t, d) if p]
    return "\n".join(parts).strip(), t


def _meta_author(meta):
    for k in ("author", "og:article:author", "article:author", "twitter:creator"):
        if meta.get(k):
            return meta[k]
    return ""


def _meta_date(meta):
    for k in ("article:published_time", "og:release_date", "pubdate",
              "publishdate", "date", "og:published_time"):
        if meta.get(k):
            m = re.search(r"\d{4}-\d{2}-\d{2}", meta[k])
            return m.group(0) if m else meta[k][:24]
    return ""


# ============== 站点适配器：B站 ==============

_BV_RE = re.compile(r"(BV[0-9A-Za-z]{10})")


_BILI_REFERER = {"Referer": "https://www.bilibili.com/",
                 "Accept": "application/json, text/plain, */*"}


def _bili_subtitle_text(bvid, cid):
    """拉字幕全文。

    2026-08-09 实测：B站 openapi 对裸服务端请求已返回 HTTP 412（风控），
    即便先访问首页拿到 buvid3 cookie 也未放行。因此字幕只能"尽力尝试"，
    失败时静默返回空串，由调用方降级到简介（auto_meta），绝不报错中断。
    """
    try:
        api = f"https://api.bilibili.com/x/player/v2?bvid={bvid}&cid={cid}"
        _, body, _ = _get(api, headers=_BILI_REFERER)
        j = json.loads(body)
        if j.get("code") != 0:
            return ""
        subs = (((j.get("data") or {}).get("subtitle") or {}).get("subtitles")) or []
        if not subs:
            return ""
        url = subs[0].get("subtitle_url") or ""
        if url.startswith("//"):
            url = "https:" + url
        if not url:
            return ""
        _, sbody, _ = _get(url, headers=_BILI_REFERER)
        sj = json.loads(sbody)
        lines = [(it.get("content") or "").strip() for it in (sj.get("body") or [])]
        return "\n".join([x for x in lines if x])[:MAX_TEXT_CHARS]
    except Exception:
        return ""


def _bili_video_data(html):
    """从视频页 HTML 的 window.__INITIAL_STATE__ 中取 videoData。

    走页面而非 openapi：openapi 有 412 风控，而视频页 HTML 服务端渲染完整
    （2026-08-09 实测 200 / 226KB，含 og:title、og:description 与完整 videoData）。
    """
    for pat in (r"window\.__INITIAL_STATE__\s*=\s*(\{.*?\});\(function",
                r"window\.__INITIAL_STATE__\s*=\s*(\{.*?\});\s*</script>"):
        m = re.search(pat, html or "", re.S)
        if not m:
            continue
        try:
            return (json.loads(m.group(1)) or {}).get("videoData") or {}
        except Exception:
            continue
    return {}


def fetch_bilibili(url):
    m = _BV_RE.search(url or "")
    page_url = url
    if not m:
        # b23.tv 短链：跟随重定向后再取 BV
        try:
            _, _, final = _get(url)
            m = _BV_RE.search(final or "")
            if m:
                page_url = final
        except Exception:
            m = None
    if not m:
        return None
    bvid = m.group(1)

    try:
        status, html, _ = _get(page_url or f"https://www.bilibili.com/video/{bvid}")
    except Exception as e:
        return {"ok": False, "source": "bilibili", "error": f"B站页面访问失败：{e}", "needManual": True}
    if status >= 400:
        return {"ok": False, "source": "bilibili",
                "error": f"B站页面返回 HTTP {status}（可能触发风控）", "needManual": True}

    vd = _bili_video_data(html)
    _t, page_title, meta = extract_main_text(html)

    title = vd.get("title") or meta.get("og:title") or page_title or ""
    title = re.sub(r"_哔哩哔哩_bilibili$", "", title).strip()
    desc = vd.get("desc") or meta.get("og:description") or ""
    author = ((vd.get("owner") or {}).get("name")) or ""
    pub = ""
    try:
        import datetime
        if vd.get("pubdate"):
            pub = datetime.datetime.fromtimestamp(int(vd["pubdate"])).strftime("%Y-%m-%d")
    except Exception:
        pass

    sub = _bili_subtitle_text(bvid, vd.get("cid")) if vd.get("cid") else ""
    if sub and len(sub) >= MIN_BODY_CHARS:
        return {"ok": True, "source": "bilibili", "title": title, "author": author,
                "publishDate": pub, "text": (title + "\n" + sub).strip(),
                "extractMode": "auto_subtitle",
                "note": "基于 UP 主上传的字幕全文提炼"}

    body_text = "\n".join([x for x in (title, desc) if x]).strip()
    if not body_text:
        return {"ok": False, "source": "bilibili", "error": "未取到标题与简介", "needManual": True}
    return {"ok": True, "source": "bilibili", "title": title, "author": author,
            "publishDate": pub, "text": body_text, "extractMode": "auto_meta",
            "note": "未取到该视频字幕（无字幕或 B站接口风控），仅基于标题与简介；"
                    "如需完整提炼可手动粘贴要点"}


# ============== 站点适配器：YouTube ==============

_YT_ID_RE = re.compile(r"(?:v=|youtu\.be/|/embed/|/shorts/)([A-Za-z0-9_-]{11})")


def fetch_youtube(url):
    m = _YT_ID_RE.search(url or "")
    if not m:
        return None
    vid = m.group(1)
    try:
        _, html, _ = _get(f"https://www.youtube.com/watch?v={vid}")
    except Exception as e:
        return {"ok": False, "source": "youtube", "error": f"访问失败：{e}", "needManual": True}

    title, meta = "", {}
    try:
        _t, title, meta = extract_main_text(html)
    except Exception:
        pass
    title = meta.get("og:title") or title
    author = meta.get("og:video:tag") or ""

    # 公开字幕轨（无需登录）
    caption_text = ""
    try:
        mm = re.search(r'"captionTracks":(\[.*?\])', html)
        if mm:
            tracks = json.loads(mm.group(1))
            if tracks:
                base = tracks[0].get("baseUrl") or ""
                base = base.replace("\\u0026", "&")
                if base:
                    _, xml, _ = _get(base)
                    parts = re.findall(r"<text[^>]*>(.*?)</text>", xml, re.S)
                    import html as _htmlmod
                    lines = [_clean_line(_htmlmod.unescape(re.sub(r"<[^>]+>", "", p))) for p in parts]
                    caption_text = "\n".join([x for x in lines if x])[:MAX_TEXT_CHARS]
    except Exception:
        caption_text = ""

    if caption_text and len(caption_text) >= MIN_BODY_CHARS:
        return {"ok": True, "source": "youtube", "title": title, "author": author,
                "publishDate": _meta_date(meta), "text": (title + "\n" + caption_text).strip(),
                "extractMode": "auto_subtitle", "note": "基于公开字幕轨全文提炼"}

    fb, t2 = _meta_fallback(title, meta)
    if fb:
        return {"ok": True, "source": "youtube", "title": t2 or title, "author": author,
                "publishDate": _meta_date(meta), "text": fb, "extractMode": "auto_meta",
                "note": "该视频无公开字幕，仅取到标题与简介"}
    return {"ok": False, "source": "youtube", "error": "未取到字幕或摘要", "needManual": True}


# ============== 站点适配器：抖音 / 小红书（尽力而为） ==============

def fetch_best_effort(url, source):
    """抖音/小红书主壁垒是请求级签名校验（a_bogus / x-s / x-t），与访问频率无关。
    不做签名逆向（维护成本不可控 + 合规风险），只尽力抓 og:meta，失败即转手动。"""
    label = SOURCE_LABELS.get(source, source)
    try:
        _, html, _ = _get(url)
    except Exception as e:
        return {"ok": False, "source": source, "needManual": True,
                "error": f"{label}页面访问失败：{e}"}
    try:
        text, title, meta = extract_main_text(html)
    except Exception:
        text, title, meta = "", "", {}
    if text and len(text) >= MIN_BODY_CHARS:
        return {"ok": True, "source": source, "title": meta.get("og:title") or title,
                "author": _meta_author(meta), "publishDate": _meta_date(meta),
                "text": text, "extractMode": "auto_html"}
    fb, t2 = _meta_fallback(title, meta)
    if fb and len(fb) >= 30:
        return {"ok": True, "source": source, "title": t2, "author": _meta_author(meta),
                "publishDate": _meta_date(meta), "text": fb, "extractMode": "auto_meta",
                "note": f"{label}正文由前端脚本渲染，服务端只取到摘要信息"}
    return {"ok": False, "source": source, "needManual": True,
            "error": f"{label}对服务端抓取有签名校验，未能取到正文。请打开原文复制要点后粘贴到下方。"}


# ============== 通用网页 ==============

def fetch_generic(url, source="generic"):
    try:
        status, html, final = _get(url)
    except Exception as e:
        return {"ok": False, "source": source, "needManual": True, "error": f"访问失败：{e}"}
    if status >= 400:
        return {"ok": False, "source": source, "needManual": True,
                "error": f"目标站点返回 HTTP {status}"}
    try:
        text, title, meta = extract_main_text(html)
    except Exception as e:
        return {"ok": False, "source": source, "needManual": True, "error": f"解析失败：{e}"}

    if text and len(text) >= MIN_BODY_CHARS:
        return {"ok": True, "source": source, "title": meta.get("og:title") or title,
                "author": _meta_author(meta), "publishDate": _meta_date(meta),
                "text": text, "extractMode": "auto_html"}
    fb, t2 = _meta_fallback(title, meta)
    if fb and len(fb) >= 30:
        return {"ok": True, "source": source, "title": t2 or title, "author": _meta_author(meta),
                "publishDate": _meta_date(meta), "text": fb, "extractMode": "auto_meta",
                "note": "未能识别正文主体（可能是前端渲染页面），仅取到摘要信息"}
    return {"ok": False, "source": source, "needManual": True,
            "error": "未能从该页面提取到正文（可能需要登录或由前端脚本渲染）"}


# ============== 对外主入口 ==============

def extract_url(url, manual_text=None):
    """抓取入口。manual_text 非空时直接走 L3 手动模式，不发任何请求。"""
    source = detect_source(url or "") if url else "generic"

    manual = (manual_text or "").strip()
    if manual:
        first = next((ln.strip() for ln in manual.splitlines() if ln.strip()), "")
        return {
            "ok": True, "source": source, "title": first[:80],
            "author": "", "publishDate": "",
            "text": manual[:MAX_TEXT_CHARS], "extractMode": "manual_paste",
            "note": "内容由你手动粘贴",
        }

    ok, err = validate_url(url)
    if not ok:
        return {"ok": False, "source": source, "error": err, "needManual": False}

    try:
        if source == "bilibili":
            r = fetch_bilibili(url)
            if r:
                return r
        elif source == "youtube":
            r = fetch_youtube(url)
            if r:
                return r
        elif source in ("douyin", "xhs"):
            return fetch_best_effort(url, source)
        return fetch_generic(url, source)
    except Exception as e:
        return {"ok": False, "source": source, "needManual": True, "error": f"抓取异常：{e}"}


# ============== CLI（供 data_server.py 以子进程方式调用） ==============
#
# 走子进程而非进程内 import：data_server 可能由不带 requests/bs4 的解释器启动，
# 与既有 fetch_* 处理器保持一致（统一用 SYSTEM_PYTHON 拉起）。
# 参数走 stdin JSON 而非命令行参数：manualText 可能很长且含换行/引号。

def _main():
    import sys
    try:
        params = json.loads(sys.stdin.read() or "{}")
    except Exception:
        params = {}
    try:
        res = extract_url(params.get("url"), params.get("manualText"))
    except Exception as e:                       # 兜底：绝不让子进程裸崩
        res = {"ok": False, "source": "generic", "needManual": True,
               "error": f"抓取异常：{e}"}
    payload = json.dumps(res, ensure_ascii=False)
    # 显式写 utf-8 字节：Windows 控制台默认 GBK，直接 print 中文会乱码
    sys.stdout.buffer.write(payload.encode("utf-8"))
    sys.stdout.buffer.flush()


if __name__ == "__main__":
    _main()
