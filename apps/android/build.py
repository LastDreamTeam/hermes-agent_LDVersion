"""Build an unsigned, aligned LD Android APK with the stock Android SDK and JDK."""
from pathlib import Path
import argparse
import os
import re
import shutil
import subprocess
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent


def run(*args):
    subprocess.run([str(arg) for arg in args], check=True)


def build(version, code):
    sdk = Path(os.environ["ANDROID_HOME"])
    tools = sdk / "build-tools" / os.getenv("ANDROID_BUILD_TOOLS", "34.0.0")
    lib = sdk / "platforms/android-35/android.jar"
    jdk = Path(os.environ["JAVA_HOME"]) / "bin"
    out = HERE / "build"
    out.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        base = Path(tmp)
        classes, tests, dex, res = (base / d for d in ("classes", "tests", "dex", "res"))
        for folder in (classes, tests, dex):
            folder.mkdir()
        run(jdk / "javac", "-encoding", "UTF-8", "-d", tests,
            HERE / "src/team/lastdream/hermes/GatewayAddress.java",
            HERE / "tests/GatewayAddressTest.java")
        run(jdk / "java", "-cp", tests, "team.lastdream.hermes.GatewayAddressTest")
        shutil.copytree(HERE / "res", res)
        (res / "drawable-nodpi").mkdir()
        shutil.copyfile(HERE.parent / "desktop/assets/icon.png", res / "drawable-nodpi/ic_ld.png")
        compiled = base / "resources.zip"
        run(tools / "aapt2", "compile", "--dir", res, "-o", compiled)
        apk = base / "package.apk"
        run(tools / "aapt2", "link", "-o", apk, "-I", lib, "--manifest",
            HERE / "AndroidManifest.xml", "--java", base / "gen", "--min-sdk-version", 26,
            "--target-sdk-version", 35, "--version-code", code, "--version-name", version, compiled)
        run(jdk / "javac", "-encoding", "UTF-8", "--release", 8,
            "-classpath", lib, "-d", classes, *sorted((HERE / "src").rglob("*.java")),
            *(base / "gen").rglob("*.java"))
        jar = base / "classes.jar"
        with zipfile.ZipFile(jar, "w") as z:
            for f in sorted(classes.rglob("*.class")):
                z.write(f, f.relative_to(classes))
        run(jdk / "java", "-cp", tools / "lib/d8.jar", "com.android.tools.r8.D8",
            "--lib", lib, "--min-api", 26, "--release", "--output", dex, jar)
        with zipfile.ZipFile(apk, "a", compression=zipfile.ZIP_DEFLATED) as z:
            z.write(dex / "classes.dex", "classes.dex")
        run(tools / "zipalign", "-f", 4, apk, out / "unsigned.apk")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("version", help="LD release tag, e.g. ld-2026.12.17.2")
    args = parser.parse_args()
    match = re.fullmatch(r"ld-(20\d{2})\.(\d{2})\.(\d{2})\.([1-9]\d?)", args.version)
    if not match:
        parser.error("expected ld-YYYY.MM.DD.N")
    year, month, day, revision = map(int, match.groups())
    build(args.version[3:], year * 1000000 + month * 10000 + day * 100 + revision)
