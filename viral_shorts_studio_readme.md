# Viral Shorts Studio

A local-first web application and Python media pipeline for turning long-form YouTube videos into polished, high-retention 9:16 vertical Shorts (`1080×1920` and `1440×2560` 2K).

Each video lives in its own self-contained project folder under `~/Desktop/shorts_projects/<video-slug>/`, keeping source videos, logos, overlays, `.srt` captions, and rendered Shorts neatly organized.

---

## Features

- **Per-Video Project Folders:** Automatic organization into `source/`, `assets/`, `captions/`, `output/`, and `project.json`, plus an optional `_shared_assets/` folder for reusable channel logos and BGM.
- **Flexible Source Downloads:** Download full episodes or **selected range only** (`--range "MM:SS-MM:SS"`) via `yt-dlp`. Trimmed downloads record metadata in `project.json` so render timestamps auto-convert cleanly.
- **Framed 16:9 Vertical Layout:** Centers the full widescreen video inside a 9:16 canvas over your choice of background (`blur`, `solid` hex color, or custom `image`).
- **Clear Top Captions:** Synced `.srt` subtitles rendered at the top (`Alignment=8`) in bold **Helvetica Neue** (configurable font, size, and top margin).
- **Still-Image Hook Intro (No AI Voiceover):** Uses a 3.0-second still frame (`--hook-at` or custom `--hook-image`) with the opening hook caption, subtle tension riser, and transition bass hit—automatically exporting a matching `*_thumbnail.jpg`.
- **Brand Assets & Audio:** Supports a persistent `--logo` watermark (inside YouTube Shorts safe zones), repeatable timed `--overlay` pop-ups (`image.png@START-END`), and looped/ducked background music (`--bgm`).
- **1080p & 2K Export:** Scales video, captions, logos, and overlays proportionally for both `1080p` (`1080×1920`) and `2k` (`1440×2560`).

---

## Project Folder Structure

```text
~/Desktop/shorts_projects/
├── _shared_assets/                # Optional logos/BGM shared across all projects
└── <video-slug>/
    ├── source/
    │   ├── full_video.mp4         # Downloaded source (or trimmed section)
    │   └── full_video_thumb.jpg   # Auto-generated preview thumbnail
    ├── assets/
    │   ├── logo.png               # Original uploaded asset (preserved)
    │   ├── logo_thumb.jpg         # Auto-generated lightweight preview
    │   └── bg_music.mp3
    ├── captions/
    │   └── clip01.srt             # Saved .srt caption files
    ├── output/
    │   ├── clip01_1080p.mp4       # Final rendered Short
    │   └── clip01_1080p_thumbnail.jpg
    └── project.json               # Metadata, URL, clips, assets, saved render config
```

---

## Prerequisites

- **macOS** (Apple Silicon or Intel)
- **System Tools:** `ffmpeg`, `ffprobe`, `yt-dlp`, and `deno`
- **Python 3** with `fastapi`, `uvicorn`, `python-multipart`, and `pydantic`
- **Node.js & npm** (for the Vite/React frontend)

---

## Setup & Installation

### 1. Backend (`server/`)

Place `download_video.py`, `build_short.py`, and `server.py` inside `~/Desktop/shorts_studio/server/`:

```bash
cd ~/Desktop/shorts_studio/python_runner
chmod +x download_video.py build_short.py

# Create a virtual environment (recommended on macOS)
python3 -m venv .venv
source .venv/bin/activate

pip install fastapi uvicorn python-multipart pydantic
```

Start the local FastAPI bridge:

```bash
python3 -m uvicorn server:app --host 127.0.0.1 --port 8000 --reload
```

Verify it is running by visiting `http://127.0.0.1:8000/api/projects` (should return `[]` or your existing projects).

### 2. Frontend (Vite / React)

In your exported Google AI Studio frontend directory:

```bash
npm install
# If you hit an esbuild peer dependency conflict with Vite 8:
# npm install --legacy-peer-deps

# Approve esbuild's postinstall script if prompted:
npm install-scripts approve esbuild
```

Configure your `.env` file:

```env
APP_URL=http://localhost:5173
VITE_LOCAL_API_URL=http://127.0.0.1:8000
GEMINI_API_KEY=your_gemini_api_key_here
```

Start the dev server:

```bash
npm run dev
```

*(Optional)* If you see a Vite warning about `__dirname` in `vite.config.ts`, replace `__dirname` with `import.meta.dirname`.

---

## Standalone CLI Usage

Both Python scripts can also be run directly without the web UI.

### `download_video.py`

```bash
# Download full video (up to 2K) into a project folder
python3 download_video.py "https://www.youtube.com/watch?v=VIDEO_ID" \
  --project my-podcast -q 2k

# Download only a specific timestamp range
python3 download_video.py "https://www.youtube.com/watch?v=VIDEO_ID" \
  --project my-podcast -q 2k -r "23:18-24:12" -o clip01.mp4
```

### `build_short.py`

```bash
python3 build_short.py \
  ~/Desktop/shorts_projects/my-podcast/source/full_video.mp4 \
  ~/Desktop/shorts_projects/my-podcast/captions/clip01.srt \
  "23:19.2-24:11.2" \
  --project my-podcast \
  --quality 2k \
  --bg-mode blur \
  --hook-text "He did NOT hold back..." \
  --hook-at "24:00.5" \
  --logo ~/Desktop/shorts_projects/my-podcast/assets/logo.png \
  --logo-pos bottom-center \
  --overlay ~/Desktop/shorts_projects/my-podcast/assets/stat_card.png@6.0-11.0 \
  --bgm ~/Desktop/shorts_projects/my-podcast/assets/beat.mp3 \
  -o clip01_short_2k.mp4
```

---

## Local API Endpoints (`server.py`)

| Endpoint | Method | Description |
| :--- | :--- | :--- |
| `/api/projects` | `GET` | List all project summaries (`ProjectSummary[]`). |
| `/api/projects` | `POST` | Create a new project folder (`{ title, youtubeUrl, slug? }`). |
| `/api/projects/{id}` | `GET` / `DELETE` | Fetch full `ProjectData` or delete a project folder. |
| `/api/projects/{id}/download` | `POST` | Run `download_video.py` (full or range-only) and return `SourceVideo`. |
| `/api/projects/{id}/assets` | `GET` / `POST` | List or upload assets (`FormData`: `file`, `name`, `category`, `scope`). |
| `/api/projects/{id}/assets/{assetId}` | `DELETE` | Delete an asset and its `*_thumb.jpg` preview. |
| `/api/projects/{id}/captions` | `POST` | Save a `ClipCaptionBundle` `.srt` file to `captions/`. |
| `/api/projects/{id}/render` | `POST` | Queue a `build_short.py` render job using `RenderConfig`. |
| `/api/jobs/{jobId}` | `GET` | Poll render job status (`queued`, `running`, `completed`, `failed`) and logs. |
| `/files/...` | `GET` | Static file serving for project videos, thumbnails, and assets. |

---

## Troubleshooting

- **`zsh: command not found: uvicorn`**: Run with `python3 -m uvicorn server:app --host 127.0.0.1 --port 8000 --reload` or activate your `.venv` first (`source .venv/bin/activate`).
- **`projects.map is not a function`**: Make sure you are running the latest `server.py`, which returns a plain `ProjectSummary[]` array from `GET /api/projects`.
- **Vite `ERESOLVE` on `esbuild`**: Update `"esbuild": "^0.28.0"` in `package.json` or run `npm install --legacy-peer-deps`.