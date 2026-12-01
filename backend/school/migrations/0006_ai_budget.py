from django.db import migrations, models


def initialise_budget(apps, schema_editor):
    apps.get_model('school', 'AIBudget').objects.using(schema_editor.connection.alias).create(id=1)


class Migration(migrations.Migration):
    dependencies = [('school', '0005_assistant_turn')]
    operations = [
        migrations.CreateModel(
            name='AIBudget',
            fields=[
                ('id', models.PositiveSmallIntegerField(primary_key=True, serialize=False)),
                ('reserved_or_spent', models.PositiveBigIntegerField(default=0)),
            ],
        ),
        migrations.RunPython(initialise_budget, migrations.RunPython.noop),
    ]
