from rest_framework.permissions import BasePermission, SAFE_METHODS


def is_teacher(user):
    return user.is_authenticated and (user.is_superuser or user.role == 'teacher')


class TeacherWrites(BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and (request.method in SAFE_METHODS or is_teacher(request.user))


class IsSuperUser(BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.is_superuser
