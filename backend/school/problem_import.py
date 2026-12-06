import json

from django import forms
from django.core.validators import FileExtensionValidator
from django.db import IntegrityError, transaction
from rest_framework import serializers

from .models import Tag, TestCase
from .serializers import ProblemSerializer, TestCaseSerializer


MAX_FILE_KIB = 900
MAX_PROBLEMS = 100
MAX_CASES = 50

# Synthetic examples for the downloadable template.
IMPORT_TEMPLATE = {'problems': [
    {
        'slug': 'odd-or-even',
        'title': '判断奇偶',
        'statement': '给定一个整数 n，偶数输出 EVEN，奇数输出 ODD。',
        'input_description': '一行，包含一个整数 n。',
        'output_description': '一行，输出 EVEN 或 ODD。',
        'constraints': '-1000000000 ≤ n ≤ 1000000000',
        'starter': 'n = int(input())\n',
        'difficulty': 'easy',
        'tags': ['条件判断'],
        'time_limit_ms': 1000,
        'memory_limit_mb': 128,
        'published': False,
        'test_cases': [
            {'stdin': '7\n', 'expected_stdout': 'ODD\n', 'is_public': True},
            {'stdin': '-3\n', 'expected_stdout': 'ODD\n', 'is_public': False},
        ],
    },
    {
        'slug': 'square-a-number',
        'title': '整数的平方',
        'statement': '给定一个整数 n，输出它的平方。',
        'input_description': '一行，包含一个整数 n。',
        'output_description': '一行，输出 n 的平方。',
        'constraints': '-10000 ≤ n ≤ 10000',
        'difficulty': 'easy',
        'tags': ['数学'],
        'published': False,
        'test_cases': [
            {'stdin': '3\n', 'expected_stdout': '9\n', 'is_public': True},
            {'stdin': '-5\n', 'expected_stdout': '25\n', 'is_public': False},
        ],
    },
]}


class ProblemImportForm(forms.Form):
    problem_file = forms.FileField(
        label='题库文件',
        widget=forms.ClearableFileInput(attrs={'accept': '.json,application/json'}),
        validators=[FileExtensionValidator(['json'])],
    )

    def clean_problem_file(self):
        upload = self.cleaned_data['problem_file']
        if upload.size > MAX_FILE_KIB * 1024:
            raise forms.ValidationError(f'文件不能超过 {MAX_FILE_KIB} KiB，请分批上传。')
        return upload


class ProblemImportError(Exception):
    pass


def _invalid_text(value):
    return '\x00' in value or any('\ud800' <= char <= '\udfff' for char in value)


class ImportedProblemSerializer(ProblemSerializer):
    starter = serializers.CharField(required=False, allow_blank=True, trim_whitespace=False)

    def validate_tags(self, tags):
        if any(_invalid_text(tag) for tag in tags):
            raise serializers.ValidationError('标签包含不支持的字符。')
        return tags


class ImportedCaseSerializer(TestCaseSerializer):
    stdin = serializers.CharField(allow_blank=True, trim_whitespace=False)
    expected_stdout = serializers.CharField(allow_blank=True, trim_whitespace=False)

    class Meta(TestCaseSerializer.Meta):
        fields = ['stdin', 'expected_stdout', 'position', 'is_public']


def _unique_object(pairs):
    data = {}
    for key, value in pairs:
        if _invalid_text(key):
            raise ProblemImportError('JSON 字段名包含无效字符。')
        if key in data:
            raise ProblemImportError(f'JSON 字段 {key} 重复。')
        data[key] = value
    return data


def _reject_json_constant(value):
    raise ProblemImportError(f'JSON 不支持 {value}，请检查数值格式。')


def _read_questions(upload):
    try:
        data = json.loads(upload.read().decode('utf-8-sig'), object_pairs_hook=_unique_object,
                          parse_constant=_reject_json_constant)
    except UnicodeDecodeError as exc:
        raise ProblemImportError('请将文件保存为 UTF-8 编码。') from exc
    except json.JSONDecodeError as exc:
        raise ProblemImportError(f'JSON 格式错误（第 {exc.lineno} 行，第 {exc.colno} 列）。') from exc
    except (ValueError, RecursionError) as exc:
        raise ProblemImportError('JSON 内容无效，请检查文件格式。') from exc

    if not isinstance(data, dict) or data.keys() != {'problems'} or not isinstance(data['problems'], list):
        raise ProblemImportError('文件需要一个 problems 数组，请参照页面提供的模板。')
    if not 1 <= len(data['problems']) <= MAX_PROBLEMS:
        raise ProblemImportError(f'每批需要 1 到 {MAX_PROBLEMS} 道题。')
    return data['problems']


def _validate(serializer, location):
    fields = {name for name, field in serializer.fields.items() if not field.read_only}
    unknown = sorted(serializer.initial_data.keys() - fields)
    if unknown:
        raise ProblemImportError(f'{location}含有未知字段：{"、".join(unknown)}。')
    if not serializer.is_valid():
        field, errors = next(iter(serializer.errors.items()))
        raise ProblemImportError(f'{location}的 {field} 有误：{errors[0]}')


def _validate_questions(upload):
    questions = []
    seen = set()
    for number, row in enumerate(_read_questions(upload), 1):
        location = f'第 {number} 题'
        if not isinstance(row, dict):
            raise ProblemImportError(f'{location}必须是一个对象。')
        fields = row.copy()
        cases = fields.pop('test_cases', [])
        published = fields.pop('published', False)
        if not isinstance(published, bool):
            raise ProblemImportError(f'{location}的 published 必须是 true 或 false。')
        if not isinstance(cases, list) or len(cases) > MAX_CASES:
            raise ProblemImportError(f'{location}的 test_cases 必须是数组，每题最多 {MAX_CASES} 组用例。')

        problem = ImportedProblemSerializer(data=fields)
        _validate(problem, location)
        slug = problem.validated_data['slug']
        if slug in seen:
            raise ProblemImportError(f'{location}的 slug 与此文件中前面的题目重复。')
        seen.add(slug)

        case_data = []
        for position, case in enumerate(cases):
            case_location = f'{location}第 {position + 1} 组用例'
            if not isinstance(case, dict) or not all(isinstance(case.get(key), str)
                                                     for key in ('stdin', 'expected_stdout')):
                raise ProblemImportError(f'{case_location}必须提供文本类型的 stdin 和 expected_stdout。')
            if 'is_public' in case and not isinstance(case['is_public'], bool):
                raise ProblemImportError(f'{case_location}的 is_public 必须是 true 或 false。')
            serializer = ImportedCaseSerializer(data=case)
            _validate(serializer, case_location)
            case_data.append({'position': position, **serializer.validated_data})
        if published and all(case.get('is_public', False) for case in case_data):
            raise ProblemImportError(f'{location}请求发布，但至少需要一组私有测试。')
        questions.append((problem, case_data, published))
    return questions


def import_problems(upload, owner):
    questions = _validate_questions(upload)
    try:
        with transaction.atomic():
            for serializer, cases, published in questions:
                problem = serializer.save(owner=owner)
                for case in cases:
                    TestCase.objects.create(problem=problem, **case)
                if published:
                    problem.published = True
                    problem.save(update_fields=['published'])
    except Tag.MultipleObjectsReturned as exc:
        raise ProblemImportError('题库中存在仅大小写不同的同名标签，请整理标签后重试。') from exc
    except IntegrityError as exc:
        raise ProblemImportError('写入时发生数据冲突，请检查题目标识或标签后重试。') from exc
    return len(questions)
