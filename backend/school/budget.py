"""Conservative pre-authorisation shared by every paid DeepSeek request."""
from django.db import transaction
from django.db.models import F

from .models import AIBudget


class ModelUnavailable(Exception):
    """Safe to display to the user; never includes upstream output."""


class BudgetExhausted(ModelUnavailable):
    pass


LIMIT = 50_000_000   # 50 CNY, never reset on restart or at midnight
# Upper bound for the 1M context (allow 1 Mi tokens), including all image tokens.
MAX_INPUT = 1_048_576
OUTPUT_LIMIT = 650
INPUT_RATE = 2       # Peak uncached rate: CNY per million tokens
OUTPUT_RATE = 8
FLASH_HOLD = MAX_INPUT * INPUT_RATE + OUTPUT_LIMIT * OUTPUT_RATE


def reserve(amount):
    if not 0 < amount <= LIMIT:
        raise ValueError('invalid credit reservation')
    with transaction.atomic(durable=True):
        changed = AIBudget.objects.filter(pk=1, reserved_or_spent__lte=LIMIT - amount).update(
            reserved_or_spent=F('reserved_or_spent') + amount)
    if not changed:
        raise BudgetExhausted('本次验收的 50 元共享额度不足，已停止新的付费请求。')


def complete_usage(usage):
    if not isinstance(usage, dict):
        return False
    prompt, completion = usage.get('prompt_tokens'), usage.get('completion_tokens')
    return type(prompt) is int and type(completion) is int and prompt > 0 and completion >= 0


def settle_flash(usage):
    """Called exactly once per finished request. Missing billing evidence keeps its hold."""
    if not complete_usage(usage):
        return
    prompt, completion = usage['prompt_tokens'], usage['completion_tokens']
    release = FLASH_HOLD - (prompt * INPUT_RATE + completion * OUTPUT_RATE)
    if release > 0:
        AIBudget.objects.filter(pk=1, reserved_or_spent__gte=release).update(
            reserved_or_spent=F('reserved_or_spent') - release)
