"""Trusted single-file stdio toolchains. Learner input is passed only as file content."""
from dataclasses import dataclass


@dataclass(frozen=True)
class Language:
    source: str
    run: tuple[str, ...]
    compile: tuple[str, ...] = ()
    artifact: str = ''
    env: tuple[str, ...] = ()
    processes: int = 16
    time_factor: float = 1.0
    memory_factor: float = 1.0
    memory_base_mb: int = 0


MAX_EFFECTIVE_TIME_MS = 30_000
MAX_EFFECTIVE_MEMORY_MB = 1024

JAVA = ('/usr/bin/java', '-XX:ActiveProcessorCount=1', '-XX:+UseSerialGC', '-XX:-UsePerfData')
NODE = ('/usr/local/bin/node', '--no-warnings')
KOTLIN = '/usr/local/share/oj/kotlin'

LANGUAGES = {
    'python': Language('main.py', (), env=('PYTHONIOENCODING=utf-8', 'OMP_NUM_THREADS=1'),
                       time_factor=2.5, memory_factor=1.25, memory_base_mb=32),
    'c': Language('main.c', ('./program',),
                  ('/usr/bin/gcc', '-std=c17', '-O2', 'main.c', '-lm', '-o', 'program'), 'program',
                  time_factor=1.0, memory_factor=1.0),
    'cpp': Language('main.cpp', ('./program',),
                    ('/usr/bin/g++', '-std=c++20', '-O2', 'main.cpp', '-o', 'program'), 'program',
                    time_factor=1.0, memory_factor=1.0),
    'java': Language('Main.java', (*JAVA, '-cp', 'program.jar', 'Main'),
                     ('/usr/local/bin/judge-compile', 'java'), 'program.jar', processes=48,
                     time_factor=2.0, memory_factor=1.5, memory_base_mb=64),
    'javascript': Language('main.js', (*NODE, 'main.js'),
                           time_factor=2.0, memory_factor=1.5, memory_base_mb=64),
    'typescript': Language('main.ts', (*NODE, 'main.js'),
                           (*NODE, '/usr/local/lib/node_modules/typescript/bin/tsc', '--target', 'ES2022',
                            '--module', 'commonjs', '--strict', '--skipLibCheck', '--noEmitOnError',
                            '--typeRoots', '/usr/local/lib/node_modules/@types', '--types', 'node', 'main.ts'),
                           'main.js', time_factor=2.0, memory_factor=1.5, memory_base_mb=64),
    'go': Language('main.go', ('./program',),
                   ('/usr/bin/go', 'build', '-trimpath', '-p=2', '-o', 'program', 'main.go'), 'program',
                   ('CGO_ENABLED=0', 'GO111MODULE=off', 'GOPROXY=off', 'GOSUMDB=off',
                    'GOTOOLCHAIN=local', 'GOCACHE=/tmp/go-cache', 'GOMAXPROCS=2'), 48,
                   time_factor=1.5, memory_factor=1.25, memory_base_mb=32),
    'rust': Language('main.rs', ('./program',),
                     ('/usr/bin/rustc', '--edition=2021', '-O', 'main.rs', '-o', 'program'), 'program',
                     time_factor=1.0, memory_factor=1.0),
    'csharp': Language('Main.cs', ('/usr/share/dotnet/dotnet', 'exec', '--runtimeconfig',
                                   '/usr/local/share/oj/csharp.runtimeconfig.json', 'program.dll'),
                       ('/usr/local/bin/judge-compile', 'csharp'), 'program.dll',
                       ('DOTNET_CLI_TELEMETRY_OPTOUT=1', 'DOTNET_PROCESSOR_COUNT=2', 'DOTNET_gcServer=0'), 48,
                       time_factor=2.0, memory_factor=1.5, memory_base_mb=64),
    'kotlin': Language('Main.kt', (*JAVA, '-cp', f'program.jar:{KOTLIN}/kotlin-stdlib-2.1.21.jar', 'MainKt'),
                       (*JAVA, '-Xmx384m', '-cp', f'{KOTLIN}/*', 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler',
                        '-no-stdlib', '-no-reflect', '-classpath', f'{KOTLIN}/kotlin-stdlib-2.1.21.jar',
                        '-d', 'program.jar', 'Main.kt'), 'program.jar', processes=48,
                       time_factor=2.0, memory_factor=1.5, memory_base_mb=64),
}

VERDICTS = {'AC', 'WA', 'TLE', 'MLE', 'RE', 'OLE', 'CE'}


def effective_limits(language: str, base_time_ms: int, base_memory_mb: int) -> tuple[int, int]:
    """Scale problem base limits for slower/managed runtimes within safe host caps."""
    spec = LANGUAGES.get(language)
    if spec is None:
        return int(base_time_ms), int(base_memory_mb)
    scaled_time = min(MAX_EFFECTIVE_TIME_MS, max(100, round(base_time_ms * spec.time_factor)))
    scaled_mem = min(MAX_EFFECTIVE_MEMORY_MB, max(16, round(base_memory_mb * spec.memory_factor) + spec.memory_base_mb))
    return scaled_time, scaled_mem


def language_limit_multipliers() -> dict[str, dict[str, float | int]]:
    return {
        name: {
            'time_factor': spec.time_factor,
            'memory_factor': spec.memory_factor,
            'memory_base_mb': spec.memory_base_mb,
        }
        for name, spec in LANGUAGES.items()
    }
