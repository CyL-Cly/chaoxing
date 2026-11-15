
# -*- coding: utf-8 -*-
"""
publish.py —— 学习通作业聚合扩展的发布打包脚本

流程：
  1. 读取并校验源 manifest.json、默认 locale、Chrome 版本号和独立更新日志
  2. 自动递增 patch 版本号（如 1.0.0 -> 1.0.1），要求新版本已有更新说明并预生成站点版本更新
  3. 在临时目录完整构建 dist，压缩全部 JS 并复制资源
  4. 校验 dist、默认 locale、清单 __MSG__ 引用及注释剥离结果
  5. 生成并完整校验临时 zip
  6. 逐项原子替换最终 zip、dist、源 manifest 和站点文件；失败时回滚

依赖：Node.js + terser（见 package.json）
用法：python publish.py            # 递增版本并发布
     python publish.py --rebuild  # 用当前版本重建 dist/zip，不递增、不改站点
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

from changelog_tool import load_changelog, require_release

# 项目根目录（本文件所在目录）
ROOT = os.path.dirname(os.path.abspath(__file__))
SRC_MANIFEST = os.path.join(ROOT, "manifest.json")
DIST_DIR = os.path.join(ROOT, "dist")
# 需要原样复制的资源文件（JS 单独压缩，不在此列）
ASSET_FILES = ["app.css", "app.html", "icon128.png"]
# 需要原样复制的目录（含子目录整体复制，如语言包）
COPY_DIRS = ["_locales"]
# 需要压缩的 JS 文件（经典脚本）
JS_FILES = ["app.util.js", "app.js", "background.js"]
# 需要压缩的 JS 文件（ESM，terser 加 --module 解析 import/export）。
# ba-click-fx.js 为第三方点击特效库（633KB），压缩后发布包体积显著下降；源码不动。
JS_MODULE_FILES = ["ba-click-fx.js", "app.fx.js"]

# 发布包中需剥离注释的资源：正则按顺序应用，命中内容替换为空串
HTML_COMMENT_RX = re.compile(r'<!--.*?-->', re.DOTALL)
CSS_COMMENT_RX = re.compile(r'/\*.*?\*/', re.DOTALL)
BLANK_LINE_RX = re.compile(r'\n[ \t]+(?=\n)')
STRIP_COMMENT_RULES = {
    # app.html 无内联 style/script，只剥 HTML 注释；CSS_COMMENT_RX 仅用于 app.css
    "app.html": [HTML_COMMENT_RX],
    "app.css": [CSS_COMMENT_RX],
}

SITE_VERSION_FILES = [
    os.path.join(ROOT, "site", "index.html"),
    os.path.join(ROOT, "site", "privacy.html"),
    os.path.join(ROOT, "site", "extension.html"),
]
SITE_VERSION_PATTERNS = [
    re.compile(r"当前版本 · v\d+(?:\.\d+){0,3}"),
    re.compile(r"当前版本 v\d+(?:\.\d+){0,3}"),
    re.compile(r"学习通作业聚合 · v\d+(?:\.\d+){0,3}"),
]
MSG_REF_RX = re.compile(r"__MSG_([A-Za-z0-9_]+)__")
TERSER_BIN = os.path.join(ROOT, "node_modules", "terser", "bin", "terser")


def log(msg):
    print(f"[publish] {msg}")


def fail(msg):
    print(f"[publish] 错误: {msg}", file=sys.stderr)
    sys.exit(1)


def validate_version(version, label="manifest.json"):
    """Chrome 版本为 1-4 段，每段 0..65535，非零段不得有前导零。"""
    if not isinstance(version, str):
        fail(f"{label} 的 version 必须是字符串")
    parts = version.split(".")
    if not 1 <= len(parts) <= 4:
        fail(f"{label} 的 version 必须符合 Chrome 格式（1-4 段，每段 0..65535）: {version}")
    for part in parts:
        if not re.fullmatch(r"0|[1-9]\d*", part):
            fail(f"{label} 的 version 含非法数字段（非零段不得有前导零）: {version}")
        if int(part) > 65535:
            fail(f"{label} 的 version 数字段超出 0..65535: {version}")


def validate_manifest(data, messages, label):
    if data.get("manifest_version") != 3:
        fail(f"{label} 仅支持 Manifest V3 扩展 (manifest_version 必须为 3)")
    if "version" not in data:
        fail(f"{label} 缺少 version 字段")
    validate_version(data["version"], label)

    default_locale = data.get("default_locale")
    if not isinstance(default_locale, str) or not default_locale:
        fail(f"{label} 缺少合法 default_locale")
    if not isinstance(messages, dict):
        fail(f"默认 locale {default_locale} 的 messages.json 必须是 JSON 对象")
    for key, value in messages.items():
        if not isinstance(value, dict) or not isinstance(value.get("message"), str):
            fail(f"默认 locale 消息 {key} 缺少字符串 message 字段")

    refs = set()

    def collect(value):
        if isinstance(value, str):
            refs.update(MSG_REF_RX.findall(value))
        elif isinstance(value, dict):
            for child in value.values():
                collect(child)
        elif isinstance(value, list):
            for child in value:
                collect(child)

    collect(data)
    missing = sorted(key for key in refs if key not in messages)
    if missing:
        fail(f"{label} 的 __MSG__ 引用在默认 locale {default_locale} 中未定义: {missing}")


def read_json(path):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except json.JSONDecodeError as e:
        fail(f"{path} 不是合法的 JSON: {e}")
    except UnicodeDecodeError as e:
        fail(f"{path} 不是合法 UTF-8: {e}")


def load_manifest(path):
    if not os.path.isfile(path):
        fail(f"找不到 {path}")
    data = read_json(path)
    if not isinstance(data, dict):
        fail(f"{path} 必须是 JSON 对象")
    default_locale = data.get("default_locale")
    if not isinstance(default_locale, str) or not default_locale:
        fail(f"{path} 缺少合法 default_locale，无法定位 messages.json")
    messages_path = os.path.join(
        os.path.dirname(path), "_locales", default_locale, "messages.json"
    )
    if not os.path.isfile(messages_path):
        fail(f"缺少默认 locale messages.json: {messages_path}")
    validate_manifest(data, read_json(messages_path), path)
    return data


def bump_version(version):
    """将 patch 位 +1。支持 1.0 / 1.0.0 / 1.0.0.0 等 Chrome 合法格式。"""
    validate_version(version)
    parts = version.split(".")
    while len(parts) < 3:
        parts.append("0")
    if int(parts[-1]) == 65535:
        fail(f"版本号递增后将超出 Chrome 单段上限 65535: {version}")
    parts[-1] = str(int(parts[-1]) + 1)
    new_version = ".".join(parts)
    validate_version(new_version)
    return new_version


def prepare_site_version_updates(new_version):
    """在内存中生成站点更新；缺文件明确记录，已存在但未匹配版本文案则终止发布。"""
    updates = []
    for path in SITE_VERSION_FILES:
        if not os.path.isfile(path):
            log(f"跳过站点版本同步（文件不存在）: {path}")
            continue
        with open(path, "r", encoding="utf-8") as f:
            text = f.read()
        updated = text
        replacements = 0
        for rx in SITE_VERSION_PATTERNS:
            if rx.pattern.startswith("当前版本 ·"):
                repl = f"当前版本 · v{new_version}"
            elif rx.pattern.startswith("当前版本 v"):
                repl = f"当前版本 v{new_version}"
            else:
                repl = f"学习通作业聚合 · v{new_version}"
            updated, count = rx.subn(repl, updated)
            replacements += count
        if replacements == 0:
            fail(f"站点版本同步失败，未匹配到版本文案: {os.path.relpath(path, ROOT)}")
        updates.append((path, updated))
    return updates


def minify_js(src_path, dist_path, is_module=False):
    """用 terser 压缩单个 JS 文件（ESM 传 is_module=True 加 --module）。返回压缩后字节数。"""
    if not os.path.isfile(src_path):
        fail(f"缺少源 JS 文件: {src_path}")
    if not os.path.isfile(TERSER_BIN):
        fail("缺少 terser，请先执行: npm install")
    try:
        # 直接调用 node 运行 terser 入口（跨平台，避免 Windows 下 npx/.cmd 解析问题）
        subprocess.run(
            ["node", TERSER_BIN, src_path, "--compress"]
            + (["--module"] if is_module else [])
            + ["--output", dist_path, "--comments", "false"],
            cwd=ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace", check=True,
        )
    except FileNotFoundError:
        fail("node 不可用：未安装 Node.js 或不在 PATH 中，请先安装")
    except OSError as e:
        fail(f"无法启动 node: {e}")
    except subprocess.CalledProcessError as e:
        fail(f"terser 压缩失败: {src_path}\n{e.stderr}")
    if not os.path.isfile(dist_path):
        fail(f"terser 未生成输出文件: {dist_path}")
    size = os.path.getsize(dist_path)
    if size == 0:
        fail(f"terser 输出为空: {src_path}")
    return size


def build_zip(zip_path, dist_dir):
    count = 0
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for dirpath, dirnames, filenames in os.walk(dist_dir):
            dirnames.sort()
            for name in sorted(filenames):
                full = os.path.join(dirpath, name)
                rel = os.path.relpath(full, dist_dir).replace(os.sep, "/")
                zf.write(full, rel)
                count += 1
    if count == 0:
        fail("dist 目录为空，未生成任何打包文件")
    return os.path.getsize(zip_path)


def dist_file_set(dist_dir):
    return {
        os.path.relpath(os.path.join(dirpath, name), dist_dir).replace(os.sep, "/")
        for dirpath, _dirnames, filenames in os.walk(dist_dir)
        for name in filenames
    }


def validate_zip(zip_path, dist_dir, new_version):
    """校验临时 zip 的 CRC、文件集合、逐字节内容、清单和默认 locale。"""
    expected = dist_file_set(dist_dir)
    try:
        with zipfile.ZipFile(zip_path, "r") as zf:
            bad = zf.testzip()
            if bad:
                fail(f"临时 zip CRC 校验失败: {bad}")
            actual = {name for name in zf.namelist() if not name.endswith("/")}
            if actual != expected:
                fail(f"临时 zip 文件集合不一致，缺少: {sorted(expected - actual)}，多余: {sorted(actual - expected)}")
            for name in sorted(expected):
                with open(os.path.join(dist_dir, *name.split("/")), "rb") as f:
                    if zf.read(name) != f.read():
                        fail(f"临时 zip 内容与 dist 不一致: {name}")
            try:
                manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
            except (json.JSONDecodeError, UnicodeDecodeError) as e:
                fail(f"临时 zip 的 manifest.json 非法: {e}")
            default_locale = manifest.get("default_locale") if isinstance(manifest, dict) else None
            if not isinstance(default_locale, str) or not default_locale:
                fail("临时 zip 的 manifest.json 缺少合法 default_locale")
            messages_name = f"_locales/{default_locale}/messages.json"
            if messages_name not in actual:
                fail(f"临时 zip 缺少默认 locale messages.json: {messages_name}")
            try:
                messages = json.loads(zf.read(messages_name).decode("utf-8"))
            except (json.JSONDecodeError, UnicodeDecodeError) as e:
                fail(f"临时 zip 的默认 locale messages.json 非法: {e}")
            validate_manifest(manifest, messages, "临时 zip manifest.json")
    except zipfile.BadZipFile as e:
        fail(f"临时 zip 非法: {e}")
    if manifest["version"] != new_version:
        fail("临时 zip manifest 版本号不一致")
    log(f"临时 zip 校验通过（{len(expected)} 个文件）")


def stage_text(staging_dir, name, text):
    path = os.path.join(staging_dir, name)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    return path


def remove_path(path):
    if not os.path.lexists(path):
        return
    if os.path.isdir(path) and not os.path.islink(path):
        shutil.rmtree(path)
    else:
        os.remove(path)


def copy_into_place(staged, final):
    """把暂存内容写进最终位置，不搬移对象本身。

    Windows 上 os.replace 移动文件/目录会保留暂存对象的 DACL；受限终端里
    tempfile 创建的暂存对象权限可能不允许普通进程读取，产物会变成「拒绝访问」。
    在最终位置新建或覆盖内容则继承工作区目录的正常权限。
    """
    if os.path.isdir(staged):
        remove_path(final)
        shutil.copytree(staged, final)
    else:
        shutil.copyfile(staged, final)


def atomic_publish(replacements):
    """逐项提交；先备份原内容，任一项失败则恢复已提交的 zip、dist、清单和站点。"""
    backup_root = tempfile.mkdtemp(prefix=".publish-backup-", dir=ROOT)
    committed = []
    try:
        for index, (staged, final) in enumerate(replacements):
            backup = os.path.join(backup_root, str(index))
            had_original = os.path.lexists(final)
            if had_original:
                copy_into_place(final, backup)
            committed.append((final, backup if had_original else None))
            copy_into_place(staged, final)
    except OSError as e:
        rollback_errors = []
        for final, backup in reversed(committed):
            try:
                remove_path(final)
                if backup:
                    copy_into_place(backup, final)
            except OSError as rollback_error:
                rollback_errors.append(f"{final}: {rollback_error}")
        if rollback_errors:
            fail(
                f"发布提交失败且回滚不完整: {e}；{'；'.join(rollback_errors)}；"
                f"备份保留在 {backup_root}"
            )
        shutil.rmtree(backup_root, ignore_errors=True)
        fail(f"发布提交失败，已恢复原有 zip、dist、manifest 和站点文件: {e}")
    shutil.rmtree(backup_root, ignore_errors=True)


def main(rebuild_only=False):
    staging_dir = tempfile.mkdtemp(prefix=".publish-stage-", dir=ROOT)
    try:
        # 所有可能失败的构建和校验都在修改任何发布文件之前完成。
        manifest = load_manifest(SRC_MANIFEST)
        old_version = manifest["version"]
        if rebuild_only:
            new_version = old_version
            site_updates = []
            log(f"重建当前版本: {new_version}（不递增版本，不改动站点文件）")
        else:
            new_version = bump_version(old_version)
            manifest["version"] = new_version
            site_updates = prepare_site_version_updates(new_version)
            log(f"版本号: {old_version} -> {new_version}")

        try:
            changelog = load_changelog()
            require_release(changelog, new_version)
        except ValueError as e:
            fail(str(e))
        log(f"更新日志检查通过: changelog.json 已包含 v{new_version}")

        staged_dist = os.path.join(staging_dir, "dist")
        os.makedirs(staged_dist)

        js_orig = js_min = 0
        all_js = [(js, False) for js in JS_FILES] + [(js, True) for js in JS_MODULE_FILES]
        for js, is_module in all_js:
            src = os.path.join(ROOT, js)
            if not os.path.isfile(src):
                fail(f"缺少源 JS 文件: {src}")
            orig = os.path.getsize(src)
            if orig <= 0:
                fail(f"源 JS 为空: {js}")
            min_size = minify_js(src, os.path.join(staged_dist, js), is_module)
            js_orig += orig
            js_min += min_size
            log(f"压缩 {js}: {orig} -> {min_size} 字节 ({100 * min_size / orig:.0f}%)")

        for asset in ASSET_FILES:
            src = os.path.join(ROOT, asset)
            if not os.path.isfile(src):
                fail(f"缺少资源文件 {asset}")
            dst = os.path.join(staged_dist, asset)
            if asset in STRIP_COMMENT_RULES:
                with open(src, "r", encoding="utf-8") as f:
                    text = f.read()
                for rx in STRIP_COMMENT_RULES[asset]:
                    text = rx.sub("", text)
                text = BLANK_LINE_RX.sub("", text).lstrip()
                with open(dst, "w", encoding="utf-8", newline="\n") as f:
                    f.write(text)
                log(f"已剥离注释: {asset}")
            else:
                shutil.copy2(src, dst)
        log("资源文件已复制: " + ", ".join(ASSET_FILES))

        for directory in COPY_DIRS:
            src = os.path.join(ROOT, directory)
            if not os.path.isdir(src):
                fail(f"缺少目录 {src}")
            shutil.copytree(src, os.path.join(staged_dist, directory))
        if COPY_DIRS:
            log("目录已复制: " + ", ".join(COPY_DIRS))

        manifest_text = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
        dist_manifest = os.path.join(staged_dist, "manifest.json")
        with open(dist_manifest, "w", encoding="utf-8", newline="\n") as f:
            f.write(manifest_text)

        dist_manifest_data = load_manifest(dist_manifest)
        expected = set(ASSET_FILES) | set(JS_FILES) | set(JS_MODULE_FILES) | set(COPY_DIRS) | {"manifest.json"}
        actual = set(os.listdir(staged_dist))
        missing = expected - actual
        if missing:
            fail(f"发布包缺少文件: {sorted(missing)}")
        extra = actual - expected
        if extra:
            fail(f"发布包存在多余文件: {sorted(extra)}")
        if dist_manifest_data["version"] != new_version:
            fail("发布包 manifest 版本号不一致")
        log(f"发布包校验通过（{len(actual)} 个顶层条目，version={new_version}）")

        for name in ("app.html", "app.css"):
            with open(os.path.join(staged_dist, name), "r", encoding="utf-8") as f:
                published = f.read()
            for marker in ("<!--", "/*"):
                if marker in published:
                    fail(f"{name} 中仍残留注释标记: {marker}")
        log("注释剥离校验通过: app.html / app.css 无注释残留")

        zip_path = os.path.join(ROOT, f"learning-extension-{new_version}.zip")
        staged_zip = os.path.join(staging_dir, "release.zip")
        zip_size = build_zip(staged_zip, staged_dist)
        validate_zip(staged_zip, staged_dist, new_version)

        replacements = [(staged_zip, zip_path), (staged_dist, DIST_DIR)]
        if not rebuild_only:
            staged_manifest = stage_text(staging_dir, "manifest.json", manifest_text)
            replacements.append((staged_manifest, SRC_MANIFEST))
            for index, (path, text) in enumerate(site_updates):
                staged_site = stage_text(staging_dir, f"site-{index}.html", text)
                replacements.append((staged_site, path))
        atomic_publish(replacements)
        for path, _text in site_updates:
            log(f"站点版本已同步: {os.path.relpath(path, ROOT)} -> v{new_version}")
        log(f"压缩包已生成: {zip_path} ({zip_size} 字节)")

        print("\n===== " + ("重建完成" if rebuild_only else "发布完成") + " =====")
        print(f"  版本: {new_version}")
        print(f"  JS 压缩率: {100 * js_min / js_orig:.1f}%")
        print(f"  dist/: {DIST_DIR}")
        print(f"  压缩包: {zip_path}")
    finally:
        shutil.rmtree(staging_dir, ignore_errors=True)


if __name__ == "__main__":
    main(rebuild_only="--rebuild" in sys.argv[1:])
