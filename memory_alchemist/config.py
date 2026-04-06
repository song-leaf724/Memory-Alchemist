from dataclasses import dataclass


@dataclass(slots=True)
class AlchemistConfig:
    alpha: float = 1.0
    decay_lambda: float = 0.01
    forget_score_threshold: float = 0.0
    core_score_threshold: float = 8.0
    core_min_calls: int = 3
    compress_score_threshold: float = 4.0
    compress_cost_threshold: int = 220
    merge_similarity_threshold: float = 0.9
    merge_min_score: float = 2.0
    merge_max_pairs_per_scan: int = 2
    merge_score_bonus: float = 0.5
    similarity_weight: float = 0.65
    importance_weight: float = 0.35
    recall_pool_multiplier: int = 4
    dispatch_interval_seconds: float = 2.0
    synthesis_interval_seconds: float = 2.0
    janitor_interval_seconds: float = 2.0
