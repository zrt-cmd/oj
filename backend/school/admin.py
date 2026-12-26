from django.contrib import admin, messages
from django.contrib.auth.admin import UserAdmin
from .models import Assignment, Classroom, Enrollment, HintRequest, Problem, Run, Submission, Tag, TaskOutbox, TestCase, User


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
    fields = ['stdin', 'expected_stdout', 'position', 'is_public', 'subtask', 'score']


@admin.register(Problem)
class ProblemAdmin(admin.ModelAdmin):
    list_display = ['slug', 'title', 'difficulty', 'kind', 'judge_mode', 'version', 'published']
    list_filter = ['difficulty', 'kind', 'judge_mode', 'published']
    search_fields = ['title', 'slug']
    filter_horizontal = ['tags']
    inlines = [TestCaseInline]
    fields = ['slug', 'title', 'statement', 'input_description', 'output_description', 'constraints',
              'starter', 'kind', 'judge_mode', 'float_tolerance', 'checker_language', 'checker_code',
              'fail_fast', 'difficulty', 'tags', 'source', 'upstream_id', 'version',
              'time_limit_ms', 'memory_limit_mb', 'published', 'owner']
    readonly_fields = ['version', 'owner']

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


@admin.register(TaskOutbox)
class TaskOutboxAdmin(SuperuserOnlyAdmin):
    list_display = ['id', 'task_name', 'queue', 'object_id', 'status', 'attempts', 'updated_at']
    list_filter = ['status', 'queue']
    readonly_fields = [field.name for field in TaskOutbox._meta.fields]
