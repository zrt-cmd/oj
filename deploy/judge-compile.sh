#!/bin/sh
set -eu

case "$1" in
    java)
        mkdir classes
        /usr/bin/javac -J-XX:ActiveProcessorCount=1 -J-XX:+UseSerialGC -J-XX:-UsePerfData \
            -J-Xmx256m -proc:none -encoding UTF-8 -d classes Main.java
        exec /usr/bin/jar -J-XX:ActiveProcessorCount=1 -J-XX:+UseSerialGC -J-XX:-UsePerfData \
            -J-Djava.io.tmpdir=/w \
            --create --file program.jar -C classes .
        ;;
    csharp)
        set -- /usr/share/dotnet/sdk/8.0.*/Roslyn/bincore/csc.dll
        compiler=$1
        set --
        for reference in /usr/share/dotnet/packs/Microsoft.NETCore.App.Ref/8.0.*/ref/net8.0/*.dll; do
            set -- "$@" "-reference:$reference"
        done
        exec /usr/share/dotnet/dotnet "$compiler" -noconfig -nostdlib+ -nologo -langversion:12 \
            -target:exe -out:program.dll -optimize+ "$@" Main.cs
        ;;
    *) exit 1 ;;
esac
