from django.contrib import admin
from django.contrib.auth.admin import UserAdmin
from .models import Assignment, Classroom, Enrollment, HintRequest, Problem, Submission, TestCase, User


@admin.register(User)
class SchoolUserAdmin(UserAdmin):
    fieldsets = UserAdmin.fieldsets + (('教学角色', {'fields': ('role',)}),)
    add_fieldsets = UserAdmin.add_fieldsets + (('教学角色', {'fields': ('role',)}),)
    list_display = ['username', 'role', 'is_staff', 'is_active']


class TestCaseInline(admin.TabularInline):
    model = TestCase
    extra = 0


@admin.register(Problem)
class ProblemAdmin(admin.ModelAdmin):
    list_display = ['slug', 'title', 'kind', 'version', 'published']
    search_fields = ['title', 'slug']
    inlines = [TestCaseInline]


@admin.register(Submission)
class SubmissionAdmin(admin.ModelAdmin):
    list_display = ['id', 'owner', 'problem', 'status', 'verdict', 'created_at']
    readonly_fields = [field.name for field in Submission._meta.fields]

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False


admin.site.register([Classroom, Enrollment, Assignment])


@admin.register(HintRequest)
class HintAdmin(admin.ModelAdmin):
    list_display = ['id', 'owner', 'level', 'status', 'created_at']
    readonly_fields = [field.name for field in HintRequest._meta.fields]

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False
