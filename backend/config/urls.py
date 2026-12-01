from django.contrib import admin
from django.urls import include, path, re_path
from rest_framework.routers import DefaultRouter
from school import views
from school.transcription import TranscribeView, TranscriptionResult
from school.assistant import AssistantAsk, AssistantResult

router = DefaultRouter()
for prefix, view in [('classrooms', views.ClassroomViewSet), ('problems', views.ProblemViewSet),
                     ('test-cases', views.TestCaseViewSet), ('assignments', views.AssignmentViewSet),
                     ('submissions', views.SubmissionViewSet), ('runs', views.RunViewSet),
                     ('hints', views.HintViewSet), ('users', views.UserViewSet)]:
    router.register(prefix, view, basename=prefix)

urlpatterns = [
    path('admin/', admin.site.urls), path('api/health', views.HealthView.as_view()),
    path('api/v1/session/', views.SessionView.as_view()), path('api/v1/login/', views.LoginView.as_view()),
    path('api/v1/logout/', views.LogoutView.as_view()), path('api/v1/password/', views.PasswordChangeView.as_view()),
    path('api/v1/progress/', views.ProgressView.as_view()),
    path('api/v1/assistant/transcribe/', TranscribeView.as_view()),
    path('api/v1/assistant/transcribe/<uuid:pk>/', TranscriptionResult.as_view()),
    path('api/v1/assistant/messages/', AssistantAsk.as_view()),
    path('api/v1/assistant/messages/<uuid:pk>/', AssistantResult.as_view()),
    path('api/v1/practice-calendar/', views.PracticeCalendarView.as_view()),
    path('api/v1/', include(router.urls)),
    path('api/judge/jobs', views.LegacyJobsView.as_view()),
    re_path(r'^api/judge/jobs/(?P<identifier>[a-f0-9]{32})$', views.LegacyJobsView.as_view()),
    re_path(r'^api/judge/jobs/(?P<identifier>[a-f0-9]{32})/cancel$', views.LegacyJobsView.as_view(), {'cancel': True}),
]
admin.site.site_header = '广州理工 OJ 管理后台'
admin.site.site_title = '广州理工 OJ'
