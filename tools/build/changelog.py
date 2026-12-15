#! /usr/bin/env python3
# -*- coding: utf-8 -*-

import codecs
import os
import re
import sys

import utils

def main():
    # 修复 windows 编码问题
    sys.stdout = codecs.getwriter("utf-8")(sys.stdout.detach())
    sys.stderr = codecs.getwriter("utf-8")(sys.stderr.detach())

    release_title = os.environ.get('RELEASE_TITLE')
    if release_title is None:
        release_title = ""

    repo_root = os.environ.get('GITHUB_WORKSPACE')
    if repo_root is None:
        repo_root = utils.REPO_ROOT

    changelog_path = os.path.join(repo_root, "CHANGELOG.md")

    if os.path.exists(changelog_path):
        with open(changelog_path, "r", encoding="utf8") as f:
            # 首次发布或没有公开远端时，版本标题没有比较链接。
            heading = re.compile(r"^#{1,3}\s+\[?v\d+\.\d+\.\d+(?=[\]\s+-]|$)")
            current_version = False
            for line in f:
                if heading.match(line):
                    if current_version:
                        break
                    current_version = True
                if current_version:
                    print(line.rstrip("\r\n"))
    else:
        print(f"{release_title}")

if __name__ == '__main__':
    main()
