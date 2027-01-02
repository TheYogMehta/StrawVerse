"""Local subtitle generation server for StrawVerse, launched by WhisperSidecarManager."""

import argparse
import asyncio
import gc
import hmac
import json
import os
import queue
import sys
import threading
import time
import uuid
from collections import OrderedDict
from contextlib import asynccontextmanager
from typing import Literal

import uvicorn
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

AUTH_TOKEN = os.environ.get("WHISPER_SIDECAR_TOKEN", "")
# Two large models rarely fit in VRAM/unified memory together, so switching evicts the old one.
MAX_CACHED_MODELS = 1
MAX_FINISHED_JOBS = 50
KEEPALIVE_SECONDS = 10
SAMPLE_RATE = 16000
MAX_MLX_WINDOW_SECONDS = 45.0
MLX_WINDOW_PAD_SECONDS = 0.25

MLX_MODELS: dict[str, dict[str, str]] = {
    "large-v3-turbo": {
        "fp16": "mlx-community/whisper-large-v3-turbo",
        "4bit": "mlx-community/whisper-large-v3-turbo-q4",
    },
    "large-v3": {
        "fp16": "mlx-community/whisper-large-v3-mlx",
        "4bit": "mlx-community/whisper-large-v3-mlx-4bit",
    },
    "distil-large-v3": {
        "fp16": "mlx-community/distil-whisper-large-v3",
        "4bit": "mlx-community/distil-whisper-large-v3",
    },
}


class JobRequest(BaseModel):
    audio_path: str
    model: Literal["large-v3-turbo", "large-v3", "distil-large-v3"]
    task: Literal["transcribe", "translate"] = "transcribe"
    device: Literal["cpu", "cuda", "mlx"] = "cpu"
    compute_type: Literal["int8", "auto", "fp16", "4bit"] = "int8"


class Job:
    def __init__(self, request: JobRequest):
        self.id = uuid.uuid4().hex
        self.request = request
        self.cancelled = threading.Event()
        self.finished = False
        self.events: list[tuple[str, dict]] = []

    def emit(self, name: str, data: dict):
        self.events.append((name, data))
        if name in ("done", "error"):
            self.finished = True


jobs: "OrderedDict[str, Job]" = OrderedDict()
pending: "queue.Queue[Job]" = queue.Queue()
models: "OrderedDict[tuple[str, str, str], object]" = OrderedDict()


def get_model(name: str, device: str, compute_type: str):
    from faster_whisper import WhisperModel

    key = (name, device, compute_type)
    if key in models:
        models.move_to_end(key)
        return models[key]
    while len(models) >= MAX_CACHED_MODELS:
        models.popitem(last=False)
        gc.collect()
    models[key] = WhisperModel(name, device=device, compute_type=compute_type)
    return models[key]


class Cancelled(Exception):
    pass


def resolve_mlx_repo(name: str, compute_type: str) -> str:
    variants = MLX_MODELS.get(name)
    if not variants:
        raise ValueError(f"Unsupported MLX model: {name}")
    precision = "4bit" if compute_type == "4bit" else "fp16"
    return variants.get(precision) or variants["fp16"]


def clear_mlx_cache():
    gc.collect()
    try:
        import mlx.core as mx

        if hasattr(mx, "clear_cache"):
            mx.clear_cache()
        elif hasattr(mx, "metal") and hasattr(mx.metal, "clear_cache"):
            mx.metal.clear_cache()
    except Exception:
        pass


def group_speech_windows(
    timestamps: list[dict],
    total_samples: int,
    sample_rate: int = SAMPLE_RATE,
    max_window_s: float = MAX_MLX_WINDOW_SECONDS,
    pad_s: float = MLX_WINDOW_PAD_SECONDS,
) -> list[tuple[int, int]]:
    """Group VAD speech intervals into bounded windows for progress and cancellation."""
    if total_samples <= 0 or not timestamps:
        return []
    max_samples = max(1, int(max_window_s * sample_rate))
    pad_samples = int(pad_s * sample_rate)

    windows: list[tuple[int, int]] = []
    cur_start: int | None = None
    cur_end = 0
    for ts in timestamps:
        start = max(0, int(ts["start"]) - pad_samples)
        end = min(total_samples, int(ts["end"]) + pad_samples)
        if end <= start:
            continue
        if cur_start is None:
            cur_start, cur_end = start, end
            continue
        if end - cur_start <= max_samples:
            cur_end = max(cur_end, end)
        else:
            windows.append((cur_start, cur_end))
            cur_start, cur_end = start, end
    if cur_start is not None:
        windows.append((cur_start, cur_end))

    # Split any single speech span longer than max_samples.
    bounded: list[tuple[int, int]] = []
    for start, end in windows:
        pos = start
        while end - pos > max_samples:
            bounded.append((pos, pos + max_samples))
            pos += max_samples
        if end > pos:
            bounded.append((pos, end))
    return bounded


def fixed_audio_windows(
    total_samples: int,
    sample_rate: int = SAMPLE_RATE,
    max_window_s: float = MAX_MLX_WINDOW_SECONDS,
) -> list[tuple[int, int]]:
    if total_samples <= 0:
        return []
    step = max(1, int(max_window_s * sample_rate))
    return [(pos, min(total_samples, pos + step)) for pos in range(0, total_samples, step)]


def run_faster_whisper(job: Job, device: str, compute_type: str):
    def check_cancelled():
        if job.cancelled.is_set():
            raise Cancelled

    request = job.request
    check_cancelled()
    job.emit("progress", {"pct": 0, "stage": "loading_model"})
    model = get_model(request.model, device, compute_type)
    check_cancelled()

    english_only = request.model.startswith("distil-")
    job.emit("progress", {"pct": 0, "stage": "transcribing"})
    segments, info = model.transcribe(
        request.audio_path,
        task="transcribe" if english_only else request.task,
        language="en" if english_only else None,
        language_detection_segments=4,
        condition_on_previous_text=not english_only,
        vad_filter=True,
    )

    results = []
    last_pct = 0
    for segment in segments:
        check_cancelled()
        text = segment.text.strip()
        if text:
            results.append({"start": segment.start, "end": segment.end, "text": text})
        pct = min(99, int(segment.end / info.duration * 100)) if info.duration else 0
        if pct > last_pct:
            last_pct = pct
            job.emit("progress", {"pct": pct, "stage": "transcribing"})
    check_cancelled()

    translated = request.task == "translate" and not english_only
    job.emit(
        "done",
        {
            "pct": 100,
            "language": "en" if translated else info.language,
            "segments": results,
        },
    )


def run_mlx_whisper(job: Job):
    import mlx_whisper
    from faster_whisper.audio import decode_audio

    def check_cancelled():
        if job.cancelled.is_set():
            raise Cancelled

    request = job.request
    repo = resolve_mlx_repo(request.model, request.compute_type)
    english_only = request.model.startswith("distil-")
    task = "transcribe" if english_only else request.task

    check_cancelled()
    job.emit("progress", {"pct": 0, "stage": "loading_model"})
    audio = decode_audio(request.audio_path, sampling_rate=SAMPLE_RATE)
    total_samples = len(audio)
    total_duration = total_samples / SAMPLE_RATE if total_samples else 0.0
    check_cancelled()

    try:
        from faster_whisper.vad import get_speech_timestamps

        timestamps = get_speech_timestamps(audio, sampling_rate=SAMPLE_RATE)
        windows = group_speech_windows(timestamps, total_samples)
    except Exception as err:
        print(
            f"Job {job.id}: VAD unavailable, using fixed windows ({err!r})",
            file=sys.stderr,
            flush=True,
        )
        windows = fixed_audio_windows(total_samples)

    if not windows:
        job.emit(
            "done",
            {
                "pct": 100,
                "language": "en" if english_only or task == "translate" else "und",
                "segments": [],
            },
        )
        return

    job.emit("progress", {"pct": 0, "stage": "transcribing"})
    results = []
    detected_language = "en" if english_only else None
    last_pct = 0

    try:
        for start_sample, end_sample in windows:
            check_cancelled()
            chunk = audio[start_sample:end_sample]
            offset = start_sample / SAMPLE_RATE
            try:
                output = mlx_whisper.transcribe(
                    chunk,
                    path_or_hf_repo=repo,
                    task=task,
                    language=detected_language,
                    condition_on_previous_text=not english_only,
                    verbose=False,
                )
            except Exception as err:
                fallback_repo = MLX_MODELS[request.model]["fp16"]
                if repo != fallback_repo and not results:
                    print(
                        f"Job {job.id}: 4-bit MLX repo {repo} failed ({err!r}), retrying {fallback_repo}",
                        file=sys.stderr,
                        flush=True,
                    )
                    repo = fallback_repo
                    output = mlx_whisper.transcribe(
                        chunk,
                        path_or_hf_repo=repo,
                        task=task,
                        language=detected_language,
                        condition_on_previous_text=not english_only,
                        verbose=False,
                    )
                else:
                    raise

            check_cancelled()
            if detected_language is None:
                lang = output.get("language")
                if isinstance(lang, str) and lang:
                    detected_language = lang

            for segment in output.get("segments") or []:
                text = (segment.get("text") or "").strip()
                if not text:
                    continue
                results.append(
                    {
                        "start": offset + float(segment.get("start", 0.0)),
                        "end": offset + float(segment.get("end", 0.0)),
                        "text": text,
                    }
                )

            if total_duration > 0:
                pct = min(99, int((end_sample / SAMPLE_RATE) / total_duration * 100))
                if pct > last_pct:
                    last_pct = pct
                    job.emit("progress", {"pct": pct, "stage": "transcribing"})
    finally:
        clear_mlx_cache()

    check_cancelled()
    translated = task == "translate" and not english_only
    job.emit(
        "done",
        {
            "pct": 100,
            "language": "en" if translated else (detected_language or "und"),
            "segments": results,
        },
    )


def run_job(job: Job):
    request = job.request
    if request.device == "mlx":
        try:
            run_mlx_whisper(job)
            return
        except Cancelled:
            raise
        except Exception as err:
            if job.cancelled.is_set():
                raise Cancelled
            print(
                f"Job {job.id}: MLX failed ({err!r}), falling back to CPU faster-whisper",
                file=sys.stderr,
                flush=True,
            )
            run_faster_whisper(job, device="cpu", compute_type="int8")
            return
    run_faster_whisper(job, device=request.device, compute_type=request.compute_type)


def worker():
    while True:
        job = pending.get()
        try:
            run_job(job)
        except Cancelled:
            job.emit("error", {"code": "cancelled", "message": "Cancelled"})
        except Exception as err:
            print(f"Job {job.id} failed: {err!r}", file=sys.stderr, flush=True)
            job.emit("error", {"code": "failed", "message": str(err) or repr(err)})


def prune_finished_jobs():
    finished = [job_id for job_id, job in jobs.items() if job.finished]
    for job_id in finished[: max(0, len(finished) - MAX_FINISHED_JOBS)]:
        del jobs[job_id]


def require_token(x_sidecar_token: str = Header(default="")):
    if not AUTH_TOKEN or not hmac.compare_digest(
        x_sidecar_token.encode(), AUTH_TOKEN.encode()
    ):
        raise HTTPException(status_code=401, detail="Unauthorized")


def find_job(job_id: str) -> Job:
    job = jobs.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Unknown job")
    return job


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Daemon thread: a native transcription call must not keep the process alive.
    threading.Thread(target=worker, daemon=True).start()
    yield
    for job in jobs.values():
        job.cancelled.set()


app = FastAPI(
    lifespan=lifespan,
    dependencies=[Depends(require_token)],
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "queue_depth": sum(not job.finished for job in jobs.values()),
        "loaded_models": [key[0] for key in list(models)],
    }


@app.post("/jobs")
async def create_job(request: JobRequest):
    if not os.path.isfile(request.audio_path):
        raise HTTPException(status_code=400, detail="audio_path does not exist")
    prune_finished_jobs()
    job = Job(request)
    jobs[job.id] = job
    pending.put(job)
    return {"job_id": job.id}


@app.get("/jobs/{job_id}/events")
async def job_events(job_id: str):
    job = find_job(job_id)

    async def stream():
        sent = 0
        last_write = time.monotonic()
        while True:
            while sent < len(job.events):
                name, data = job.events[sent]
                sent += 1
                last_write = time.monotonic()
                yield f"event: {name}\ndata: {json.dumps(data)}\n\n"
                if name in ("done", "error"):
                    return
            if time.monotonic() - last_write > KEEPALIVE_SECONDS:
                last_write = time.monotonic()
                yield ": keepalive\n\n"
            await asyncio.sleep(0.2)

    return StreamingResponse(stream(), media_type="text/event-stream")


@app.post("/jobs/{job_id}/cancel")
async def cancel_job(job_id: str):
    find_job(job_id).cancelled.set()
    return {"ok": True}


def exit_with_parent(parent_pid: int):
    """Stops the server if Electron dies without running its quit handlers."""
    if sys.platform == "win32":
        import ctypes

        SYNCHRONIZE = 0x00100000
        INFINITE = 0xFFFFFFFF
        kernel32 = ctypes.windll.kernel32
        kernel32.OpenProcess.restype = ctypes.c_void_p
        handle = kernel32.OpenProcess(SYNCHRONIZE, False, parent_pid)
        if handle:
            kernel32.WaitForSingleObject(ctypes.c_void_p(handle), INFINITE)
        os._exit(0)
    while True:
        try:
            os.kill(parent_pid, 0)
        except ProcessLookupError:
            os._exit(0)
        except PermissionError:
            pass
        time.sleep(1)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--parent-pid", type=int, required=True)
    args = parser.parse_args()

    threading.Thread(
        target=exit_with_parent, args=(args.parent_pid,), daemon=True
    ).start()
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=args.port,
        log_level="warning",
        timeout_graceful_shutdown=2,
    )
    os._exit(0)


if __name__ == "__main__":
    main()
