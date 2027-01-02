import sys
import types
import unittest
from unittest.mock import MagicMock, patch

# Stub heavy runtime deps so server.py can be imported without a venv.
for mod_name in ("uvicorn", "fastapi", "fastapi.responses", "pydantic"):
    if mod_name not in sys.modules:
        sys.modules[mod_name] = MagicMock()

# Provide a minimal BaseModel so JobRequest class definition succeeds cleanly.
class _BaseModel:
    def __init__(self, **kwargs):
        for k, v in kwargs.items():
            setattr(self, k, v)

sys.modules["pydantic"].BaseModel = _BaseModel
sys.modules["fastapi"].Depends = lambda x: x
sys.modules["fastapi"].Header = lambda default="": default
sys.modules["fastapi"].FastAPI = MagicMock()
sys.modules["fastapi"].HTTPException = Exception

import server


class TestMlxSidecar(unittest.TestCase):
    def test_resolve_mlx_repo(self):
        self.assertEqual(
            server.resolve_mlx_repo("large-v3-turbo", "4bit"),
            "mlx-community/whisper-large-v3-turbo-q4",
        )
        self.assertEqual(
            server.resolve_mlx_repo("large-v3-turbo", "fp16"),
            "mlx-community/whisper-large-v3-turbo",
        )
        self.assertEqual(
            server.resolve_mlx_repo("distil-large-v3", "4bit"),
            "mlx-community/distil-whisper-large-v3",
        )
        with self.assertRaises(ValueError):
            server.resolve_mlx_repo("invalid-model", "fp16")

    def test_group_speech_windows(self):
        sr = server.SAMPLE_RATE
        # Two short utterances close together merge into one window; a distant one splits.
        timestamps = [
            {"start": 1 * sr, "end": 5 * sr},
            {"start": 7 * sr, "end": 12 * sr},
            {"start": 60 * sr, "end": 70 * sr},
        ]
        windows = server.group_speech_windows(timestamps, total_samples=80 * sr)
        self.assertEqual(len(windows), 2)
        self.assertLessEqual(windows[0][0], 1 * sr)
        self.assertGreaterEqual(windows[0][1], 12 * sr)
        self.assertLessEqual(windows[1][0], 60 * sr)
        self.assertGreaterEqual(windows[1][1], 70 * sr)

    def test_group_speech_windows_splits_long_span(self):
        sr = server.SAMPLE_RATE
        timestamps = [{"start": 0, "end": 100 * sr}]
        windows = server.group_speech_windows(
            timestamps, total_samples=100 * sr, max_window_s=45.0, pad_s=0.0
        )
        self.assertEqual(windows, [(0, 45 * sr), (45 * sr, 90 * sr), (90 * sr, 100 * sr)])

    def test_mlx_transcribe_offsets_language_pin_and_progress(self):
        sr = server.SAMPLE_RATE
        fake_audio = [0.0] * (80 * sr)
        calls = []

        def fake_transcribe(chunk, **kwargs):
            calls.append((len(chunk), kwargs))
            return {
                "language": "ja" if len(calls) == 1 else "en",
                "segments": [{"start": 0.5, "end": 2.0, "text": f"line-{len(calls)}"}],
            }

        fake_mlx = types.ModuleType("mlx_whisper")
        fake_mlx.transcribe = fake_transcribe

        fake_fw_audio = types.ModuleType("faster_whisper.audio")
        fake_fw_audio.decode_audio = lambda _path, sampling_rate=sr: fake_audio

        fake_fw_vad = types.ModuleType("faster_whisper.vad")
        fake_fw_vad.get_speech_timestamps = lambda _audio, sampling_rate=sr: [
            {"start": 0, "end": 10 * sr},
            {"start": 50 * sr, "end": 60 * sr},
        ]

        req = server.JobRequest(
            audio_path="/tmp/fake.mp4",
            model="large-v3-turbo",
            task="transcribe",
            device="mlx",
            compute_type="4bit",
        )
        job = server.Job(req)

        with patch.dict(
            sys.modules,
            {
                "mlx_whisper": fake_mlx,
                "faster_whisper.audio": fake_fw_audio,
                "faster_whisper.vad": fake_fw_vad,
            },
        ), patch.object(server, "clear_mlx_cache"):
            server.run_mlx_whisper(job)

        self.assertEqual(len(calls), 2)
        self.assertIsNone(calls[0][1]["language"])
        self.assertEqual(calls[1][1]["language"], "ja")

        done_events = [data for name, data in job.events if name == "done"]
        self.assertEqual(len(done_events), 1)
        payload = done_events[0]
        self.assertEqual(payload["language"], "ja")
        self.assertEqual(len(payload["segments"]), 2)
        self.assertAlmostEqual(payload["segments"][0]["start"], 0.5)
        self.assertGreater(payload["segments"][1]["start"], 49.0)

        progress_pcts = [
            data["pct"] for name, data in job.events if name == "progress"
        ]
        self.assertTrue(any(p > 0 for p in progress_pcts))

    def test_mlx_cancels_between_windows(self):
        sr = server.SAMPLE_RATE
        fake_audio = [0.0] * (80 * sr)
        calls = 0

        def fake_transcribe(_chunk, **_kwargs):
            nonlocal calls
            calls += 1
            job.cancelled.set()
            return {"language": "en", "segments": [{"start": 0.0, "end": 1.0, "text": "x"}]}

        fake_mlx = types.ModuleType("mlx_whisper")
        fake_mlx.transcribe = fake_transcribe
        fake_fw_audio = types.ModuleType("faster_whisper.audio")
        fake_fw_audio.decode_audio = lambda _path, sampling_rate=sr: fake_audio
        fake_fw_vad = types.ModuleType("faster_whisper.vad")
        fake_fw_vad.get_speech_timestamps = lambda _audio, sampling_rate=sr: [
            {"start": 0, "end": 10 * sr},
            {"start": 50 * sr, "end": 60 * sr},
        ]

        job = server.Job(
            server.JobRequest(
                audio_path="/tmp/fake.mp4",
                model="large-v3-turbo",
                task="transcribe",
                device="mlx",
                compute_type="fp16",
            )
        )

        with patch.dict(
            sys.modules,
            {
                "mlx_whisper": fake_mlx,
                "faster_whisper.audio": fake_fw_audio,
                "faster_whisper.vad": fake_fw_vad,
            },
        ), patch.object(server, "clear_mlx_cache"):
            with self.assertRaises(server.Cancelled):
                server.run_mlx_whisper(job)

        self.assertEqual(calls, 1)

    def test_mlx_falls_back_to_cpu_on_error(self):
        job = server.Job(
            server.JobRequest(
                audio_path="/tmp/fake.mp4",
                model="large-v3-turbo",
                task="transcribe",
                device="mlx",
                compute_type="fp16",
            )
        )
        with patch.object(
            server, "run_mlx_whisper", side_effect=ImportError("no mlx")
        ), patch.object(server, "run_faster_whisper") as fallback:
            server.run_job(job)
            fallback.assert_called_once_with(job, device="cpu", compute_type="int8")


if __name__ == "__main__":
    unittest.main()
