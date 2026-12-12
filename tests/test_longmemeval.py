"""Exercise the selector with an invented release, offline."""

import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.longmemeval import select


TOPICS = (
    "single-session-user", "single-session-assistant", "single-session-preference",
    "temporal-reasoning", "knowledge-update", "multi-session",
)


def question(index):
    group = index % 7
    return {
        "question_id": f"case-{index:03}" + ("_abs" if group == 6 else ""),
        "question_type": TOPICS[group % len(TOPICS)],
        "question": f"Where is exhibit {index}?",
        "answer": f"Room {index}",
        "question_date": "2025/01/03 (Fri) 08:00",
        "haystack_sessions": [
            [{"role": "user", "content": "A distractor."}],
            [{"role": "assistant", "content": f"Room {index}"}],
        ],
        "haystack_session_ids": ["elsewhere", "here"],
        "answer_session_ids": ["here"],
    }


class Selection(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.source, self.history, self.questions = [
            Path(folder.name) / name for name in ("source", "history", "questions")
        ]
        self.rows = [question(i) for i in reversed(range(500))]
        self.args = list(map(str, (self.source, self.history, self.questions)))

    def select_fixture(self, *args):
        data = json.dumps(self.rows).encode()
        self.source.write_bytes(data)
        # Only this test process trusts the fixture. The CLI has no checksum override.
        with patch.object(select, "DIGEST", hashlib.sha256(data).hexdigest()):
            select.main([*self.args, *args])

    def test_checksum_before_parsing_or_writing(self):
        self.source.write_bytes(b"not the pinned release")
        with self.assertRaisesRegex(ValueError, "checksum"):
            select.main(self.args)
        self.assertFalse(self.history.exists())
        self.assertFalse(self.questions.exists())

    def test_panel_and_full_keep_history_and_project_only_grading_fields(self):
        for args, count in [((), 7), (("--full",), 500)]:
            with self.subTest(count=count):
                self.select_fixture(*args)
                history = [json.loads(line) for line in self.history.read_text().splitlines()]
                grading = [json.loads(line) for line in self.questions.read_text().splitlines()]
                expected = [question(i) for i in range(count)]
                self.assertEqual(history, expected)
                keys = ("question_id", "question_type", "question_date", "question", "answer")
                self.assertEqual(grading, [{key: row[key] for key in keys} for row in expected])

    def test_incomplete_or_duplicate_release(self):
        self.rows.pop()
        with self.assertRaisesRegex(ValueError, "500 distinct"):
            self.select_fixture()
        self.rows.append(self.rows[0])
        with self.assertRaisesRegex(ValueError, "500 distinct"):
            self.select_fixture("--full")

    def test_missing_and_unexpected_topics(self):
        self.rows = [{**row, "question_type": "multi-session"} for row in self.rows]
        with self.assertRaisesRegex(ValueError, "categories"):
            self.select_fixture()
        self.rows = [question(i) for i in range(500)]
        self.rows[-1]["question_type"] = "unknown"
        with self.assertRaisesRegex(ValueError, "categories"):
            self.select_fixture("--full")
