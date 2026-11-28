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


JAVA = ('/usr/bin/java', '-XX:ActiveProcessorCount=1', '-XX:+UseSerialGC', '-XX:-UsePerfData')
NODE = ('/usr/local/bin/node', '--no-warnings')
KOTLIN = '/usr/local/share/oj/kotlin'

LANGUAGES = {
    'python': Language('main.py', (), env=('PYTHONIOENCODING=utf-8', 'OMP_NUM_THREADS=1')),
    'c': Language('main.c', ('./program',),
                  ('/usr/bin/gcc', '-std=c17', '-O2', 'main.c', '-lm', '-o', 'program'), 'program'),
    'cpp': Language('main.cpp', ('./program',),
                    ('/usr/bin/g++', '-std=c++20', '-O2', 'main.cpp', '-o', 'program'), 'program'),
    'java': Language('Main.java', (*JAVA, '-cp', 'program.jar', 'Main'),
                     ('/usr/local/bin/judge-compile', 'java'), 'program.jar', processes=48),
    'javascript': Language('main.js', (*NODE, 'main.js')),
    'typescript': Language('main.ts', (*NODE, 'main.js'),
                           (*NODE, '/usr/local/lib/node_modules/typescript/bin/tsc', '--target', 'ES2022',
                            '--module', 'commonjs', '--strict', '--skipLibCheck', '--noEmitOnError',
                            '--typeRoots', '/usr/local/lib/node_modules/@types', '--types', 'node', 'main.ts'),
                           'main.js'),
    'go': Language('main.go', ('./program',),
                   ('/usr/bin/go', 'build', '-trimpath', '-p=2', '-o', 'program', 'main.go'), 'program',
                   ('CGO_ENABLED=0', 'GO111MODULE=off', 'GOPROXY=off', 'GOSUMDB=off',
                    'GOTOOLCHAIN=local', 'GOCACHE=/tmp/go-cache', 'GOMAXPROCS=2'), 48),
    'rust': Language('main.rs', ('./program',),
                     ('/usr/bin/rustc', '--edition=2021', '-O', 'main.rs', '-o', 'program'), 'program'),
    'csharp': Language('Main.cs', ('/usr/share/dotnet/dotnet', 'exec', '--runtimeconfig',
                                   '/usr/local/share/oj/csharp.runtimeconfig.json', 'program.dll'),
                       ('/usr/local/bin/judge-compile', 'csharp'), 'program.dll',
                       ('DOTNET_CLI_TELEMETRY_OPTOUT=1', 'DOTNET_PROCESSOR_COUNT=2', 'DOTNET_gcServer=0'), 48),
    'kotlin': Language('Main.kt', (*JAVA, '-cp', f'program.jar:{KOTLIN}/kotlin-stdlib-2.1.21.jar', 'MainKt'),
                       (*JAVA, '-Xmx384m', '-cp', f'{KOTLIN}/*', 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler',
                        '-no-stdlib', '-no-reflect', '-classpath', f'{KOTLIN}/kotlin-stdlib-2.1.21.jar',
                        '-d', 'program.jar', 'Main.kt'), 'program.jar', processes=48),
}

VERDICTS = {'AC', 'WA', 'TLE', 'MLE', 'RE', 'OLE', 'CE'}
