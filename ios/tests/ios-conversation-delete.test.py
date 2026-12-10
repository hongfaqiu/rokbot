#!/usr/bin/env python3
"""Tests for iOS per-Bot conversation list deletion helpers and build integration."""

import shutil
import subprocess
import tempfile
from pathlib import Path
import unittest


IOS_ROOT = Path(__file__).resolve().parents[1]

HARNESS = r"""
#import <Foundation/Foundation.h>
#include <stdio.h>
#include <stdlib.h>

#import "RBConversationDelete.m"

static void check(BOOL cond, const char *msg) {
  if (!cond) {
    fprintf(stderr, "FAIL: %s\n", msg);
    exit(1);
  }
}

int main(void) {
  @autoreleasepool {
    NSArray *raw = @[
      @{ @"id": @"hidden-1", @"name": @"Hidden", @"isHiddenFromSidebar": @YES, @"lastMessageAt": @9999 },
      @{ @"id": @"bot-1", @"name": @"Planner", @"lastMessagePreview": @"Budget notes", @"lastMessageAt": @1000 },
      @{ @"id": @"bot-2", @"name": @"Planner", @"lastMessagePreview": @"Sprint roadmap", @"lastMessageAt": @3000 },
      @{ @"id": @"grp-1", @"name": @"Design Squad", @"isGroup": @YES, @"lastMessagePreview": @"Ready", @"lastMessageAt": @2000 },
      @{ @"id": @"bot-long", @"name": @"Very Long Assistant Name", @"lastMessagePreview": @"Done", @"lastMessageAt": @1500 },
    ];

    NSArray<NSDictionary *> *parsed = RBConversationParseAgents(raw);
    check(parsed.count == 4, "Hidden agent must be excluded");
    check([parsed[0][@"id"] isEqualToString:@"bot-2"], "Must sort newest-first");
    check([parsed[1][@"id"] isEqualToString:@"grp-1"] && [parsed[1][@"isGroup"] boolValue], "Group flag preserved");

    NSDictionary *byHint = RBConversationMatchAgent(parsed, @"Other", @"", @"row-bot-1");
    check([byHint[@"id"] isEqualToString:@"bot-1"], "testIdHint exact ID match");

    NSDictionary *dup = RBConversationMatchAgent(parsed, @"Planner", @"Sprint road...", @"");
    check([dup[@"id"] isEqualToString:@"bot-2"], "Duplicate name disambiguates by preview");

    NSDictionary *ambig = RBConversationMatchAgent(parsed, @"Planner", @"", @"");
    check(ambig == nil, "Ambiguous duplicate without preview returns nil");

    NSDictionary *ci = RBConversationMatchAgent(parsed, @"design squad", @"", @"");
    check([ci[@"id"] isEqualToString:@"grp-1"], "Case-insensitive name match");

    NSDictionary *ellip = RBConversationMatchAgent(parsed, @"Very Long Assistant\u2026", @"", @"");
    check([ellip[@"id"] isEqualToString:@"bot-long"], "Ellipsized prefix match");

    printf("IOS_CONV_DELETE_OK\n");
  }
  return 0;
}
"""


class IosConversationDeleteTests(unittest.TestCase):
    def test_parse_and_match_agents_in_clang(self):
        clients_dir = IOS_ROOT / "clients" / "ios"
        with tempfile.TemporaryDirectory() as td:
            src = Path(td) / "harness.m"
            exe = Path(td) / "harness"
            src.write_text(HARNESS, encoding="utf-8")
            subprocess.run(
                [
                    "xcrun", "clang", "-fobjc-arc", "-Wall", "-Wextra", "-Werror", "-Wno-nullability-completeness",
                    "-I", str(clients_dir),
                    "-framework", "Foundation",
                    str(src), "-o", str(exe),
                ],
                check=True,
            )
            res = subprocess.run([str(exe)], check=True, capture_output=True, text=True)
            self.assertIn("IOS_CONV_DELETE_OK", res.stdout)

    def test_build_and_bootstrap_integration(self):
        build_py = (IOS_ROOT / "clients" / "ios" / "build.py").read_text(encoding="utf-8")
        bootstrap = (IOS_ROOT / "clients" / "ios" / "RBBootstrap.m").read_text(encoding="utf-8")
        conv = (IOS_ROOT / "clients" / "ios" / "RBConversationDelete.m").read_text(encoding="utf-8")
        self.assertIn("'RBConversationDelete.m'", build_py)
        self.assertIn('#import "RBConversationDelete.h"', bootstrap)
        self.assertIn("RBEnsureConversationDeleteOnWindow", bootstrap)
        self.assertIn('RBHostRequest(@"POST", @"/api/deleteAgents"', conv)
        self.assertIn("RBConversationMultiDeleteController", conv)


if __name__ == "__main__":
    unittest.main()
