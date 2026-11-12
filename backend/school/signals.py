"""Test-case changes bump Problem.version even when made outside the REST API."""
from django.db.models import F
from django.db.models.signals import post_delete, post_save
from django.dispatch import receiver
from .models import Problem, TestCase


@receiver(post_save, sender=TestCase)
def bump_version_after_case_save(sender, instance, **kwargs):
    Problem.objects.filter(pk=instance.problem_id).update(version=F('version') + 1)


@receiver(post_delete, sender=TestCase)
def bump_version_after_case_delete(sender, instance, **kwargs):
    Problem.objects.filter(pk=instance.problem_id).update(version=F('version') + 1)
