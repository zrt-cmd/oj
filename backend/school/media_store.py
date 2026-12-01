"""Transient assistant media must never fall back to the persistent Celery broker."""
from contextlib import contextmanager

import redis
from django.conf import settings


@contextmanager
def exchange():
    url = settings.ASSISTANT_MEDIA_REDIS_URL
    if not url:
        raise redis.RedisError('Temporary media storage is not configured.')
    with redis.Redis.from_url(url, socket_connect_timeout=1, socket_timeout=2) as store:
        config = store.config_get('save', 'appendonly')
        if config.get('save') != '' or config.get('appendonly') != 'no':
            raise redis.RedisError('Temporary media storage must disable RDB and AOF.')
        yield store
