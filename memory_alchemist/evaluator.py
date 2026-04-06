from __future__ import annotations

from typing import Protocol


class OutcomeEvaluator(Protocol):
    def evaluate(self, transcript: str, explicit_signal: int | None = None) -> int:
        ...


class RuleBasedOutcomeEvaluator:
    POSITIVE = ("thanks", "great", "perfect", "works", "solved", "helpful", "good")
    NEGATIVE = ("wrong", "bad", "error", "failed", "not working", "issue", "problem")

    def evaluate(self, transcript: str, explicit_signal: int | None = None) -> int:
        if explicit_signal in {-1, 0, 1}:
            return explicit_signal

        text = transcript.lower()
        has_positive = any(keyword in text for keyword in self.POSITIVE)
        has_negative = any(keyword in text for keyword in self.NEGATIVE)

        if has_positive and not has_negative:
            return 1
        if has_negative and not has_positive:
            return -1
        return 0
