"""TranscriptPro backend (optional, self-hosted).

Adds reliable server-side caption extraction and, when Whisper is
installed, speech-to-text for videos without captions.

Run:  uvicorn main:app --host 0.0.0.0 --port 8000
Then paste the server URL into TranscriptPro > Dashboard > Backend.
"""
import os
import re
import tempfile

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from youtube_transcript_api import YouTubeTranscriptApi
from youtube_transcript_api._errors import (
    NoTranscriptFound,
    TranscriptsDisabled,
    VideoUnavailable,
)

app = FastAPI(title="TranscriptPro API", version="1.0.0")

# Restrict in production: ALLOWED_ORIGINS=https://huain12.github.io
origins = os.getenv("ALLOWED_ORIGINS", "*").split(",")
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_methods=["GET"],
    allow_headers=["*"],
)

VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
LANG_ORDER = {
    "auto": ["hi", "ur", "en"],
    "hi": ["hi", "en"],
    "ur": ["ur", "en"],
    "en": ["en"],
    "hi-en": ["hi", "en"],
    "ur-en": ["ur", "en"],
}


@app.get("/health")
def health():
    return {"ok": True, "service": "transcriptpro"}


@app.get("/api/transcript")
def transcript(video_id: str = Query(...), lang: str = Query("auto")):
    if not VIDEO_ID.match(video_id):
        raise HTTPException(400, "Invalid video_id")
    api = YouTubeTranscriptApi()
    try:
        listing = api.list(video_id)
    except (TranscriptsDisabled, VideoUnavailable) as exc:
        # No captions at all -> try speech-to-text if available.
        result = whisper_transcribe(video_id)
        if result:
            return result
        raise HTTPException(
            404,
            "This video has no captions and speech-to-text is not "
            "enabled on this server (install faster-whisper + yt-dlp).",
        ) from exc
    except Exception as exc:  # network / rate limit / blocked IP
        raise HTTPException(502, f"Caption service error: {exc}") from exc

    wanted = LANG_ORDER.get(lang, LANG_ORDER["auto"])
    chosen = None
    for code in wanted:
        for track in listing:
            if track.language_code.lower().startswith(code):
                chosen = track
                break
        if chosen:
            break
    if chosen is None:
        chosen = next(iter(listing), None)
    if chosen is None:
        raise HTTPException(404, "No caption track found for this video")

    fetched = chosen.fetch()
    segments = [
        {"start": s.start, "duration": s.duration, "text": s.text.replace("\n", " ").strip()}
        for s in fetched
        if s.text.strip()
    ]
    return {
        "video_id": video_id,
        "language": chosen.language_code,
        "is_generated": chosen.is_generated,
        "segments": segments,
    }


def whisper_transcribe(video_id: str):
    """Speech-to-text fallback. Requires: pip install faster-whisper yt-dlp
    Returns None when the optional dependencies are not installed."""
    try:
        import yt_dlp
        from faster_whisper import WhisperModel
    except ImportError:
        return None

    model_name = os.getenv("WHISPER_MODEL", "small")
    with tempfile.TemporaryDirectory() as tmp:
        out = os.path.join(tmp, "audio.%(ext)s")
        opts = {
            "format": "bestaudio/best",
            "outtmpl": out,
            "quiet": True,
            "noplaylist": True,
        }
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(
                f"https://www.youtube.com/watch?v={video_id}", download=True
            )
            audio = ydl.prepare_filename(info)
        model = WhisperModel(model_name, device="cpu", compute_type="int8")
        segments_iter, info_lang = model.transcribe(audio, vad_filter=True)
        segments = [
            {"start": s.start, "duration": max(0.1, s.end - s.start), "text": s.text.strip()}
            for s in segments_iter
            if s.text.strip()
        ]
    if not segments:
        return None
    return {
        "video_id": video_id,
        "language": info_lang.language,
        "is_generated": True,
        "source": "whisper",
        "segments": segments,
    }
