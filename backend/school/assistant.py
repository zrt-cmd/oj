"""Read-only school tools and authenticated asynchronous tutoring."""
import base64
import binascii
import hashlib
import json
from uuid import uuid4

import redis
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.db.models import Count, F
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import NotFound, Throttled, ValidationError
from rest_framework.generics import get_object_or_404
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from .ai import LOOKUPS
from .exceptions import ServiceUnavailable
from .judge_languages import LANGUAGES
from .media_store import exchange
from .models import AssistantTurn, Classroom, Run, Submission, User
from .services import publish, user_progress, visible_assignments, visible_problems
from .tasks import answer_assistant


class PracticeEvent(serializers.Serializer):
    kind = serializers.ChoiceField(choices=['edit', 'run', 'submit'])
    time = serializers.DateTimeField()
    version = serializers.RegexField('^[0-9a-f]{64}$')


class Question(serializers.Serializer):
    id = serializers.UUIDField()
    question = serializers.CharField(max_length=2000)
    page = serializers.ChoiceField(choices=['首页', '高校空间', '云码空间'])
    parent = serializers.UUIDField(required=False)
    problem = serializers.IntegerField(min_value=1, required=False)
    language = serializers.ChoiceField(choices=list(LANGUAGES), required=False)
    selection = serializers.CharField(max_length=8000, trim_whitespace=False, required=False)
    run = serializers.UUIDField(required=False)
    submission = serializers.UUIDField(required=False)
    image = serializers.CharField(max_length=750000, required=False)

    code_revision = serializers.RegexField('^[0-9a-f]{64}$', required=False)
    attached_revision = serializers.RegexField('^[0-9a-f]{64}$', required=False)
    selection_line = serializers.IntegerField(min_value=1, max_value=1000000, required=False)
    events = PracticeEvent(many=True, max_length=12, required=False)
    image_source = serializers.ChoiceField(choices=['screen', 'upload'], required=False)
    image_revision = serializers.RegexField(r'^(unknown|previous|current|[0-9a-f]{64})$', required=False)
    hint_level = serializers.IntegerField(min_value=1, max_value=3, required=False)
    voice_confirmed = serializers.BooleanField(required=False)
    assignment = serializers.IntegerField(min_value=1, required=False)

    def validate_image(self, value):
        prefix = 'data:image/png;base64,'
        try:
            if not value.startswith(prefix):
                raise ValueError()
            raw = base64.b64decode(value[len(prefix):], validate=True)
            if raw[:16] != b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR' or len(raw) < 45:
                raise ValueError()
            if not all(1 <= int.from_bytes(raw[i:i+4], 'big') <= 1600 for i in (16, 20)):
                raise ValueError()
            # Canvas strips document metadata; enforce the same boundary for direct API uploads.
            image = bytearray(raw[:8])
            pos, seen_data = 8, False
            while pos + 12 <= len(raw):
                length = int.from_bytes(raw[pos:pos+4], 'big')
                kind = raw[pos+4:pos+8]
                end = pos + 12 + length
                if end > len(raw) or binascii.crc32(raw[pos+4:end-4]) != int.from_bytes(raw[end-4:end], 'big'):
                    raise ValueError()
                if kind == b'IHDR' and (pos != 8 or length != 13):
                    raise ValueError()
                if kind in (b'IHDR', b'PLTE', b'tRNS', b'IDAT', b'IEND'):
                    image.extend(raw[pos:end])
                elif not (kind[0] & 0x20):
                    raise ValueError()
                seen_data |= kind == b'IDAT' and length > 0
                if kind == b'IEND':
                    if length or not seen_data:
                        raise ValueError()
                    # Ignore all bytes after IEND. Only transfer chunks required to display the pixels.
                    return prefix + base64.b64encode(image).decode('ascii')
                pos = end
            raise ValueError()
        except (ValueError, binascii.Error):
            raise serializers.ValidationError('请重新选择一张有效的截图。')


def reply(answer, link):
    return {'status': 'succeeded', 'source': '平台查询', 'answer': answer, 'link': link}


def school_lookup(user, question):
    """Facts come from the same scoped records that power the two spaces."""
    if '作业' in question and any(w in question for w in ('我的', '我有', '我教', '哪些', '多少', '截止', '待办', '未完成', '没完成', '本周', '这周', '要交', '列表')):
        teacher = user.role == 'teacher'
        works = visible_assignments(user).filter(classroom__teacher=user) if teacher else (
            visible_assignments(user).filter(classroom__students=user, published=True))
        works = works.annotate(total=Count('problems', distinct=True))
        if not teacher:
            done = Submission.objects.filter(owner=user, assignment__in=works, status='succeeded',
                                             verdict='AC', problem__assignments=F('assignment_id'))
            passed = dict(done.values('assignment_id').annotate(n=Count('problem_id', distinct=True))
                          .values_list('assignment_id', 'n'))
        lines = []
        now = timezone.localtime()
        week_only = '本周' in question or '这周' in question
        todo_only = any(w in question for w in ('未完成', '没完成', '待办', '还没', '要交'))
        for work in works.order_by(F('due_at').asc(nulls_last=True), 'pk'):
            date = timezone.localtime(work.due_at) if work.due_at else None
            if week_only and (not date or date.isocalendar()[:2] != now.isocalendar()[:2]):
                continue
            if teacher:
                state = '已发布' if work.published else '草稿'
            else:
                count = passed.get(work.id, 0)
                if todo_only and work.total and count == work.total:
                    continue
                state = f'通过 {count}/{work.total} 题'
            due = date.strftime('%m-%d %H:%M') if date else '未设截止'
            lines.append(f'{work.title}（{work.classroom.name}） · {state} · {due}')
            if len(lines) == 8:
                break
        return reply('按截止时间列出，最多显示 8 份：\n' + '\n'.join(lines) if lines else
                     '当前账号没有符合条件的作业。', 'campus')
    if '班级' in question and any(w in question for w in ('我', '哪些', '多少', '几个', '名单')):
        classes = Classroom.objects.filter(teacher=user) if user.role == 'teacher' else user.classrooms.all()
        names = list(classes.order_by('name').values_list('name', flat=True)[:12])
        return reply('你的班级：' + '、'.join(names) if names else '你目前还没有班级。', 'campus')
    if any(w in question for w in ('我的进度', '做了多少', '通过了几', '通过多少', '刷题进度', '通过几道')):
        p = user_progress(user)
        return reply(f'当前题库共 {p["total"]} 题，你已通过 {p["solved"]} 题，'
                     f'尝试但未通过 {p["attempted"] - p["solved"]} 题，尚未尝试 {p["unsolved"]} 题。', 'code')
    if '语言' in question and any(w in question for w in ('选', '换', '切', '哪', '支持')):
        return reply('打开云码空间，先选一道题，在「代码编辑」标题旁点击语言选择框。'
                     '支持 Python 3、C、C++、Java、JavaScript、TypeScript、Go、Rust、C# 和 Kotlin。', 'code')
    return None


def evidence_for(user, data):
    evidence = {'当前页面': data['page']}
    problem_id = data.get('problem')
    revision = data.get('code_revision')
    assignment_id = data.get('assignment')
    submission_assignment_id = None
    conflicts = []
    if revision:
        evidence['当前代码版本'] = revision
    if data.get('hint_level'):
        evidence['hint_level'] = data['hint_level']
    if data.get('voice_confirmed'):
        evidence['语音已确认'] = True
    if data.get('events') and problem_id:
        evidence['学习操作'] = [{**item, 'time': item['time'].isoformat()} for item in data['events']]
    if data.get('selection'):
        if data.get('selection_line'):
            evidence['选区起始行'] = data['selection_line']
        if revision and data.get('attached_revision') and revision != data['attached_revision']:
            conflicts.append('所选代码来自先前的编辑版本，请重新选择对应代码。')
    if data.get('image'):
        evidence['截图来源'] = '学生共享画面' if data.get('image_source') == 'screen' else '学生上传'
        version = data.get('image_revision', 'unknown')
        evidence['截图版本'] = version
        if version == 'previous' or (revision and len(version) == 64 and version != revision):
            conflicts.append('截图来自旧版本，请重新运行当前代码并附上新的结果。')
    if data.get('run'):
        run = get_object_or_404(Run, pk=data['run'], owner=user)
        if data.get('problem', run.problem_id) != run.problem_id:
            raise ValidationError('本次运行与当前题目不匹配。')
        evidence['本人运行'] = {'语言': run.language, '状态': run.status, '程序输出': str((run.result or {}).get('stdout', ''))[:1800],
                            '诊断': str((run.result or {}).get('stderr', ''))[:1800], '执行结论': (run.result or {}).get('sandbox_status'),
                            '公开样例匹配': (run.result or {}).get('matched')}
        run_revision = hashlib.sha256(run.code.encode()).hexdigest()
        evidence['本人运行'].update({'编号': str(run.id), '代码版本': run_revision})
        if revision and (run_revision != revision or data.get('language', run.language) != run.language):
            conflicts.append('所附运行记录与当前编辑器版本不同，请重新运行当前代码。')
        problem_id = run.problem_id
    if data.get('submission'):
        submission = get_object_or_404(Submission, pk=data['submission'], owner=user)
        if problem_id and problem_id != submission.problem_id:
            raise ValidationError('本次提交与当前题目不匹配。')
        problem_id = submission.problem_id
        submission_assignment_id = submission.assignment_id
        evidence['本次提交'] = {'语言': submission.language, '状态': submission.status,
                            '结论': submission.verdict, '题面版本': submission.snapshot.get('version')}
        evidence['本次提交']['编号'] = str(submission.id)
        if revision and ((submission.source_sha256 or hashlib.sha256(submission.code.encode()).hexdigest()) != revision
                         or data.get('language', submission.language) != submission.language):
            conflicts.append('所附评测属于另一份代码，请确认要讨论的版本。')
    if conflicts:
        evidence['材料冲突'] = conflicts
    if problem_id:
        problem = visible_problems(user).filter(pk=problem_id).first()
        if problem is None:
            raise NotFound('当前题目不可用，请重新选择题目。')
        # The URL can outlive classroom membership, publication, or assignment contents.
        # An invalid assignment hint leaves the question scoped to this visible problem.
        context_assignment_id = assignment_id or submission_assignment_id
        if context_assignment_id and visible_assignments(user).filter(pk=context_assignment_id, problems=problem_id).exists():
            if submission_assignment_id and context_assignment_id != submission_assignment_id:
                raise ValidationError('所附评测与当前作业不匹配。')
            evidence['assignment_id'] = context_assignment_id
        evidence['当前题目'] = {'编号': problem.pk, '标题': problem.title, '题面': problem.statement[:5000],
                            '公开样例': [{'输入': c.stdin[:600], '输出': c.expected_stdout[:600]}
                                     for c in problem.cases.filter(is_public=True).order_by('position')[:2]]}
    if 'selection' in data:
        evidence['手动选中的代码'] = data['selection']
    if data.get('language'):
        evidence['编辑器语言'] = data['language']
    return evidence


def public_turn(turn):
    lookup = turn.context.get('lookup')
    if turn.status == 'succeeded' and lookup in LOOKUPS:
        return {**school_lookup(turn.owner, LOOKUPS[lookup]), 'id': str(turn.id)}
    return {'id': str(turn.id), 'status': turn.status, 'answer': turn.answer, 'error': turn.error,
            'source': '材料核对' if turn.context.get('材料冲突') else 'DeepSeek Flash',
            'diagnosis': turn.context.get('diagnosis') if turn.status == 'succeeded' else None}


class AssistantAsk(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'hint'

    def post(self, request):
        payload = Question(data=request.data)
        payload.is_valid(raise_exception=True)
        data = payload.validated_data
        user = request.user
        if not any(data.get(k) for k in ('selection', 'run', 'submission', 'image')):
            result = school_lookup(user, data['question'])
            if result:
                return Response(result)
        digest = hashlib.sha256(json.dumps(data, sort_keys=True, default=str).encode()).hexdigest()
        with transaction.atomic():
            User.objects.select_for_update().get(pk=user.pk)
            existing = AssistantTurn.objects.filter(pk=data['id']).first()
            if existing:
                if existing.owner_id != user.pk:
                    raise NotFound()
                if existing.input_hash != digest:
                    raise ValidationError('请求编号已被使用。')
                return Response(public_turn(existing))
            if settings.AI_PROVIDER != 'deepseek':
                raise ServiceUnavailable('DeepSeek Flash 未启用。')
            if AssistantTurn.objects.filter(owner=user, created_at__gte=timezone.now()-timedelta(days=1)).count() >= 100:
                raise Throttled(detail='已达到每日 100 次模型提问额度。')
            if AssistantTurn.objects.filter(owner=user, status__in=['queued', 'running']).count() >= 2:
                raise Throttled(detail='请等待当前问题回答完毕。')
            parent = get_object_or_404(AssistantTurn, pk=data['parent'], owner=user, status='succeeded') if data.get('parent') else None
            evidence = evidence_for(user, data)
            if data.get('image'):
                # Use a per-attempt ID so a rolled-back transaction can't overwrite another turn's frame.
                media_key = 'frame:' + uuid4().hex
                try:
                    with exchange() as store:
                        store.setex(media_key, 120, data['image'])
                except (redis.RedisError, OSError, RuntimeError) as exc:
                    raise ServiceUnavailable('临时画面服务不可用，请稍后重试或移除图片。') from exc
                evidence['frame_key'] = media_key
            turn = AssistantTurn.objects.create(id=data['id'], owner=user, parent=parent, input_hash=digest,
                                                question=data['question'], context=evidence)
            def enqueue():
                publish(turn, answer_assistant, 'ai')
                if turn.status == 'failed' and 'frame_key' in evidence:
                    try:
                        with exchange() as store:
                            store.delete(evidence['frame_key'])
                    except (redis.RedisError, OSError, RuntimeError):
                        pass  # The temporary store independently expires the frame.
            transaction.on_commit(enqueue)
        return Response(public_turn(turn), status=202)


class AssistantResult(APIView):
    def get(self, request, pk):
        return Response(public_turn(get_object_or_404(AssistantTurn, pk=pk, owner=request.user)))
