# TranscriptPro Backend (optional)

Server-side caption extraction + optional Whisper speech-to-text.

## Run locally
```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000
```
Test: `curl "http://localhost:8000/api/transcript?video_id=jNQXAC9IVRw&lang=auto"`

## Speech-to-text (caption-less videos)
```bash
pip install faster-whisper yt-dlp
WHISPER_MODEL=small uvicorn main:app --port 8000
```

## Deploy
Any VPS/cloud that runs Python: install requirements, run uvicorn behind
HTTPS (Caddy/Nginx/Render/Railway/Fly.io). Set
`ALLOWED_ORIGINS=https://huain12.github.io` in production.
Then open TranscriptPro → Dashboard → Backend connection and paste the
server URL. Extraction will try your backend first.

Note: YouTube may rate-limit datacenter IPs. If extraction starts
failing on a cloud host, use a residential proxy via
youtube-transcript-api's proxy support or run the backend on a home
connection.
