# -*- coding: utf-8 -*-
"""校验并独立部署 changelog.json；不构建、不递增扩展版本。"""

import argparse
import datetime
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
CHANGELOG_FILE = os.path.join(ROOT, "changelog.json")
CHANGELOG_URL = "https://ssl.dagongren.tech/changelog.json"
REMOTE_DIR = "/www/wwwroot/ssl.dagongren.tech"
REMOTE_FILE = REMOTE_DIR + "/changelog.json"
REMOTE_UPLOAD = REMOTE_DIR + "/changelog.json.upload"
VERSION_RE = re.compile(r"^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){0,3}$")
SERVER_RE = re.compile(r"^[A-Za-z0-9_.-]+$")


def version_parts(version):
    if not isinstance(version, str) or not VERSION_RE.fullmatch(version):
        raise ValueError(f"非法 Chrome 版本号: {version!r}")
    parts = [int(part) for part in version.split(".")]
    if any(part > 65535 for part in parts):
        raise ValueError(f"版本号单段不能超过 65535: {version}")
    return tuple(parts + [0] * (4 - len(parts)))


def validate_changelog(data, label="changelog.json"):
    if not isinstance(data, dict) or data.get("schemaVersion") != 1:
        raise ValueError(f"{label} 必须包含 schemaVersion: 1")
    releases = data.get("releases")
    if not isinstance(releases, list) or not releases:
        raise ValueError(f"{label} 的 releases 必须是非空数组")
    seen = set()
    previous = None
    for index, release in enumerate(releases):
        where = f"{label} releases[{index}]"
        if not isinstance(release, dict):
            raise ValueError(f"{where} 必须是对象")
        version = release.get("version")
        key = version_parts(version)
        if version in seen:
            raise ValueError(f"{where} 版本号重复: {version}")
        if previous is not None and key >= previous:
            raise ValueError(f"{where} 顺序错误：releases 必须按版本从新到旧排列")
        seen.add(version)
        previous = key
        changes = release.get("changes")
        if not isinstance(changes, list) or not changes:
            raise ValueError(f"{where}.changes 必须是非空字符串数组")
        for change_index, text in enumerate(changes):
            if not isinstance(text, str) or not text.strip():
                raise ValueError(f"{where}.changes[{change_index}] 必须是非空字符串")
            if len(text) > 1000:
                raise ValueError(f"{where}.changes[{change_index}] 超过 1000 字")
    return data


def load_changelog(path=CHANGELOG_FILE):
    try:
        with open(path, "r", encoding="utf-8") as handle:
            data = json.load(handle)
    except FileNotFoundError:
        raise ValueError(f"找不到独立更新日志: {path}")
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ValueError(f"无法读取 {path}: {error}")
    return validate_changelog(data, os.path.basename(path))


def require_release(data, version):
    version_parts(version)
    if not any(release["version"] == version for release in data["releases"]):
        raise ValueError(
            f"changelog.json 缺少 v{version} 的更新说明；"
            f"请先在 releases 顶部添加该版本，再执行发布"
        )


def run(command, **kwargs):
    return subprocess.run(command, check=True, **kwargs)


def deploy(server):
    if not SERVER_RE.fullmatch(server):
        raise ValueError(f"非法 SSH 主机别名: {server!r}")
    timestamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    backup = f"/root/changelog-backups/changelog-{timestamp}.json"
    run(["ssh", "-o", "BatchMode=yes", server,
         f"set -eu; test -d '{REMOTE_DIR}'; mkdir -p /root/changelog-backups"])
    run(["scp", "-q", CHANGELOG_FILE, f"{server}:{REMOTE_UPLOAD}"])
    result = run([
        "ssh", "-o", "BatchMode=yes", server,
        "set -eu; "
        f"python3 -m json.tool '{REMOTE_UPLOAD}' >/dev/null; "
        f"if [ -f '{REMOTE_FILE}' ]; then cp -p '{REMOTE_FILE}' '{backup}'; fi; "
        f"chown www:www '{REMOTE_UPLOAD}'; chmod 0644 '{REMOTE_UPLOAD}'; "
        f"mv -f '{REMOTE_UPLOAD}' '{REMOTE_FILE}'"
    ], capture_output=True, text=True, encoding="utf-8", errors="replace")
    if result.stderr:
        print(result.stderr, file=sys.stderr, end="")
    fetched = run([
        "ssh", "-o", "BatchMode=yes", server,
        f"curl -fsS --max-time 15 -H 'Cache-Control: no-cache' '{CHANGELOG_URL}'"
    ], capture_output=True)
    remote_data = json.loads(fetched.stdout.decode("utf-8"))
    local_data = load_changelog()
    if remote_data != local_data:
        raise RuntimeError(f"线上内容与本地不一致；旧文件备份（若存在）: {backup}")
    print(f"[changelog] 已部署并在线核对: {CHANGELOG_URL}")
    print(f"[changelog] 部署前备份（若原文件存在）: {server}:{backup}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--deploy", action="store_true", help="上传并在线核对，不重新发布扩展")
    parser.add_argument("--server", default="hkserver", help="SSH 主机别名，默认 hkserver")
    args = parser.parse_args()
    try:
        data = load_changelog()
        print(f"[changelog] 校验通过：{len(data['releases'])} 个版本")
        if args.deploy:
            deploy(args.server)
    except (ValueError, RuntimeError, OSError, subprocess.CalledProcessError, json.JSONDecodeError) as error:
        print(f"[changelog] 错误: {error}", file=sys.stderr)
        if isinstance(error, subprocess.CalledProcessError) and error.stderr:
            stderr = error.stderr.decode("utf-8", errors="replace") if isinstance(error.stderr, bytes) else error.stderr
            print(stderr, file=sys.stderr, end="")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
