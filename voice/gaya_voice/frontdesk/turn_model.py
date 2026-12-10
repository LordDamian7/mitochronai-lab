"""Local English turn detector, without the multilingual one.

Importing livekit.plugins.turn_detector registers BOTH the English and the multilingual model.
In worker mode (dev/start) LiveKit loads every registered model at startup, and our multilingual
download is incomplete, so the worker crashed with 'Could not find file "model_q8.onnx"' (QA-010).
We only use English, so the multilingual runner is removed before the worker starts.
"""
from __future__ import annotations

from livekit.agents.inference_runner import _InferenceRunner
from livekit.plugins.turn_detector.english import EnglishModel
from livekit.plugins.turn_detector.multilingual import _EUORunnerMultilingual

_InferenceRunner.registered_runners.pop(_EUORunnerMultilingual.INFERENCE_METHOD, None)

__all__ = ["EnglishModel"]
