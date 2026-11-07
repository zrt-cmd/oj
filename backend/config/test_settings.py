import os
os.environ['DJANGO_DEBUG'] = '1'
os.environ['DB_ENGINE'] = 'sqlite'
os.environ['OJ_TESTING'] = '1'
from .settings import *  # noqa: F403

PASSWORD_HASHERS = ['django.contrib.auth.hashers.MD5PasswordHasher']
AI_PROVIDER = 'disabled'
REST_FRAMEWORK = {**REST_FRAMEWORK, 'DEFAULT_THROTTLE_CLASSES': []}  # noqa: F405
