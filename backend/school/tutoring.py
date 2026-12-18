"""Evidence vocabulary and a bounded teaching summary for a single assistant answer."""
import json


CONCEPTS = {
    'io': ('输入输出', '把一组公开样例拆成输入值、期望输出和实际输出，逐项核对。'),
    'boundary': ('边界条件', '写出最小允许输入，检查首个与末个有效下标。'),
    'loop': ('循环与迭代', '手算两次迭代，分别记下判断条件、变量值和更新结果。'),
    'branch': ('分支判断', '用分别进入两个分支的输入，检查每条路径的输出。'),
    'type': ('类型与数值', '检查参与运算的类型、除法规则及可能的取值范围。'),
    'syntax': ('语法与编译', '从第一条编译诊断开始，核对附近的括号、分号与声明。'),
    'data_structure': ('数据结构', '画出一次操作前后的容器内容，检查读写位置和大小。'),
    'recursion': ('递归', '检查终止条件，并跟踪一次调用的参数变化和返回值。'),
    'complexity': ('复杂度', '估算最大输入下主要操作的次数，再对照题目时限。'),
    'other': ('其他知识点', ''),
    'unknown': ('待补充证据', ''),
}
INTENTS = {'explain': '理解概念', 'debug': '排查程序', 'interpret': '解释反馈',
           'plan': '梳理解题思路', 'other': '其他学习问题'}

MARKER = '\n<<<TUTOR>>>'
SCHEMA_PROMPT = (
    '在自然语言回答后，另起一行写 <<<TUTOR>>> 再输出单行 JSON。前面的正文照常回答用户，'
    '如用户只要求读数字，则正文只写数字。JSON 包含 status(diagnosed 或 needs_evidence)、intent、concept、'
    'evidence（来源编号数组）、next_step（一个具体可执行的中文下一步）。只能引用本轮实际相关来源。'
    '“接下来怎么写”“下一行怎么写”属于续写。能看清代码和要求时，首句告诉用户下一步要写什么；'
    '用户明确问写法时可以给一行对应语言的局部代码，紧接一句理由。把验证放到后面，避免重复用户已经完成的步骤。'
    '“这道题怎么做”先给解题思路。遇到具体报错或输出不符时再定位问题，不能仅凭 WA 判定成因。'
    '优先使用当前题面与用户主动附上的代码，其次使用本轮截图中可读内容。历史和运行记录只用于相关问题。'
    '若截图未标明版本，回答可见内容时直接说“截图中”。仅在确实依赖版本一致性时要求核对。'
    '提示等级控制解释深度：一级简短点拨，二级补充如何验证，三级定位到局部代码。'
    '各等级均可直接说明本轮问到的局部写法，避免附上完整参考程序。'
    '若课程卡片确实用于解释，在 JSON 的 cards 数组列出使用的卡片编号，未采用则填空数组。'
    '课程卡只能提供教学参考，不能证明学生的具体错误。课程卡引用由系统另行显示。'
    '历史材料须服从各自的版本说明。正文尽量在 180 字以内，给 JSON 留出余量。'
)


def visible_answer(text):
    """Hide a partially streamed protocol marker as well as its JSON payload."""
    if MARKER in text:
        return text.split(MARKER, 1)[0].rstrip()
    for length in range(min(len(MARKER) - 1, len(text)), 0, -1):
        if text.endswith(MARKER[:length]):
            return text[:-length]
    return text


def evidence_sources(context, has_image):
    sources = {'question': '本次提问'}
    for field, code, label in (
        ('当前题目', 'problem', '当前题面'), ('手动选中的代码', 'code', '选中代码'),
        ('本人运行', 'run', '本人运行结果'), ('本次提交', 'submission', '正式评测结论'),
        ('学习操作', 'events', '学习操作记录'), ('语音已确认', 'speech', '已确认的语音转写'),
    ):
        if context.get(field):
            sources[code] = label
    if context.get('当前题目', {}).get('公开样例'):
        sources['sample'] = '公开样例'
    if has_image:
        sources['image'] = '本次截图'
    return sources


def teaching_spec(context, sources):
    level = context.get('hint_level', 1)
    return {'等级': level, '本轮来源编号': sources, '意图代码': INTENTS,
            '知识点代码': {k: v[0] for k, v in CONCEPTS.items()}}


def teaching_history(turn):
    history = []
    level = 1
    parent = turn.parent
    context = turn.context
    scope = ('当前页面', 'assignment_id')
    revision = context.get('当前代码版本')
    problem_id = context.get('当前题目', {}).get('编号')
    followup = any(word in turn.question.casefold() for word in (
        '不懂', '不明白', '还是', '再提示', '再给', '下一步', '进一步', '具体', '详细', '举例',
        '接着', '接下来', '继续', '怎么验证', '怎么排查', '哪一行', '哪行', 'more detail', 'still confused'))
    for depth in range(3):
        if not parent or parent.owner_id != turn.owner_id or parent.status != 'succeeded':
            break
        old = parent.context
        if (any(old.get(key) != context.get(key) for key in scope)
                or old.get('当前题目', {}).get('编号') != problem_id):
            break
        old_revision = old.get('当前代码版本')
        old_language, new_language = old.get('编辑器语言'), context.get('编辑器语言')
        if ((revision or old_revision) and revision != old_revision
                or old_language and new_language and old_language != new_language):
            history.append({'版本说明': '较早轮次属于不同或未经核对的代码版本，已省略。请以本轮材料重新判断。'})
            break
        if depth == 0 and problem_id and followup:
            prior = old.get('diagnosis', {})
            if prior.get('level') in (1, 2, 3) and prior.get('status') == 'diagnosed':
                level = min(3, prior['level'] + 1)
        entry = {'问题': parent.question, '回答': parent.answer[:1200]}
        if revision and revision == old_revision:
            entry['版本说明'] = '与当前代码版本相同，属于此前对话'
            entry['曾附代码'] = old.get('手动选中的代码', '')[:1200]
        else:
            entry['版本说明'] = '历史提问，代码版本未记录，仅供理解追问，禁止用来定位当前代码。'
        history.append(entry)
        parent = parent.parent
    return history[::-1], context.get('hint_level', level)


def diagnostic(status, concept, intent, sources, level, next_step):
    label, card = CONCEPTS[concept]
    return {'status': status, 'concept': concept, 'concept_label': label, 'intent': intent,
            'intent_label': INTENTS[intent], 'level': level, 'evidence': sources, 'next_step': next_step,
            'knowledge_card': card if status == 'diagnosed' else ''}


def parse_tutor_reply(raw, sources, level, cards=None):
    answer, marker, meta = raw.partition(MARKER)
    answer = answer.strip()
    if not answer:
        raise ValueError('empty teaching answer')
    try:
        data = json.loads(meta) if marker else {}
        intent, concept, status = data['intent'], data['concept'], data['status']
        if intent not in INTENTS or concept not in CONCEPTS or status not in ('diagnosed', 'needs_evidence'):
            raise ValueError()
        refs = data['evidence']
        if not isinstance(refs, list) or not refs or not all(isinstance(k, str) and k in sources for k in refs):
            raise ValueError()
        step = data['next_step']
        if not isinstance(step, str) or not step.strip():
            raise ValueError()
        if status == 'diagnosed' and (concept == 'unknown' or not set(refs) - {'question', 'problem', 'sample', 'submission'}):
            status = 'needs_evidence'
        if status == 'needs_evidence':
            concept = 'unknown'
        result = diagnostic(status, concept, intent, [sources[k] for k in dict.fromkeys(refs)],
                            level, step.strip()[:360])
        used = data.get('cards', [])
        if cards and isinstance(used, list):
            result['course_cards'] = [ed for key, ed in cards.items() if key in used]
        return answer, result
    except (ValueError, TypeError, KeyError):
        # A useful prose answer can survive an invalid attachment, but it is not scored as a diagnosis.
        return answer, diagnostic('unavailable', 'unknown', 'other', [], level, '')


def version_conflict(context, sources):
    reason = '；'.join(context['材料冲突'])
    step = '请用当前草稿重新运行一次公开样例，并附上最新运行结果或同一版本的代码选区。'
    answer = f'现有材料的版本不一致（{reason}）。{step}'
    return answer, diagnostic('needs_evidence', 'unknown', 'debug', list(sources.values()),
                              context.get('hint_level', 1), step)
