"""roadmap_lists.py — ROADMAP 旁边两份平级清单的判据：backlog 条目协议与 ideas 流出机制。

由 check_roadmap.py 导入调用，不单独跑；判据与级别见 live-roadmap references/rules.md
§5.1（backlog）与 §3.2（ideas）。与 gen_archive_index.py 一样是 check_roadmap.py 的
同组件：三个文件一起装（meta/install.md），漏拷本文件 check_roadmap 报 ERROR(lists-missing)。

拆成独立模块的理由：两份清单的判据与 ROADMAP 本体判据互不调用，放在一个文件里
只会让它越长越难读；消费项目的单文件行数棘轮也挡着它继续变长。
"""
import re
from datetime import date
from pathlib import Path

try:
    import gen_archive_index as _gen
except ImportError:
    # 缺 gen 时 check_roadmap 已报 gen-missing；这里只退回默认文件名让 ideas 判据还能跑
    _gen = None

# ---- 8.0：backlog 条目协议（rules.md §5.1）----
BACKLOG_ITEM_CAP = 500          # 单条上限；不设条目数上限、不设全文线
BACKLOG_STALE_DAYS = 30         # 登记日距今超此天数报 WARN（12.0 起 90→30：越界条目的特征就是一直做不掉）
# 12.0：行首标记 = 归属字母 + 编号。字母判据是「拍板之后谁动手」，编号全局唯一、
# 只增不复用；归属变了只换字母、数字不动（D12 拍完板改 A12）。
BACKLOG_OWNERS = {"A": "agent 直接做", "D": "等项目主人拍板", "Y": "只有项目主人能做",
                  "VA": "上线验收、agent 只读查", "VY": "上线验收、项目主人看"}
# 12.3：V 前缀 = 上线验收，第二个字母照旧答谁动手。没有 VD——验收没有「等拍板」这一态，
# 拍板发生在验收出结果之后，那是另起的一条。
BACKLOG_ID_RE = re.compile(r"(VA|VY|A|D|Y)([1-9]\d*)")
BACKLOG_COUNTER_RE = re.compile(r"下一个编号：([1-9]\d*)")
BACKLOG_DATE_RE = re.compile(r"（(\d{4}-\d{2}-\d{2}) 记）")
BACKLOG_MALFORMED_RE = re.compile(r"^(?:[*+][ \t]|[-*+]\S|@|(?:V[ADY]|[ADY])[1-9]\d*[ \t])")
# 验收日紧跟编号：固定位置才能让 `grep '〔可验收' | sort -k4` 这类手工排序也成立。
# 取决于部署日的写「部署后 N 天」，部署那次收工改成日期。
BACKLOG_VERIFY_RE = re.compile(r"〔可验收 (?:(\d{4}-\d{2}-\d{2})|部署后 (\d+) 天)〕")
# 过了可验收日这么多天还在 = 验收逾期没看。V 条目不走登记日 30 天的陈旧线：
# 它们登记时就知道要等，等到 11 月的验收在 10 月登记是正常的，按登记日报是误报。
BACKLOG_VERIFY_OVERDUE_DAYS = 7
BACKLOG_HRULE_RE = re.compile(r"^([-*_])\1{2,}[ \t]*$")
BACKLOG_GROUP_RE = re.compile(r"^[ \t]{0,3}#{2,6}[ \t]")
BACKLOG_FENCE_RE = re.compile(r"^[ \t]*(?:```|~~~)")   # 围栏内是代码，不参与结构判据
# 8.3：本项目全局纪律词表（可选），放 backlog.md 同目录，每行一个正则。
BACKLOG_DISCIPLINE_REL = "backlog-discipline.txt"



def split_backlog_items(lines):
    """按行首 '- ' 切条目，缩进续行归属上一条，空行结束当前条目。

    返回 [(首行号, 条目全文)]。不用 '- [ ]' checkbox 做边界——8.0 起
    条目不带 checkbox（rules.md §5.1）。
    """
    items, cur, start = [], None, 0
    for i, line in enumerate(lines, 1):
        if line.startswith("- "):
            if cur is not None:
                items.append((start, "\n".join(cur)))
            cur, start = [line], i
        elif cur is not None and line[:1] in (" ", "\t") and line.strip():
            cur.append(line)
        elif cur is not None:
            items.append((start, "\n".join(cur)))
            cur = None
    if cur is not None:
        items.append((start, "\n".join(cur)))
    return items


def _body_lines(item):
    """产出条目的正文行，跳过围栏内的代码——与平铺检查同一套 fence 判据。

    词面检查只该看人写的散文：围栏里放的是命令与配置片段，`pnpm gate` 出现在
    一条待办的复现命令里是正常的，报它既误伤又误导。
    """
    in_fence = False
    for line in item.split("\n"):
        if BACKLOG_FENCE_RE.match(line):
            in_fence = not in_fence
            continue
        if not in_fence:
            yield line


def load_discipline_patterns(root: Path, report):
    """读本项目的全局纪律词表（`backlog.md` 同目录的 `backlog-discipline.txt`）。

    **文件不存在 = 本项目没配这条判据，整条跳过**，与「`backlog.md` 不存在则整组
    跳过」同一模式。词表不进库版是刻意的：每个项目的全局纪律各不相同——TimeData
    是 worktree 固定槽位 + pnpm gate，别的项目八竿子打不着——**库版塞一份词表
    进去，等于逼每个消费项目去改脚本常量，而改了发行文件就是永久本地偏离，
    此后年年跟版年年手工合并**（TimeData 2026-08 实况即如此：它那条 8.1 本地
    判据把 adoption-log 的〔超前〕标记钉了整整一版，整份覆盖就会把它删掉）。
    配置外置之后，脚本对所有项目逐字节相同，换版直接整份覆盖。

    每行一个正则，`#` 开头是注释、空行跳过。正则编译不了报 ERROR 而不是静默
    忽略——静默等于这条判据凭空消失，而人还以为它在跑。
    """
    p = root / BACKLOG_DISCIPLINE_REL
    if not p.is_file():
        return []
    patterns = []
    for i, raw in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        try:
            patterns.append(re.compile(line))
        except re.error as exc:
            report("error", "discipline-schema",
                   f"{BACKLOG_DISCIPLINE_REL}:{i} 不是合法正则（{exc}）——"
                   f"这一条不会生效，修好或删掉：{line[:40]}")
    return patterns


def check_backlog(root: Path, report, today=None):
    """backlog.md 的条目协议（8.0，rules.md §5.1）。文件不存在则整组跳过。

    返回验收队列：VA/VY 条目按可验收日排好的 (排序键, 日子, 状态, 编号, 标题)。
    """
    p = root / "backlog.md"
    if not p.is_file():
        return []
    today = today or date.today()
    discipline = load_discipline_patterns(root, report)
    lines = p.read_text(encoding="utf-8").replace("\r\n", "\n").split("\n")

    # 平铺：正文不许有 ## 分组。归属靠 @ 标记表达，分组要倒贴换组/维护/机检三笔成本；
    # 按来源时间分组更有害：它掩盖「一半条目落在同一对象上」这个事实（rules.md §5.1）。
    # 无例外——backlog 不留台账节（rules.md §5.1）。
    # 围栏内的行是代码不是 markdown 结构——`## 服务端` 在围栏里是配置片段，
    # 报「出现分组标题」既误伤又误导。GROUP 判据放宽到缩进 3 空格后（8.0 修订），
    # 列表内围栏（必须缩进）恰好落进匹配面，这道门是必须的。
    in_fence = False
    for i, line in enumerate(lines, 1):
        if BACKLOG_FENCE_RE.match(line):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        if BACKLOG_GROUP_RE.match(line):
            report("error", "backlog-no-group",
                   f"backlog.md:{i} 出现分组标题「{line.lstrip(' \t#').strip()}」"
                   f"——backlog 一律平铺，归属靠 @ 标记（rules.md §5.1）")
        if BACKLOG_MALFORMED_RE.match(line) and not BACKLOG_HRULE_RE.match(line):
            report("error", "backlog-malformed",
                   f"backlog.md:{i} 这行像条目但不是合法条目——条目必须以 '- ' "
                   f"（横线 + 一个空格）开头（rules.md §5.1）：{line[:40]}")

    items = split_backlog_items(lines)

    # 末尾禁挂块（8.1，rules.md §5.1「整份文件只有三部分」）：已关闭的 checklist、
    # 历史结论、遗留提醒都爱藏在最后一条之后——它们躲得过全部条目判据，因为
    # split_backlog_items 只认 '- ' 开头的行（rules.md §5.1「为什么文件级也要管」）。
    # 只报第一处，一个块不刷十行。
    if items:
        last_start, last_item = items[-1]
        last_end = last_start + len(last_item.splitlines()) - 1  # 条目占到的末行
        for i, line in enumerate(lines[last_end:], last_end + 1):
            if line.strip():
                report("error", "backlog-trailing-content",
                       f"backlog.md:{i} 最后一条条目之后还有内容——backlog 只有"
                       f"「标题 + 引言 + 条目列表」三部分；有价值的按三分法送出去，"
                       f"没价值的直接删（rules.md §5.1）：{line.strip()[:40]}")
                break

    # 编号（12.0，rules.md §5.1）：对话里要能说「做 A12」指到唯一一条——登记日
    # 同日常有多条、位置随删行漂，两者都指不准。计数器放引言而不是取「现有最大号
    # +1」：最大号那条做完删掉后下一条就会复用它，提交信息里的旧引用从此指错条目。
    counter = None
    first_item = items[0][0] if items else len(lines) + 1
    for line in lines[:first_item - 1]:
        if m := BACKLOG_COUNTER_RE.search(line):
            counter = int(m.group(1))
            break
    if items and counter is None:
        report("error", "backlog-id-counter",
               "backlog.md 引言里缺计数器「下一个编号：<n>」——新条目从它取号、"
               "取完加一；编号只增不复用（rules.md §5.1）")
    seen_ids = {}
    queue = []

    for lineno, item in items:
        head = item.split("\n", 1)[0]
        bid, _, after = head[2:].partition(" ")
        idm = BACKLOG_ID_RE.fullmatch(bid)
        if not idm:
            owners = " / ".join(f"{k}={v}" for k, v in BACKLOG_OWNERS.items())
            report("error", "backlog-id",
                   f"backlog.md:{lineno} 行首 '- ' 后须紧跟「归属字母 + 编号」（{owners}），"
                   f"编号从引言计数器取（rules.md §5.1）：{head[:40]}")
        else:
            n = int(idm.group(2))
            if n in seen_ids:
                report("error", "backlog-id-dup",
                       f"backlog.md:{lineno} 编号 {n} 与第 {seen_ids[n]} 行重复（字母不同也算）"
                       f"——一个编号只指一条（rules.md §5.1）：{head[:40]}")
            else:
                seen_ids[n] = lineno
            if counter is not None and n >= counter:
                report("error", "backlog-id-counter",
                       f"backlog.md:{lineno} 编号 {n} 不小于计数器 {counter}"
                       f"——取号后计数器没跟着加一，下一条会撞号（rules.md §5.1）")

        # 复述全局工程纪律 = 两处漂移：正本在项目根 AGENTS.md，改了那边没人会
        # 回来改这里，于是 backlog 里躺着一条过期的规矩。backlog 只登记「这一件
        # 事本身」。**WARN 不挡门**：这是文风治理，误报的代价不该是阻断。
        # 每条只报第一处命中，一个条目不刷十行（同 backlog-trailing-content）。
        for line in _body_lines(item):
            m = next((m for pat in discipline if (m := pat.search(line))), None)
            if m:
                report("warn", "backlog-global-discipline",
                       f"backlog.md:{lineno} 条目复述了全局纪律「{m.group(0)}」"
                       f"——正本在 AGENTS.md，backlog 只登记这一件事本身"
                       f"（rules.md §5.1）：{head[:40]}")
                break

        if len(item) > BACKLOG_ITEM_CAP:
            report("error", "backlog-item-size",
                   f"backlog.md:{lineno} 条目 {len(item)} 字符 > {BACKLOG_ITEM_CAP}"
                   f"——明细外提 notes/ 只留指针，或升格 ROADMAP 主题；"
                   f"压缩措辞不是合法动作（rules.md §5.1）：{head[:40]}")

        verify_due = _verify_entry(lineno, idm, bid, after, head, today, report, queue)

        m = BACKLOG_DATE_RE.search(item)
        if not m:
            report("error", "backlog-item-date",
                   f"backlog.md:{lineno} 条目缺登记日「（YYYY-MM-DD 记）」"
                   f"——路线 A 的 backlog 不入 git，这是唯一的时间锚"
                   f"（rules.md §5.1）：{head[:40]}")
            continue
        try:
            logged = date.fromisoformat(m.group(1))
        except ValueError:
            report("error", "backlog-item-date",
                   f"backlog.md:{lineno} 登记日不是合法日期：{m.group(1)}")
            continue

        age = (today - logged).days
        if age < 0:
            report("error", "backlog-item-date",
                   f"backlog.md:{lineno} 登记日 {m.group(1)} 在未来（今天 {today}）"
                   f"——登记日是问题被发现的日子（rules.md §5.1）：{head[:40]}")
            continue
        # 有验收日的 V 条目由逾期判据管：登记时就知道要等，按登记日算陈旧是误报
        if age > BACKLOG_STALE_DAYS and verify_due is None:
            report("warn", "backlog-stale",
                   f"backlog.md:{lineno} 条目已登记 {age} 天（> {BACKLOG_STALE_DAYS}）"
                   f"——多半不是拿起来就能改的小事：过一遍准入三问，分流到 ROADMAP / "
                   f"ideas 或拆小（rules.md §5.1）：{head[:40]}")
    return sorted(queue)


def _verify_entry(lineno, idm, bid, after, head, today, report, queue):
    """上线验收条目（13.0，rules.md §5.1）：验收日格式、逾期提醒、进队列。

    返回该条的可验收日；没有日期（非 V 条目 / 写的是「部署后 N 天」/ 格式错）返回
    None——调用方据此决定还走不走登记日的陈旧线。
    """
    is_v = bool(idm) and idm.group(1).startswith("V")
    vm = BACKLOG_VERIFY_RE.match(after)
    if not is_v:
        if "〔可验收" in head:
            report("error", "backlog-verify-date",
                   f"backlog.md:{lineno} 带〔可验收〕的条目行首须是 VA / VY——"
                   f"否则排不进验收队列（rules.md §5.1）：{head[:40]}")
        return None
    if not vm:
        report("error", "backlog-verify-date",
               f"backlog.md:{lineno} {bid} 编号后须紧跟〔可验收 YYYY-MM-DD〕或〔可验收 部署后 N 天〕"
               f"——验收条目没有日子就排不进队列（rules.md §5.1）：{head[:40]}")
        return None
    t = re.search(r"\*\*([^*]+)\*\*", after)
    title = (t.group(1) if t else after[vm.end():].strip())[:30]
    if vm.group(2) is not None:
        queue.append(((1, int(vm.group(2))), f"部署后 {vm.group(2)} 天", "等部署", bid, title))
        return None
    try:
        due = date.fromisoformat(vm.group(1))
    except ValueError:
        report("error", "backlog-verify-date",
               f"backlog.md:{lineno} {bid} 可验收日不是合法日期：{vm.group(1)}")
        return None
    late = (today - due).days
    if late > BACKLOG_VERIFY_OVERDUE_DAYS:
        status = f"逾期 {late} 天"
        report("warn", "backlog-verify-overdue",
               f"backlog.md:{lineno} {bid} 过了可验收日 {late} 天（> {BACKLOG_VERIFY_OVERDUE_DAYS}）还在"
               f"——看完删行，或改日子并在正文写明在等什么（rules.md §5.1）：{title}")
    else:
        status = "已到" if late >= 0 else "未到"
    queue.append(((0, due.toordinal()), due.isoformat(), status, bid, title))
    return due


def format_verify_queue(queue):
    """验收队列的打印行：首行是标题，其余一条一行「日子  状态  编号 标题」。"""
    n_due = sum(1 for _, _, st, _, _ in queue if st not in ("未到", "等部署"))
    head = f"验收队列（{len(queue)} 条，按可验收日；已到期 {n_due}）："
    return [head] + [f"{when}  {st}  {bid} {title}" for _, when, st, bid, title in queue]


# ── ideas.md 的流出机制（12.1，rules.md §3.2）──────────────────────────
# ideas 允许堆积、不设体量线，但**堆积不等于只进不出**：文档里本来就写着三条
# 流出规则（表头「主题归档后删条」、条目里的触发条件与复查日期），全部靠人记得
# 执行，于是一条都没执行（来历见 meta/changelog.md 12.1）。
#
# **这组全是 warn，不拦门禁**。但检出项不另起警告行，而是汇进 main 的「该处置」
# 清单：孤立的 WARN 会被跳过，印进清单才会被读——清单是收工时用来决定下一步的
# 东西，警告不是。
IDEAS_SINK_MONTHS = 6          # 否决类超过这个月数且无重开路径 → 该沉进 ideas-archive
IDEAS_ITEM_RE = re.compile(r"^- \*\*([^*]+)\*\*[:：]")
IDEAS_STRAY_RE = re.compile(r"^[-*+] ")   # 已处置区里像条目、却不合上面格式的行
IDEAS_TOPIC_RE = re.compile(r"主题\s*`([A-Za-z0-9_-]+)`")
IDEAS_REVIEW_RE = re.compile(r"\*\*复查日期\s*(\d{4}-\d{2}-\d{2})")
# **只认字段形式的重开路径**，不认裸词：已消化那几条写的是「不留重开条件。」，
# 按裸词匹配会把明说自己死透了的条目判成活的，一条都沉不下去。
IDEAS_REOPEN_RE = re.compile(r"(重开条件|触发条件|重开所需|重开切入点)[^。\n:：]{0,24}[:：]")
DATE_RE = re.compile(r"(\d{4})-(\d{2})-(\d{2})")
# 「已立主题」条的主题是否已归档，看归档索引主卷 + 全量卷（单一来源：文件名归 gen）
IDEAS_ARCHIVE_INDEXES = ((_gen.MAIN_INDEX, _gen.FULL_INDEX) if _gen
                         else ("ROADMAP-archive.md", "archive/roadmap-index-full.md"))


def split_ideas_items(lines):
    """已处置区按 `- **<处置>**：` 切条。

    返回 (items, strays)：items 是 (首行号, 首行, 全文行) 三元组；strays 是已处置区里
    以列表符开头、却不合条目格式的行号——判据认不到它们，得报出来而不是静默跳过。
    """
    items, strays, cur, start = [], [], None, 0
    seen_disposed = False
    for i, line in enumerate(lines, 1):
        if line.startswith("## "):
            seen_disposed = line.startswith("## 已处置")
            if cur:
                items.append((start, cur[0], cur))
                cur = None
            continue
        if not seen_disposed:
            continue
        if IDEAS_ITEM_RE.match(line):
            if cur:
                items.append((start, cur[0], cur))
            cur, start = [line], i
        elif IDEAS_STRAY_RE.match(line):
            # 结束当前条：不让格式不对的那条的正文（可能带重开条件）并进上一条
            if cur:
                items.append((start, cur[0], cur))
                cur = None
            strays.append(i)
        elif cur is not None:
            cur.append(line)
    if cur:
        items.append((start, cur[0], cur))
    return items, strays


def check_ideas(root: Path, report, today=None):
    """检出该流出的 ideas 条目，返回「该处置」清单。文件不存在则整组跳过。"""
    p = root / "ideas.md"
    if not p.is_file():
        return []
    today = today or date.today()
    lines = p.read_text(encoding="utf-8").replace("\r\n", "\n").split("\n")
    archived = ""
    for name in IDEAS_ARCHIVE_INDEXES:
        f = root / name
        if f.is_file():
            archived += f.read_text(encoding="utf-8")

    items, strays = split_ideas_items(lines)
    if strays:
        shown = ", ".join(str(n) for n in strays[:5]) + (" …" if len(strays) > 5 else "")
        report("warn", "ideas-unparsed",
               f"ideas.md「已处置」区 {len(strays)} 条不合条目格式 `- **<处置>**：`（行 {shown}）"
               f"——流出判据认不到它们，等于这几条永远不会被提醒（rules.md §3.2）")

    due = []
    for lineno, head, body_lines in items:
        kind = IDEAS_ITEM_RE.match(head).group(1).strip()
        body = "\n".join(body_lines)
        # 取第二个 **…** 段（第一个是处置类型），不是按「：」切——按切法截出来的
        # 尾巴会挂着 `**（`，清单里一排毛刺。
        _t = re.findall(r"\*\*([^*]+)\*\*", head)
        title = (_t[1] if len(_t) > 1 else head.lstrip("- "))[:30]

        # ① 主题归档后删条（ideas.md 表头的规则，从来没人执行过）
        if kind.startswith("已立主题"):
            m = IDEAS_TOPIC_RE.search(head)
            if m and m.group(1) in archived:
                due.append(("删条", f"{title}（主题 {m.group(1)} 已归档）"))
                report("warn", "ideas-archived-topic",
                       f"ideas.md:{lineno} 标「已立主题」但主题 `{m.group(1)}` 已在归档索引里"
                       f"——表头规则「主题归档后删条（历史沿革接手）」：{title}")
                continue

        # ② 复查日期到期 → 该重估（到期就重估，不问卡点消没消失）
        m = IDEAS_REVIEW_RE.search(body) or IDEAS_REVIEW_RE.search(head)
        if m:
            y, mo, d = m.group(1).split("-")
            if date(int(y), int(mo), int(d)) <= today:
                due.append(("重估", f"{title}（复查日期 {m.group(1)} 已到）"))
                report("warn", "ideas-review-due",
                       f"ideas.md:{lineno} 复查日期 {m.group(1)} 已到（今天 {today}）"
                       f"——到期无论卡点是否消失都重估一次：{title}")
            continue        # 有复查日期 = 有活的重开路径，不进沉底判定

        # ③ 没有任何重开路径的死条目 → 沉进 ideas-archive.md
        if IDEAS_REOPEN_RE.search(body):
            continue
        sinkable = kind.startswith("已消化")
        if not sinkable and kind.startswith("否决"):
            ds = [date(int(a), int(b), int(c)) for a, b, c in DATE_RE.findall(head)]
            if ds and (today - max(ds)).days > IDEAS_SINK_MONTHS * 30:
                sinkable = True
        if sinkable:
            due.append(("沉底", f"{title}（{kind}，无重开路径）"))
            report("warn", "ideas-sinkable",
                   f"ideas.md:{lineno} 「{kind}」且无重开路径——可搬进 ideas-archive.md"
                   f"（**搬家不删除**，archive 仍可 grep）：{title}")
    return due
