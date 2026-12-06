from django.contrib import admin, messages
from django.contrib.auth.admin import UserAdmin
from django.core.exceptions import PermissionDenied, ValidationError
from django.db import transaction
from django.http import JsonResponse
from django.shortcuts import get_object_or_404, redirect
from django.template.response import TemplateResponse
from django.urls import path, reverse
from django.utils.decorators import method_decorator
from django.utils.html import format_html
from django.views.decorators.http import require_http_methods, require_POST

from .models import Assignment, Classroom, Enrollment, HintRequest, Problem, Run, Submission, Tag, TestCase, User
from .problem_import import (IMPORT_TEMPLATE, MAX_CASES, MAX_FILE_KIB, MAX_PROBLEMS,
                             ProblemImportError, ProblemImportForm, import_problems)


class SuperuserOnlyAdmin(admin.ModelAdmin):
    """Sensitive school data is managed by APIs; Admin is for the platform owner."""

    def has_module_permission(self, request):
        return request.user.is_superuser

    def has_view_permission(self, request, obj=None):
        return request.user.is_superuser

    def has_add_permission(self, request):
        return request.user.is_superuser

    def has_change_permission(self, request, obj=None):
        return request.user.is_superuser

    def has_delete_permission(self, request, obj=None):
        return request.user.is_superuser


@admin.register(User)
class SchoolUserAdmin(SuperuserOnlyAdmin, UserAdmin):
    fieldsets = UserAdmin.fieldsets + (('教学角色', {'fields': ('role',)}),)
    add_fieldsets = UserAdmin.add_fieldsets + (('教学角色', {'fields': ('role',)}),)
    list_display = ['username', 'role', 'is_staff', 'is_active']


class TestCaseInline(admin.TabularInline):
    model = TestCase
    extra = 0
    fields = ['stdin', 'expected_stdout', 'position', 'is_public']


@admin.register(Problem)
class ProblemAdmin(admin.ModelAdmin):
    change_list_template = 'admin/school/problem/change_list.html'
    list_display = ['slug', 'title', 'difficulty', 'kind', 'version', 'published']
    list_filter = ['difficulty', 'kind', 'published']
    search_fields = ['title', 'slug']
    filter_horizontal = ['tags']
    inlines = [TestCaseInline]
    fields = ['slug', 'title', 'statement', 'input_description', 'output_description', 'constraints',
              'starter', 'kind', 'difficulty', 'tags', 'source', 'upstream_id', 'version',
              'time_limit_ms', 'memory_limit_mb', 'published', 'owner']
    readonly_fields = ['version', 'owner']

    def get_urls(self):
        return [
            path('import/', self.admin_site.admin_view(self.import_view), name='school_problem_import'),
            path('<int:problem_id>/publish/', self.admin_site.admin_view(self.publish_view),
                 name='school_problem_publish'),
        ] + super().get_urls()

    def get_list_display(self, request):
        columns = super().get_list_display(request)
        return (*columns, 'publish_button') if self.has_change_permission(request) else columns

    @admin.display(description='发布操作', empty_value='—')
    def publish_button(self, problem):
        if problem.published or problem.kind != Problem.Kind.STDIO:
            return None
        url = reverse('admin:school_problem_publish', args=[problem.pk], current_app=self.admin_site.name)
        return format_html(
            '<button type="submit" class="button" formaction="{}" aria-label="发布题目：{}">发布</button>',
            url, problem.title,
        )

    @method_decorator(require_POST)
    @transaction.atomic
    def publish_view(self, request, problem_id):
        problem = get_object_or_404(self.get_queryset(request).select_for_update(), pk=problem_id)
        if not self.has_change_permission(request, problem):
            raise PermissionDenied

        if problem.kind != Problem.Kind.STDIO:
            self.message_user(request, '只有标准输入输出题可以发布到云码题库。', messages.ERROR)
        elif problem.published:
            self.message_user(request, f'「{problem.title}」已经发布。')
        else:
            problem.published = True
            try:
                problem.clean()
            except ValidationError as exc:
                self.message_user(request, ' '.join(exc.messages), messages.ERROR)
            else:
                problem.save(update_fields=['published'])
                self.log_change(request, problem, '发布题目')
                self.message_user(request, f'已发布「{problem.title}」。', messages.SUCCESS)
        return redirect('admin:school_problem_changelist')

    @method_decorator(require_http_methods(['GET', 'POST']))
    def import_view(self, request):
        if not request.user.is_superuser:
            raise PermissionDenied
        if request.method == 'GET' and request.GET.get('template') == '1':
            return JsonResponse(IMPORT_TEMPLATE, json_dumps_params={'ensure_ascii': False, 'indent': 2},
                                headers={'Content-Disposition': 'attachment; filename="problem-import-template.json"'})

        form = ProblemImportForm()
        if request.method == 'POST':
            form = ProblemImportForm(request.POST, request.FILES)
            if form.is_valid():
                try:
                    count = import_problems(form.cleaned_data['problem_file'], request.user)
                except ProblemImportError as exc:
                    form.add_error('problem_file', f'本批未导入。{exc}')
                else:
                    self.message_user(request, f'已导入 {count} 道题。', messages.SUCCESS)
                    return redirect('admin:school_problem_changelist')

        request.current_app = self.admin_site.name
        return TemplateResponse(request, 'admin/school/problem/import.html', {
            **self.admin_site.each_context(request),
            'opts': self.model._meta,
            'title': '导入题目',
            'form': form,
            'max_file_kib': MAX_FILE_KIB,
            'max_problems': MAX_PROBLEMS,
            'max_cases': MAX_CASES,
        })

    def get_queryset(self, request):
        qs = super().get_queryset(request)
        return qs if request.user.is_superuser else qs.filter(owner=request.user)

    def has_module_permission(self, request):
        return request.user.is_superuser or request.user.has_perm('school.view_problem')

    def has_view_permission(self, request, obj=None):
        if request.user.is_superuser:
            return True
        if not request.user.has_perm('school.view_problem'):
            return False
        return obj is None or obj.owner_id == request.user.pk

    def has_add_permission(self, request):
        return request.user.is_superuser or request.user.has_perm('school.add_problem')

    def has_change_permission(self, request, obj=None):
        if request.user.is_superuser:
            return True
        if not request.user.has_perm('school.change_problem'):
            return False
        return obj is None or obj.owner_id == request.user.pk

    def has_delete_permission(self, request, obj=None):
        if request.user.is_superuser:
            return True
        if not request.user.has_perm('school.delete_problem'):
            return False
        return obj is None or obj.owner_id == request.user.pk

    def save_model(self, request, obj, form, change):
        if not change:
            obj.owner = request.user
        if obj.published and (not change or not obj.cases.filter(is_public=False).exists()):
            obj.published = False
            self.message_user(request, '题目至少需要一组私有测试才能发布，已保存为未发布。',
                              level=messages.WARNING)
        super().save_model(request, obj, form, change)

    def save_related(self, request, form, formsets, change):
        super().save_related(request, form, formsets, change)
        problem = form.instance
        if problem.published and not problem.cases.filter(is_public=False).exists():
            Problem.objects.filter(pk=problem.pk).update(published=False)
            form.instance.published = False
            self.message_user(request, '删除了最后一组私有测试，题目已自动下架。', level=messages.WARNING)


@admin.register(Tag)
class TagAdmin(admin.ModelAdmin):
    list_display = ['name']
    search_fields = ['name']


@admin.register(Submission)
class SubmissionAdmin(SuperuserOnlyAdmin):
    list_display = ['id', 'owner', 'problem', 'language', 'status', 'verdict', 'created_at']
    readonly_fields = [field.name for field in Submission._meta.fields]

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False


@admin.register(Run)
class RunAdmin(SuperuserOnlyAdmin):
    list_display = ['id', 'owner', 'problem', 'is_sample', 'status', 'created_at']
    readonly_fields = [field.name for field in Run._meta.fields]

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False


@admin.register(HintRequest)
class HintAdmin(SuperuserOnlyAdmin):
    list_display = ['id', 'owner', 'level', 'status', 'created_at']
    readonly_fields = [field.name for field in HintRequest._meta.fields]

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False


@admin.register(Classroom)
class ClassroomAdmin(SuperuserOnlyAdmin):
    list_display = ['name', 'teacher', 'join_code', 'created_at']


@admin.register(Enrollment)
class EnrollmentAdmin(SuperuserOnlyAdmin):
    list_display = ['classroom', 'student', 'joined_at']


@admin.register(Assignment)
class AssignmentAdmin(SuperuserOnlyAdmin):
    list_display = ['title', 'classroom', 'published', 'due_at', 'created_at']
