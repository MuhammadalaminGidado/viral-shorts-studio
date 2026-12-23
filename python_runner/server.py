#!/usr/bin/env python3
import base64
import json
import mimetypes
import os
import re
import shutil
import subprocess
import tempfile
import sys
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

PROJECTS_ROOT = Path.home() / "Desktop" / "shorts_projects"
SHARED_ASSETS_DIR = PROJECTS_ROOT / "_shared_assets"
SCRIPTS_DIR = Path(__file__).resolve().parent
CHUNK_SECONDS = 90

ALLOWED_MEDIA_EXTENSIONS = {
    ".mp4",
    ".mov",
    ".mkv",
    ".webm",
    ".m4v",
    ".mp3",
    ".wav",
    ".m4a",
    ".aac",
    ".ogg",
    ".flac",
}

PROJECTS_ROOT.mkdir(parents=True, exist_ok=True)
SHARED_ASSETS_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="Viral Shorts Studio Local API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/files", StaticFiles(directory=str(PROJECTS_ROOT)), name="files")

JOBS: dict[str, dict[str, Any]] = {}
JOBS_LOCK = threading.Lock()

AUDIO_SESSIONS: dict[str, dict[str, Any]] = {}
AUDIO_SESSIONS_LOCK = threading.Lock()


LOG_TS_RE = re.compile(r"^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\]")


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def format_log_timestamp() -> str:
    return f"[{datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')}]"


def stamp_log(message: str) -> str:
    text = message.rstrip()
    if not text or LOG_TS_RE.match(text):
        return text
    return f"{format_log_timestamp()} {text}"


def log_event(message: str, error: bool = False) -> None:
    stream = sys.stderr if error else sys.stdout
    for line in str(message).splitlines() or [""]:
        print(stamp_log(line), file=stream, flush=True)


@app.middleware("http")
async def log_http_requests(request: Request, call_next):
    started = time.perf_counter()
    response = await call_next(request)
    elapsed_ms = round((time.perf_counter() - started) * 1000)
    path = request.url.path
    if request.url.query:
        path = f"{path}?{request.url.query}"
    if path.startswith("/api/") or response.status_code >= 400:
        log_event(
            f"{request.method} {path} {response.status_code} {elapsed_ms}ms",
            error=response.status_code >= 500,
        )
    return response


def slugify(text: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", text.strip().lower()).strip("-")
    return slug[:60] or "project"


def next_versioned_filename(desired_name: str, existing_names: set[str]) -> str:
    """Append sequential (1), (2), ... before extension so old renders are never overwritten."""
    p = Path(desired_name)
    ext = p.suffix or ".mp4"
    base_stem = re.sub(r" \(\d+\)$", "", p.stem)
    pattern = re.compile(rf"^{re.escape(base_stem)} \((\d+)\){re.escape(ext)}$", re.IGNORECASE)
    max_version = 0
    for name in existing_names:
        m = pattern.match(name)
        if m:
            num = int(m.group(1))
            if num > max_version:
                max_version = num
    return f"{base_stem} ({max_version + 1}){ext}"


def format_duration(seconds: float) -> str:
    total = max(0, int(round(seconds)))
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    return f"{h:02d}:{m:02d}:{s:02d}" if h > 0 else f"{m:02d}:{s:02d}"


def quality_from_height(height: int | None) -> str:
    if not height:
        return "1080p"
    if height >= 2000:
        return "4k"
    if height >= 1400:
        return "2k"
    if height >= 1000:
        return "1080p"
    return "720p"


def parse_to_seconds(ts: str) -> float:
    parts = [float(p) for p in ts.strip().replace(",", ".").split(":")]
    if len(parts) == 1:
        return parts[0]
    if len(parts) == 2:
        return parts[0] * 60 + parts[1]
    return parts[0] * 3600 + parts[1] * 60 + parts[2]


def to_relative_range(requested_range: str, section_range: str) -> str:
    req_start, req_end = [parse_to_seconds(x) for x in requested_range.split("-", 1)]
    sec_start, _ = [parse_to_seconds(x) for x in section_range.split("-", 1)]
    rel_start = max(0.0, req_start - sec_start)
    rel_end = max(rel_start + 0.1, req_end - sec_start)
    return f"{rel_start:.2f}-{rel_end:.2f}"


def get_allowed_media_roots() -> list[Path]:
    env_roots = os.environ.get("LOCAL_MEDIA_ROOTS", "").strip()
    if env_roots:
        roots = [
            Path(entry.strip().strip('"').strip("'")).expanduser().resolve()
            for entry in env_roots.split(",")
            if entry.strip()
        ]
        if roots:
            return roots

    home = Path.home()
    return [
        (home / "Desktop").resolve(),
        (home / "Downloads").resolve(),
        (home / "Movies").resolve(),
        (home / "Videos").resolve(),
        (home / "Documents").resolve(),
        PROJECTS_ROOT.resolve(),
        SCRIPTS_DIR.resolve(),
    ]


def resolve_allowed_media_path(raw_path: str) -> Path:
    cleaned = raw_path.strip().strip('"').strip("'")
    if not cleaned or "\0" in cleaned:
        raise HTTPException(status_code=400, detail="Valid local disk path is required.")

    candidate = Path(cleaned).expanduser()
    if not candidate.is_absolute():
        raise HTTPException(
            status_code=400,
            detail="Local disk path must be an absolute path (for example ~/Desktop/clipping_content/video.mp4).",
        )

    resolved = candidate.resolve()
    if resolved.suffix.lower() not in ALLOWED_MEDIA_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported media file extension '{resolved.suffix or 'none'}'.",
        )

    allowed_roots = get_allowed_media_roots()
    if not any(resolved == root or resolved.is_relative_to(root) for root in allowed_roots):
        raise HTTPException(
            status_code=403,
            detail="Local disk path must be inside Desktop, Downloads, Movies, Videos, Documents, or shorts_projects (or set LOCAL_MEDIA_ROOTS).",
        )

    if not resolved.is_file():
        raise HTTPException(status_code=404, detail=f"Media file not found on disk: {resolved}")

    return resolved


def resolve_project_dir(project_id: str, create: bool = False) -> Path:
    safe_id = slugify(project_id)
    pdir = (PROJECTS_ROOT / safe_id).resolve()
    if not pdir.is_relative_to(PROJECTS_ROOT.resolve()):
        raise HTTPException(status_code=400, detail="Invalid project identifier.")
    if create:
        for sub in ("source", "assets", "captions", "output"):
            (pdir / sub).mkdir(parents=True, exist_ok=True)
    elif not pdir.is_dir():
        raise HTTPException(status_code=404, detail=f'Project "{project_id}" not found.')
    return pdir


def ensure_project(project_id: str) -> Path:
    return resolve_project_dir(project_id, create=True)


def read_meta(pdir: Path) -> dict[str, Any]:
    meta_file = pdir / "project.json"
    if meta_file.is_file():
        try:
            return json.loads(meta_file.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            pass
    return {
        "id": pdir.name,
        "slug": pdir.name,
        "title": pdir.name.replace("-", " ").title(),
        "youtubeUrl": "",
        "transcript": "",
        "analyzedClips": [],
        "captionsByClip": {},
        "assetMeta": {},
        "sourceMeta": {},
        "outputsMeta": {},
        "updatedAt": now_iso(),
    }


def write_meta(pdir: Path, meta: dict[str, Any]) -> None:
    meta["updatedAt"] = now_iso()
    (pdir / "project.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")


def probe_media(path: Path) -> dict[str, Any]:
    if not shutil.which("ffprobe") or not path.is_file():
        return {}
    res = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height:format=duration",
            "-of",
            "json",
            str(path),
        ],
        capture_output=True,
        text=True,
    )
    if res.returncode != 0:
        return {}
    try:
        data = json.loads(res.stdout)
        stream = (data.get("streams") or [{}])[0]
        fmt = data.get("format") or {}
        return {
            "width": stream.get("width"),
            "height": stream.get("height"),
            "duration": float(fmt["duration"]) if fmt.get("duration") else 0.0,
        }
    except (ValueError, KeyError, IndexError):
        return {}


def probe_media_cached(path: Path, meta: dict[str, Any]) -> tuple[dict[str, Any], bool]:
    if not path.is_file():
        return {}, False
    try:
        st = path.stat()
        mtime_ns = st.st_mtime_ns
        size_bytes = st.st_size
    except OSError:
        return probe_media(path), False

    cache = meta.setdefault("probeCache", {})
    cached = cache.get(path.name)
    if (
        isinstance(cached, dict)
        and cached.get("mtimeNs") == mtime_ns
        and cached.get("sizeBytes") == size_bytes
    ):
        return {
            "width": cached.get("width"),
            "height": cached.get("height"),
            "duration": cached.get("duration"),
        }, False

    info = probe_media(path)
    if info:
        cache[path.name] = {
            "mtimeNs": mtime_ns,
            "sizeBytes": size_bytes,
            "width": info.get("width"),
            "height": info.get("height"),
            "duration": info.get("duration"),
        }
        return info, True
    return {}, False


def create_image_thumb(original: Path) -> Path | None:
    if original.suffix.lower() not in {".png", ".jpg", ".jpeg", ".webp"}:
        return None
    if not shutil.which("ffmpeg"):
        return None
    thumb = original.with_name(f"{original.stem}_thumb.jpg")
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(original),
            "-vf",
            "scale='min(320,iw)':-1",
            "-q:v",
            "4",
            str(thumb),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return thumb if thumb.is_file() else None


def create_video_thumb(video: Path, thumb: Path) -> Path | None:
    if not shutil.which("ffmpeg") or not video.is_file():
        return None
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-ss",
            "1.0",
            "-i",
            str(video),
            "-frames:v",
            "1",
            "-vf",
            "scale='min(480,iw)':-1",
            "-q:v",
            "4",
            str(thumb),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return thumb if thumb.is_file() else None


def default_render_config(source: dict[str, Any] | None) -> dict[str, Any]:
    return {
        "sourceVideoId": source["id"] if source else "",
        "sourcePath": source["relativePath"] if source else "",
        "range": "00:00-00:30",
        "quality": "1080p",
        "hookText": "",
        "introMode": "timestamp",
        "hookAt": "00:05",
        "bgMode": "blur",
        "bgColor": "#0B0F19",
        "videoScale": 100,
        "videoOffsetX": 0,
        "videoOffsetY": 0,
        "bgBlurStrength": 24,
        "bgBrightness": -18,
        "bgSaturation": 115,
        "font": "Helvetica Neue",
        "fontSize": 64,
        "captionMarginTop": 120,
        "fontWeight": "bold",
        "fontItalic": False,
        "textCase": "normal",
        "textColor": "#FFFFFF",
        "outlineColor": "#000000",
        "outlineWidth": 3,
        "captionBgStyle": "box",
        "captionBgColor": "#000000",
        "captionBgOpacity": 0.65,
        "letterSpacing": 0,
        "captionAlignment": 8,
        "captionMarginX": 48,
        "hookPosition": "top",
        "showHookCaption": True,
        "permanentHookCaption": False,
        "showCaptionOnIntro": True,
        "showCaptionOnClip": False,
        "introDelayEnabled": True,
        "introDelaySeconds": 3.0,
        "introSoundEnabled": True,
        "introRiserVolume": 100,
        "introHitVolume": 100,
        "showSubtitles": True,
        "subtitleOffsetSeconds": 0.0,
        "srtRange": "",
        "srtContent": "",
        "logoPos": "bottom-center",
        "logoPositionMode": "preset",
        "logoX": 50,
        "logoY": 82,
        "logoWidth": 260,
        "logoOpacity": 0.95,
        "overlays": [],
        "bgmDb": -21,
        "youtubeTitle": "",
        "youtubeDescription": "",
        "hashtags": ["#Shorts"],
    }


def build_sources_list(
    pdir: Path, meta: dict[str, Any]
) -> tuple[list[dict[str, Any]], bool]:
    source_dir = pdir / "source"
    if not source_dir.is_dir():
        return [], False
    sources: list[dict[str, Any]] = []
    cache_dirty = False
    source_meta = meta.get("source") or {}
    per_file_meta = meta.get("sourceMeta") or {}
    for f in sorted(source_dir.iterdir()):
        if not f.is_file() or f.suffix.lower() not in ALLOWED_MEDIA_EXTENSIONS:
            continue
        thumb = source_dir / f"{f.stem}_thumb.jpg"
        if not thumb.is_file() and f.suffix.lower() in {".mp4", ".mov", ".mkv", ".webm", ".m4v"}:
            create_video_thumb(f, thumb)
        info, probed = probe_media_cached(f, meta)
        cache_dirty = cache_dirty or probed
        w = info.get("width") or 1920
        h = info.get("height") or 1080
        dur = float(info.get("duration") or 0.0)
        fmeta = per_file_meta.get(f.name) or {}
        src_url = fmeta.get("sourceUrl") or meta.get("youtubeUrl") or meta.get("url") or source_meta.get("url") or ""
        origin = fmeta.get("origin") or ("youtube" if src_url and not f.is_symlink() else "local")
        source_platform = fmeta.get("sourcePlatform") or ""
        disk_path = fmeta.get("localDiskPath") or str(f.resolve())
        st = f.stat()
        sources.append(
            {
                "id": f.name,
                "filename": f.name,
                "relativePath": f"source/{f.name}",
                "resolution": f"{w}x{h}",
                "quality": quality_from_height(h),
                "durationSeconds": round(dur, 2),
                "durationFormatted": format_duration(dur),
                "sizeMb": round(st.st_size / (1024 * 1024), 2),
                "thumbnailUrl": f"/files/{pdir.name}/source/{thumb.name}" if thumb.is_file() else "",
                "youtubeUrl": src_url,
                "sourceUrl": src_url,
                "sourcePlatform": source_platform,
                "origin": origin,
                "localDiskPath": disk_path,
                "downloadedAt": datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat(),
            }
        )
    return sources, cache_dirty


def guess_asset_category(name: str, mime: str) -> str:
    lower = name.lower()
    if mime.startswith("audio/") or Path(name).suffix.lower() in {".mp3", ".wav", ".m4a"}:
        return "bgm"
    if "logo" in lower:
        return "logo"
    if "bg" in lower or "background" in lower:
        return "bgImage"
    if "hook" in lower or "thumb" in lower:
        return "hookImage"
    return "overlay"


def build_assets_list(
    folder: Path,
    scope: Literal["project", "shared"],
    project_rel: str,
    meta_map: dict[str, Any],
) -> list[dict[str, Any]]:
    if not folder.is_dir():
        return []
    items: list[dict[str, Any]] = []
    for f in sorted(folder.iterdir()):
        if not f.is_file() or f.name.startswith(".") or f.name.endswith("_thumb.jpg"):
            continue
        mime = mimetypes.guess_type(f.name)[0] or "application/octet-stream"
        thumb = folder / f"{f.stem}_thumb.jpg"
        saved = meta_map.get(f.name) or {}
        rel_path = f"_shared_assets/{f.name}" if scope == "shared" else f"assets/{f.name}"
        file_url = f"/files/_shared_assets/{f.name}" if scope == "shared" else f"/files/{project_rel}/assets/{f.name}"
        thumb_url = (
            f"/files/_shared_assets/{thumb.name}"
            if (scope == "shared" and thumb.is_file())
            else (f"/files/{project_rel}/assets/{thumb.name}" if thumb.is_file() else file_url)
        )
        items.append(
            {
                "id": f.name,
                "name": saved.get("name") or f.stem,
                "originalFilename": f.name,
                "category": saved.get("category") or guess_asset_category(f.name, mime),
                "scope": scope,
                "relativePath": rel_path,
                "previewUrl": thumb_url,
                "mimeType": mime,
                "sizeBytes": f.stat().st_size,
                "width": saved.get("width"),
                "height": saved.get("height"),
                "durationSeconds": saved.get("durationSeconds"),
                "createdAt": saved.get("createdAt")
                or datetime.fromtimestamp(f.stat().st_mtime, tz=timezone.utc).isoformat(),
            }
        )
    return items


def build_outputs_list(
    pdir: Path, meta: dict[str, Any]
) -> tuple[list[dict[str, Any]], bool]:
    out_dir = pdir / "output"
    if not out_dir.is_dir():
        return [], False
    outputs_meta = meta.get("outputsMeta") or {}
    items: list[dict[str, Any]] = []
    cache_dirty = False
    for f in sorted(out_dir.iterdir()):
        if not f.is_file() or f.suffix.lower() != ".mp4":
            continue
        thumb = out_dir / f"{f.stem}_thumbnail.jpg"
        if not thumb.is_file():
            create_video_thumb(f, thumb)
        info, probed = probe_media_cached(f, meta)
        cache_dirty = cache_dirty or probed
        w = info.get("width") or 1080
        h = info.get("height") or 1920
        is_2k = w >= 1440 or h >= 2560
        saved = outputs_meta.get(f.name) or {}
        st = f.stat()
        items.append(
            {
                "id": f.name,
                "filename": f.name,
                "videoPath": f"output/{f.name}",
                "thumbnailPath": f"output/{thumb.name}" if thumb.is_file() else "",
                "thumbnailUrl": f"/files/{pdir.name}/output/{thumb.name}" if thumb.is_file() else "",
                "videoUrl": f"/files/{pdir.name}/output/{f.name}",
                "resolution": "1440x2560" if is_2k else "1080x1920",
                "quality": "2k" if is_2k else "1080p",
                "durationSeconds": round(float(info.get("duration") or 0.0), 2),
                "range": saved.get("range", ""),
                "hookText": saved.get("hookText", ""),
                "youtubeTitle": saved.get("youtubeTitle", f.stem.replace("_", " ")),
                "youtubeDescription": saved.get("youtubeDescription", ""),
                "hashtags": saved.get("hashtags", ["#Shorts"]),
                "createdAt": saved.get("createdAt")
                or datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat(),
            }
        )
    items.sort(key=lambda item: (item["createdAt"], item["filename"]), reverse=True)
    return items, cache_dirty


def _assemble_summary(
    pdir: Path,
    meta: dict[str, Any],
    sources: list[dict[str, Any]],
    outputs: list[dict[str, Any]],
    proj_assets: list[dict[str, Any]],
) -> dict[str, Any]:
    thumb_url = (
        (outputs[0]["thumbnailUrl"] if outputs and outputs[0]["thumbnailUrl"] else "")
        or (sources[0]["thumbnailUrl"] if sources and sources[0]["thumbnailUrl"] else "")
    )
    return {
        "id": pdir.name,
        "slug": pdir.name,
        "title": meta.get("title") or pdir.name.replace("-", " ").title(),
        "youtubeUrl": meta.get("youtubeUrl") or meta.get("url") or "",
        "folderPath": str(pdir),
        "thumbnailUrl": thumb_url,
        "sourceResolution": sources[0]["resolution"] if sources else "",
        "clipCount": len(meta.get("analyzedClips") or []),
        "outputCount": len(outputs),
        "assetCount": len(proj_assets),
        "updatedAt": meta.get("updatedAt") or now_iso(),
    }


def build_project_summary(pdir: Path) -> dict[str, Any]:
    meta = read_meta(pdir)
    sources, src_dirty = build_sources_list(pdir, meta)
    outputs, out_dirty = build_outputs_list(pdir, meta)
    if src_dirty or out_dirty:
        write_meta(pdir, meta)
    proj_assets = build_assets_list(pdir / "assets", "project", pdir.name, meta.get("assetMeta") or {})
    return _assemble_summary(pdir, meta, sources, outputs, proj_assets)


def build_project_data(pdir: Path) -> dict[str, Any]:
    meta = read_meta(pdir)
    sources, src_dirty = build_sources_list(pdir, meta)
    outputs, out_dirty = build_outputs_list(pdir, meta)
    if src_dirty or out_dirty:
        write_meta(pdir, meta)
    proj_assets = build_assets_list(pdir / "assets", "project", pdir.name, meta.get("assetMeta") or {})
    shared_assets = build_assets_list(SHARED_ASSETS_DIR, "shared", "_shared_assets", {})
    summary = _assemble_summary(pdir, meta, sources, outputs, proj_assets)
    captions_dir = pdir / "captions"
    transcript_path = meta.get("transcriptPath") or (
        "captions/transcript.txt" if (captions_dir / "transcript.txt").is_file() else ""
    )
    moments_json_path = meta.get("viralMomentsJsonPath") or (
        "captions/viral_moments.json" if (captions_dir / "viral_moments.json").is_file() else ""
    )
    moments_md_path = meta.get("viralMomentsMdPath") or (
        "captions/viral_moments.md" if (captions_dir / "viral_moments.md").is_file() else ""
    )
    return {
        **summary,
        "transcript": meta.get("transcript") or "",
        "transcriptPath": transcript_path or None,
        "viralMomentsJsonPath": moments_json_path or None,
        "viralMomentsMdPath": moments_md_path or None,
        "sources": sources,
        "analyzedClips": meta.get("analyzedClips") or [],
        "captionsByClip": meta.get("captionsByClip") or {},
        "assets": [*proj_assets, *shared_assets],
        "outputs": outputs,
        "savedRenderConfig": meta.get("savedRenderConfig") or default_render_config(sources[0] if sources else None),
    }


def resolve_asset_file(pdir: Path, rel_or_name: str | None) -> Path | None:
    if not rel_or_name:
        return None
    if rel_or_name.startswith("_shared_assets/"):
        candidate = SHARED_ASSETS_DIR / Path(rel_or_name).name
        return candidate if candidate.is_file() else None
    candidate = pdir / "assets" / Path(rel_or_name).name
    if candidate.is_file():
        return candidate
    shared_candidate = SHARED_ASSETS_DIR / Path(rel_or_name).name
    if shared_candidate.is_file():
        return shared_candidate
    return None


def update_job(job_id: str, **fields: Any) -> None:
    with JOBS_LOCK:
        if job_id in JOBS:
            JOBS[job_id].update(fields)
            JOBS[job_id]["updatedAt"] = now_iso()


def run_render_job(
    job_id: str,
    pdir: Path,
    cmd: list[str],
    output_filename: str,
    output_meta: dict[str, Any],
) -> None:
    update_job(job_id, status="running", progress=15, stage="Rendering Short with FFmpeg...")
    start_msg = stamp_log(f"Started render job {job_id} -> {output_filename}")
    log_event(start_msg)
    logs: list[str] = [start_msg]
    with JOBS_LOCK:
        if job_id in JOBS:
            JOBS[job_id]["logs"] = list(logs)
            JOBS[job_id]["updatedAt"] = now_iso()
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        assert proc.stdout is not None
        for line in proc.stdout:
            text = line.rstrip()
            if text:
                stamped = stamp_log(text)
                logs.append(stamped)
                with JOBS_LOCK:
                    JOBS[job_id]["logs"] = logs[-60:]
                    JOBS[job_id]["updatedAt"] = now_iso()
        proc.wait()
        if proc.returncode != 0:
            raise RuntimeError(f"build_short.py exited with code {proc.returncode}")

        meta = read_meta(pdir)
        outputs_meta = meta.setdefault("outputsMeta", {})
        outputs_meta[output_filename] = output_meta
        write_meta(pdir, meta)

        done_msg = stamp_log(f"Completed render job {job_id} -> {output_filename}")
        log_event(done_msg)
        logs.append(done_msg)
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]["logs"] = logs[-60:]
        update_job(
            job_id,
            status="completed",
            progress=100,
            stage="Completed",
            outputClipId=output_filename,
        )
    except Exception as exc:
        err_msg = stamp_log(f"Render job {job_id} failed: {exc}")
        log_event(err_msg, error=True)
        logs.append(err_msg)
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]["logs"] = logs[-60:]
        update_job(job_id, status="failed", stage="Failed", error=str(exc))


# ---------- Request Models matching src/types/studio.ts ----------
class CreateProjectRequest(BaseModel):
    title: str
    youtubeUrl: str = ""
    slug: str | None = None


class DownloadRequest(BaseModel):
    url: str
    quality: Literal["720p", "1080p", "2k", "4k"] = "2k"
    range: str | None = None
    output: str | None = None
    cookiesBrowser: Literal["", "chrome", "safari", "firefox", "edge", "brave"] | None = None


class LinkLocalSourceRequest(BaseModel):
    diskPath: str
    filename: str | None = None
    copyToProject: bool = False


class UpdateSourceDiskPathRequest(BaseModel):
    localDiskPath: str = ""


class SaveTranscriptRequest(BaseModel):
    transcript: str = ""


class SaveAnalysisRequest(BaseModel):
    transcript: str = ""
    analyzedClips: list[dict[str, Any]] = []


class GenerateClipThumbnailRequest(BaseModel):
    clipId: str
    range: str
    sourceVideoId: str | None = None
    diskPath: str | None = None
    timestampSeconds: float | None = None
    aspect: Literal["16:9", "9:16"] = "16:9"
    thumbnailSource: Literal["start", "custom-timestamp", "upload"] = "start"
    customImageDataUrl: str | None = None


class AudioChunksRequest(BaseModel):
    sourceVideoId: str | None = None
    diskPath: str | None = None


class ClipCaptionBundleReq(BaseModel):
    clipId: str
    range: str
    srtContent: str
    title: str = ""
    description: str = ""
    hashtags: list[str] = []
    updatedAt: str | None = None
    savedPath: str | None = None


class TimedOverlayReq(BaseModel):
    id: str = ""
    assetId: str = ""
    path: str = ""
    name: str = ""
    previewUrl: str = ""
    start: float
    end: float


class RenderConfigReq(BaseModel):
    sourceVideoId: str
    sourcePath: str = ""
    range: str
    quality: Literal["1080p", "2k"] = "1080p"
    hookText: str = ""
    introMode: Literal["timestamp", "image"] = "timestamp"
    hookAt: str = ""
    hookImageAssetId: str | None = None
    hookImagePath: str | None = None
    bgMode: Literal["blur", "solid", "image"] = "blur"
    bgColor: str = "#0B0F19"
    bgImageAssetId: str | None = None
    bgImagePath: str | None = None
    videoScale: float = 100.0
    videoOffsetX: float = 0.0
    videoOffsetY: float = 0.0
    bgBlurStrength: int = 24
    bgBrightness: float | None = None
    bgSaturation: float | None = None
    font: str = "Helvetica Neue"
    fontSize: int = 64
    captionMarginTop: int = 120
    fontWeight: Literal["normal", "bold", "black"] = "bold"
    fontItalic: bool = False
    textCase: Literal["normal", "uppercase", "lowercase"] = "normal"
    textColor: str = "#FFFFFF"
    outlineColor: str = "#000000"
    outlineWidth: float = 3.0
    captionBgStyle: Literal["none", "shadow", "box"] = "box"
    captionBgColor: str = "#000000"
    captionBgOpacity: float = 0.65
    letterSpacing: int = 0
    captionAlignment: int = 8
    captionMarginX: int = 48
    hookPosition: Literal["auto", "top", "center", "bottom"] = "top"
    hookStyle: dict[str, Any] | None = None
    showHookCaption: bool = True
    permanentHookCaption: bool = False
    showCaptionOnIntro: bool | None = None
    showCaptionOnClip: bool | None = None
    captionStartSeconds: float | None = None
    captionEndSeconds: float | None = None
    introDelayEnabled: bool = True
    introDelaySeconds: float | None = None
    introSoundEnabled: bool = True
    introRiserVolume: float = 100.0
    introHitVolume: float = 100.0
    showSubtitles: bool = True
    subtitleOffsetSeconds: float = 0.0
    srtRange: str | None = None
    srtContent: str = ""
    logoAssetId: str | None = None
    logoPath: str | None = None
    logoPos: Literal["top-left", "top-center", "top-right", "bottom-left", "bottom-center"] = "bottom-center"
    logoPositionMode: Literal["preset", "custom"] = "preset"
    logoX: float | None = None
    logoY: float | None = None
    logoWidth: int = 260
    logoOpacity: float = 0.95
    overlays: list[TimedOverlayReq] = []
    bgmAssetId: str | None = None
    bgmPath: str | None = None
    bgmDb: float = -21.0
    youtubeTitle: str = ""
    youtubeDescription: str = ""
    hashtags: list[str] = []
    thumbnailUrl: str | None = None
    thumbnailPath: str | None = None
    thumbnailTimestamp: float | None = None
    thumbnailSource: Literal["start", "custom-timestamp", "upload"] | None = None


# ---------- Endpoints ----------
@app.get("/api/projects")
def list_projects() -> list[dict[str, Any]]:
    projects: list[dict[str, Any]] = []
    for entry in sorted(PROJECTS_ROOT.iterdir()):
        if not entry.is_dir() or entry.name.startswith("_") or entry.name.startswith("."):
            continue
        projects.append(build_project_summary(entry))
    return projects


@app.post("/api/projects")
def create_project(req: CreateProjectRequest) -> dict[str, Any]:
    slug = slugify(req.slug or req.title)
    pdir = ensure_project(slug)
    meta = read_meta(pdir)
    meta["id"] = slug
    meta["slug"] = slug
    meta["title"] = req.title
    meta["youtubeUrl"] = req.youtubeUrl
    meta.setdefault("transcript", "")
    meta.setdefault("analyzedClips", [])
    meta.setdefault("captionsByClip", {})
    write_meta(pdir, meta)
    return build_project_data(pdir)


@app.get("/api/projects/{project_id}")
def get_project(project_id: str) -> dict[str, Any]:
    pdir = resolve_project_dir(project_id)
    return build_project_data(pdir)


@app.delete("/api/projects/{project_id}")
def delete_project(project_id: str) -> dict[str, str]:
    pdir = resolve_project_dir(project_id)
    shutil.rmtree(pdir)
    return {"deleted": pdir.name}


@app.post("/api/projects/{project_id}/download/preview")
def preview_download(project_id: str, req: DownloadRequest) -> dict[str, Any]:
    clean_url = req.url.strip()
    if not clean_url.lower().startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="Only valid http:// and https:// video URLs are supported.")

    import importlib.util

    script_path = SCRIPTS_DIR / "download_video.py"
    spec = importlib.util.spec_from_file_location("vss_download_video", script_path)
    if spec is None or spec.loader is None:
        raise HTTPException(status_code=500, detail="Could not load download_video.py.")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    log_event(f"Inspecting download preview for project '{project_id}' ({req.quality}): {clean_url}")
    try:
        info = mod.probe_download_info(
            url=clean_url,
            quality=req.quality,
            output=req.output,
            section_range=req.range,
            cookies_browser=req.cookiesBrowser or None,
        )
        return info
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        log_event(f"Preview failed for project '{project_id}': {exc}", error=True)
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/projects/{project_id}/download")
def download_video(project_id: str, req: DownloadRequest) -> dict[str, Any]:
    clean_url = req.url.strip()
    if not clean_url.lower().startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="Only valid http:// and https:// video URLs are supported.")

    pdir = ensure_project(project_id)
    cmd = [
        "python3",
        str(SCRIPTS_DIR / "download_video.py"),
        clean_url,
        "--project",
        project_id,
        "--quality",
        req.quality,
    ]
    if req.range:
        cmd.extend(["--range", req.range])
    if req.output:
        cmd.extend(["--output", req.output])
    if req.cookiesBrowser:
        cmd.extend(["--cookies", req.cookiesBrowser])

    cookie_note = f", cookies={req.cookiesBrowser}" if req.cookiesBrowser else ""
    log_event(f"Starting download for project '{project_id}' ({req.quality}{cookie_note}): {clean_url}")
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        detail = (res.stderr or res.stdout or "download_video.py failed").strip()
        log_event(f"Download failed for project '{project_id}': {detail}", error=True)
        raise HTTPException(status_code=500, detail=detail)
    log_event(f"Download finished for project '{project_id}'")

    meta = read_meta(pdir)
    meta["youtubeUrl"] = clean_url
    write_meta(pdir, meta)

    sources, dirty = build_sources_list(pdir, meta)
    if dirty:
        write_meta(pdir, meta)
    if not sources:
        raise HTTPException(status_code=500, detail="Download completed but no video file was found in source/.")

    target_name = (meta.get("source") or {}).get("filename")
    for src in sources:
        if target_name and src["filename"] == target_name:
            return src
    return sources[-1]


@app.post("/api/projects/{project_id}/source/upload")
async def upload_source_video(
    project_id: str,
    file: UploadFile = File(...),
    localDiskPath: str = Form(""),
) -> dict[str, Any]:
    pdir = ensure_project(project_id)
    source_dir = pdir / "source"
    source_dir.mkdir(parents=True, exist_ok=True)

    safe_name = Path(file.filename or "source.mp4").name
    dest = source_dir / safe_name
    with dest.open("wb") as out:
        shutil.copyfileobj(file.file, out)

    thumb = source_dir / f"{dest.stem}_thumb.jpg"
    create_video_thumb(dest, thumb)
    info = probe_media(dest)
    w = info.get("width") or 1920
    h = info.get("height") or 1080
    dur = float(info.get("duration") or 0.0)

    meta = read_meta(pdir)
    resolved_disk_path = localDiskPath.strip() or str(dest.resolve())
    meta["source"] = {
        "filename": safe_name,
        "path": str(dest),
        "is_trimmed": False,
        "section_range": None,
        "width": w,
        "height": h,
        "duration": dur,
    }
    meta.setdefault("sourceMeta", {})[safe_name] = {
        "origin": "local",
        "localDiskPath": resolved_disk_path,
    }
    write_meta(pdir, meta)

    return {
        "id": safe_name,
        "filename": safe_name,
        "relativePath": f"source/{safe_name}",
        "resolution": f"{w}x{h}",
        "quality": quality_from_height(h),
        "durationSeconds": round(dur, 2),
        "durationFormatted": format_duration(dur),
        "sizeMb": round(dest.stat().st_size / (1024 * 1024), 2),
        "thumbnailUrl": f"/files/{pdir.name}/source/{thumb.name}" if thumb.is_file() else "",
        "youtubeUrl": meta.get("youtubeUrl") or meta.get("url") or "",
        "origin": "local",
        "localDiskPath": resolved_disk_path,
        "downloadedAt": now_iso(),
    }


@app.post("/api/projects/{project_id}/source/link")
def link_local_source_video(project_id: str, req: LinkLocalSourceRequest) -> dict[str, Any]:
    pdir = ensure_project(project_id)
    source_dir = pdir / "source"
    source_dir.mkdir(parents=True, exist_ok=True)

    real_path = resolve_allowed_media_path(req.diskPath)
    safe_name = Path(req.filename or real_path.name).name
    if Path(safe_name).suffix.lower() not in ALLOWED_MEDIA_EXTENSIONS:
        safe_name = real_path.name

    dest = source_dir / safe_name
    if dest.exists() or dest.is_symlink():
        if dest.resolve() != real_path:
            dest = source_dir / f"{dest.stem}_{uuid.uuid4().hex[:6]}{dest.suffix}"

    if not dest.exists() and not dest.is_symlink():
        if req.copyToProject:
            shutil.copy2(real_path, dest)
        else:
            try:
                dest.symlink_to(real_path)
            except OSError:
                shutil.copy2(real_path, dest)

    thumb = source_dir / f"{dest.stem}_thumb.jpg"
    create_video_thumb(real_path, thumb)
    info = probe_media(real_path)
    w = info.get("width") or 1920
    h = info.get("height") or 1080
    dur = float(info.get("duration") or 0.0)

    meta = read_meta(pdir)
    meta["source"] = {
        "filename": dest.name,
        "path": str(dest),
        "is_trimmed": False,
        "section_range": None,
        "width": w,
        "height": h,
        "duration": dur,
    }
    meta.setdefault("sourceMeta", {})[dest.name] = {
        "origin": "local",
        "localDiskPath": str(real_path),
    }
    write_meta(pdir, meta)

    return {
        "id": dest.name,
        "filename": dest.name,
        "relativePath": f"source/{dest.name}",
        "resolution": f"{w}x{h}",
        "quality": quality_from_height(h),
        "durationSeconds": round(dur, 2),
        "durationFormatted": format_duration(dur),
        "sizeMb": round(real_path.stat().st_size / (1024 * 1024), 2),
        "thumbnailUrl": f"/files/{pdir.name}/source/{thumb.name}" if thumb.is_file() else "",
        "youtubeUrl": meta.get("youtubeUrl") or meta.get("url") or "",
        "origin": "local",
        "localDiskPath": str(real_path),
        "downloadedAt": now_iso(),
    }


@app.patch("/api/projects/{project_id}/sources/{source_id}")
def update_source_disk_path(
    project_id: str,
    source_id: str,
    req: UpdateSourceDiskPathRequest,
) -> dict[str, Any]:
    pdir = resolve_project_dir(project_id)
    meta = read_meta(pdir)
    safe_name = Path(source_id).name
    entry = meta.setdefault("sourceMeta", {}).setdefault(safe_name, {})
    entry["origin"] = "local"
    entry["localDiskPath"] = req.localDiskPath.strip()
    write_meta(pdir, meta)
    return {"id": safe_name, "localDiskPath": entry["localDiskPath"]}


def _resolve_clip_tagline(clip: dict[str, Any]) -> str:
    dedicated = str(clip.get("tagline") or "").strip()
    if dedicated:
        return dedicated
    hook = str(clip.get("hookCaption") or "").strip()
    if hook:
        return hook
    return str(clip.get("title") or "").strip()


def format_viral_moments_markdown(
    project_title: str,
    clips: list[dict[str, Any]],
    generated_at: str,
) -> str:
    ordered = sorted(clips, key=lambda c: int(c.get("rank") or 0))
    lines = [
        f"# Viral Moments — {project_title or 'Untitled Project'}",
        "",
        f"- **Generated:** {generated_at}",
        f"- **Total moments:** {len(ordered)}",
        "",
    ]
    if not ordered:
        lines.extend(["_No viral moments analyzed yet._", ""])
        return "\n".join(lines)

    for idx, clip in enumerate(ordered):
        rank = int(clip.get("rank") or idx + 1)
        title = str(clip.get("title") or f"Moment {rank}")
        clip_range = str(clip.get("range") or "")
        duration = int(clip.get("duration") or 0)
        score = int(clip.get("viralScore") or 0)
        tagline = _resolve_clip_tagline(clip)
        hook_caption = str(clip.get("hookCaption") or "")
        hook_mechanism = str(clip.get("hookMechanism") or "")
        excerpt = str(clip.get("transcriptExcerpt") or "").strip()
        lines.extend(
            [
                f"## #{rank} — {title}",
                "",
                f"- **Timestamp range:** `{clip_range}` ({duration}s)",
                f"- **Viral score:** {score}/100",
                f"- **Tagline:** {tagline}",
                f'- **3.0s still intro hook:** "{hook_caption}"',
                f"- **Why it works:** {hook_mechanism}",
            ]
        )
        if excerpt:
            lines.append(f"- **Excerpt:** {excerpt}")
        lines.append("")
    return "\n".join(lines)


def write_transcript_file(pdir: Path, transcript: str) -> str:
    captions_dir = pdir / "captions"
    captions_dir.mkdir(parents=True, exist_ok=True)
    dest = captions_dir / "transcript.txt"
    dest.write_text(transcript.rstrip() + "\n" if transcript.strip() else "", encoding="utf-8")
    return "captions/transcript.txt"


def write_viral_moments_files(
    pdir: Path,
    project_title: str,
    clips: list[dict[str, Any]],
) -> tuple[str, str]:
    captions_dir = pdir / "captions"
    captions_dir.mkdir(parents=True, exist_ok=True)
    generated_at = now_iso()
    ordered = sorted(clips, key=lambda c: int(c.get("rank") or 0))
    normalized_moments = [
        {
            "id": str(clip.get("id") or f"clip-{idx + 1}"),
            "rank": int(clip.get("rank") or idx + 1),
            "title": str(clip.get("title") or ""),
            "tagline": _resolve_clip_tagline(clip),
            "hookCaption": str(clip.get("hookCaption") or ""),
            "range": str(clip.get("range") or ""),
            "duration": int(clip.get("duration") or 0),
            "viralScore": int(clip.get("viralScore") or 0),
            "hookMechanism": str(clip.get("hookMechanism") or ""),
            "transcriptExcerpt": str(clip.get("transcriptExcerpt") or ""),
            **(
                {"thumbnailPath": str(clip.get("thumbnailPath"))}
                if clip.get("thumbnailPath")
                else {}
            ),
            **(
                {"thumbnailTimestamp": float(clip["thumbnailTimestamp"])}
                if isinstance(clip.get("thumbnailTimestamp"), (int, float))
                else {}
            ),
        }
        for idx, clip in enumerate(ordered)
    ]
    payload = {
        "projectTitle": project_title or pdir.name,
        "generatedAt": generated_at,
        "totalMoments": len(normalized_moments),
        "moments": normalized_moments,
    }
    json_dest = captions_dir / "viral_moments.json"
    md_dest = captions_dir / "viral_moments.md"
    json_dest.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    md_dest.write_text(
        format_viral_moments_markdown(project_title or pdir.name, normalized_moments, generated_at),
        encoding="utf-8",
    )
    return "captions/viral_moments.json", "captions/viral_moments.md"


@app.post("/api/projects/{project_id}/transcript")
def save_project_transcript(project_id: str, req: SaveTranscriptRequest) -> dict[str, Any]:
    pdir = ensure_project(project_id)
    meta = read_meta(pdir)
    transcript_path = write_transcript_file(pdir, req.transcript)
    meta["transcript"] = req.transcript
    meta["transcriptPath"] = transcript_path
    write_meta(pdir, meta)
    log_event(f"Saved transcript for project '{project_id}' -> {transcript_path}")
    return {"ok": True, "transcriptPath": transcript_path}


@app.post("/api/projects/{project_id}/analysis")
def save_project_analysis(project_id: str, req: SaveAnalysisRequest) -> dict[str, Any]:
    pdir = ensure_project(project_id)
    meta = read_meta(pdir)
    meta["transcript"] = req.transcript
    meta["analyzedClips"] = req.analyzedClips

    transcript_path = meta.get("transcriptPath") or ""
    if req.transcript.strip():
        transcript_path = write_transcript_file(pdir, req.transcript)
        meta["transcriptPath"] = transcript_path

    project_title = str(meta.get("title") or pdir.name.replace("-", " ").title())
    json_path, md_path = write_viral_moments_files(pdir, project_title, req.analyzedClips)
    meta["viralMomentsJsonPath"] = json_path
    meta["viralMomentsMdPath"] = md_path
    write_meta(pdir, meta)
    log_event(
        f"Saved analysis for project '{project_id}' ({len(req.analyzedClips)} moments) -> {json_path}, {md_path}"
    )
    return {
        "ok": True,
        "clipCount": len(req.analyzedClips),
        "transcriptPath": transcript_path or None,
        "viralMomentsJsonPath": json_path,
        "viralMomentsMdPath": md_path,
    }


def sanitize_clip_id(raw: str) -> str:
    cleaned = re.sub(r"[^0-9A-Za-z_-]+", "_", (raw or "").strip()).strip("_")
    return cleaned[:80] or "clip"


def compute_clip_thumbnail_timestamp(range_str: str) -> float:
    parts = [p.strip() for p in (range_str or "").split("-", 1)]
    if len(parts) != 2 or not parts[0] or not parts[1]:
        return 0.0
    try:
        start = parse_to_seconds(parts[0])
    except ValueError:
        return 0.0
    return round(max(0.0, start), 2)


def adjust_timestamp_for_section(
    target_seconds: float,
    section_range: str | None,
    is_trimmed: bool,
) -> float:
    if is_trimmed and section_range and "-" in section_range:
        try:
            sec_start = parse_to_seconds(section_range.split("-", 1)[0])
            if target_seconds >= sec_start:
                return round(max(0.0, target_seconds - sec_start), 2)
        except ValueError:
            pass
    return round(max(0.0, target_seconds), 2)


def resolve_project_source_video(
    pdir: Path,
    meta: dict[str, Any],
    source_video_id: str | None = None,
    disk_path: str | None = None,
) -> Path | None:
    if disk_path and disk_path.strip():
        return resolve_allowed_media_path(disk_path)
    source_root = (pdir / "source").resolve()
    if source_video_id and source_video_id.strip():
        safe_name = Path(source_video_id).name
        candidate = (source_root / safe_name).resolve()
        if candidate.is_relative_to(source_root) and candidate.is_file():
            return candidate
        saved_disk = ((meta.get("sourceMeta") or {}).get(safe_name) or {}).get("localDiskPath")
        if saved_disk:
            return resolve_allowed_media_path(saved_disk)
    if source_root.is_dir():
        for entry in sorted(source_root.iterdir()):
            if entry.is_file() and entry.suffix.lower() in {".mp4", ".mov", ".mkv", ".webm", ".m4v"}:
                return entry
    return None


@app.post("/api/projects/{project_id}/analysis/thumbnail")
def generate_clip_thumbnail(
    project_id: str,
    req: GenerateClipThumbnailRequest,
) -> dict[str, Any]:
    import base64

    pdir = resolve_project_dir(project_id)
    if not shutil.which("ffmpeg"):
        raise HTTPException(status_code=500, detail="ffmpeg is not installed or not in PATH.")

    target_w, target_h = (1080, 1920) if req.aspect == "9:16" else (1280, 720)
    thumb_vf = (
        f"scale={target_w}:{target_h}:force_original_aspect_ratio=increase:flags=lanczos,"
        f"crop={target_w}:{target_h},setsar=1,format=yuvj420p"
    )

    safe_clip_id = sanitize_clip_id(req.clipId)
    thumb_dir = pdir / "captions" / "thumbnails"
    thumb_dir.mkdir(parents=True, exist_ok=True)
    thumb_path = thumb_dir / f"{safe_clip_id}.jpg"
    rel_path = f"captions/thumbnails/{safe_clip_id}.jpg"

    meta = read_meta(pdir)
    cache_dirty = False
    thumb_source = req.thumbnailSource
    seek_seconds = 0.0

    if req.customImageDataUrl and req.customImageDataUrl.strip():
        thumb_source = "upload"
        raw_data_url = req.customImageDataUrl.strip()
        if "," not in raw_data_url or not raw_data_url.startswith("data:image/"):
            raise HTTPException(status_code=400, detail="Invalid custom image data URL.")
        header, b64_payload = raw_data_url.split(",", 1)
        ext = ".jpg"
        if "image/png" in header:
            ext = ".png"
        elif "image/webp" in header:
            ext = ".webp"
        try:
            img_bytes = base64.b64decode(b64_payload)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid base64 image payload: {exc}")
        with tempfile.TemporaryDirectory(prefix="vss_thumb_up_") as tmp_dir:
            src_img = Path(tmp_dir) / f"upload{ext}"
            src_img.write_bytes(img_bytes)
            res = subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-i",
                    str(src_img),
                    "-frames:v",
                    "1",
                    "-vf",
                    thumb_vf,
                    "-f",
                    "image2",
                    "-q:v",
                    "2",
                    str(thumb_path),
                ],
                capture_output=True,
                text=True,
            )
        if res.returncode != 0 or not thumb_path.is_file():
            stderr = (res.stderr or "").strip()
            raise HTTPException(
                status_code=500,
                detail=f"ffmpeg failed to normalize uploaded thumbnail: {stderr[-240:] or 'unknown error'}",
            )
        seek_seconds = (
            round(max(0.0, float(req.timestampSeconds)), 2)
            if req.timestampSeconds is not None
            else compute_clip_thumbnail_timestamp(req.range)
        )
    else:
        video_path = resolve_project_source_video(
            pdir,
            meta,
            source_video_id=req.sourceVideoId,
            disk_path=req.diskPath,
        )
        if video_path is None or not video_path.is_file():
            raise HTTPException(
                status_code=404,
                detail="Could not locate the source video on disk to extract a thumbnail frame.",
            )

        raw_ts = (
            float(req.timestampSeconds)
            if req.timestampSeconds is not None and req.timestampSeconds >= 0
            else compute_clip_thumbnail_timestamp(req.range)
        )
        source_meta = meta.get("source") or {}
        seek_seconds = adjust_timestamp_for_section(
            raw_ts,
            source_meta.get("section_range"),
            bool(source_meta.get("is_trimmed")),
        )

        info, cache_dirty = probe_media_cached(video_path, meta)
        duration = float(info.get("duration") or 0.0)
        if duration > 0.2:
            seek_seconds = round(min(seek_seconds, max(0.0, duration - 0.1)), 2)

        res = subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-ss",
                f"{seek_seconds:.2f}",
                "-i",
                str(video_path),
                "-frames:v",
                "1",
                "-vf",
                thumb_vf,
                "-f",
                "image2",
                "-q:v",
                "2",
                str(thumb_path),
            ],
            capture_output=True,
            text=True,
        )
        if res.returncode != 0 or not thumb_path.is_file():
            stderr = (res.stderr or "").strip()
            log_event(
                f"Thumbnail extraction failed for '{project_id}' clip '{req.clipId}': {stderr[-240:]}",
                error=True,
            )
            raise HTTPException(
                status_code=500,
                detail=f"ffmpeg failed to extract thumbnail frame: {stderr[-240:] or 'unknown error'}",
            )

    cache_bust = int(time.time() * 1000)
    thumb_url = f"/files/{pdir.name}/{rel_path}?v={cache_bust}"
    dimensions = {"width": target_w, "height": target_h}

    clips = meta.get("analyzedClips") or []
    updated = False
    for clip in clips:
        if str(clip.get("id") or "") == req.clipId:
            clip["thumbnailUrl"] = thumb_url
            clip["thumbnailPath"] = rel_path
            clip["thumbnailTimestamp"] = seek_seconds
            clip["thumbnailSource"] = thumb_source
            clip["thumbnailDimensions"] = dimensions
            updated = True
            break
    if updated:
        meta["analyzedClips"] = clips

    if updated and (
        (pdir / "captions" / "viral_moments.json").is_file()
        or (pdir / "captions" / "viral_moments.md").is_file()
    ):
        project_title = str(meta.get("title") or pdir.name.replace("-", " ").title())
        json_path, md_path = write_viral_moments_files(pdir, project_title, clips)
        meta["viralMomentsJsonPath"] = json_path
        meta["viralMomentsMdPath"] = md_path

    if updated or cache_dirty:
        write_meta(pdir, meta)

    log_event(
        f"Saved analysis thumbnail ({target_w}x{target_h} JPEG, source={thumb_source}) for '{project_id}' clip '{req.clipId}' at {seek_seconds:.2f}s -> {rel_path}"
    )
    return {
        "clipId": req.clipId,
        "thumbnailUrl": thumb_url,
        "thumbnailPath": rel_path,
        "thumbnailTimestamp": seek_seconds,
        "thumbnailSource": thumb_source,
        "thumbnailDimensions": dimensions,
    }


@app.post("/api/projects/{project_id}/render-config")
def save_render_config(project_id: str, req: RenderConfigReq) -> dict[str, Any]:
    pdir = resolve_project_dir(project_id)
    meta = read_meta(pdir)
    meta["savedRenderConfig"] = req.model_dump()
    write_meta(pdir, meta)
    return {"ok": True}


@app.post("/api/projects/{project_id}/audio-chunks")
def create_audio_chunks(project_id: str, req: AudioChunksRequest) -> dict[str, Any]:
    pdir = resolve_project_dir(project_id)
    if not shutil.which("ffmpeg"):
        raise HTTPException(status_code=500, detail="ffmpeg is not installed or not in PATH.")

    target_path: Path | None = None
    if req.diskPath and req.diskPath.strip():
        target_path = resolve_allowed_media_path(req.diskPath)
    elif req.sourceVideoId and req.sourceVideoId.strip():
        safe_name = Path(req.sourceVideoId).name
        candidate = (pdir / "source" / safe_name).resolve()
        source_root = (pdir / "source").resolve()
        if candidate.is_relative_to(source_root) and candidate.is_file():
            target_path = candidate
        else:
            meta = read_meta(pdir)
            saved_disk = ((meta.get("sourceMeta") or {}).get(safe_name) or {}).get("localDiskPath")
            if saved_disk:
                target_path = resolve_allowed_media_path(saved_disk)

    if target_path is None or not target_path.is_file():
        raise HTTPException(
            status_code=404,
            detail="Could not locate the source video on disk to extract audio chunks.",
        )

    session_id = uuid.uuid4().hex
    tmp_dir = Path(tempfile.mkdtemp(prefix=f"vss_chunks_{session_id[:8]}_"))
    chunk_mime = "audio/mp3"
    mp3_pattern = str(tmp_dir / "chunk_%04d.mp3")
    wav_pattern = str(tmp_dir / "chunk_%04d.wav")

    res = subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(target_path),
            "-vn",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-f",
            "segment",
            "-segment_time",
            str(CHUNK_SECONDS),
            "-reset_timestamps",
            "1",
            "-c:a",
            "libmp3lame",
            "-b:a",
            "24k",
            mp3_pattern,
        ],
        capture_output=True,
        text=True,
    )

    if res.returncode != 0 and "does not contain any stream" not in (res.stderr or ""):
        for stale in tmp_dir.iterdir():
            stale.unlink(missing_ok=True)
        chunk_mime = "audio/wav"
        res = subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(target_path),
                "-vn",
                "-ac",
                "1",
                "-ar",
                "16000",
                "-f",
                "segment",
                "-segment_time",
                str(CHUNK_SECONDS),
                "-reset_timestamps",
                "1",
                "-c:a",
                "pcm_s16le",
                wav_pattern,
            ],
            capture_output=True,
            text=True,
        )

    if res.returncode != 0:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        stderr = (res.stderr or "").strip()
        if "does not contain any stream" in stderr:
            raise HTTPException(status_code=400, detail=f"No audio track found in {target_path.name}.")
        raise HTTPException(status_code=500, detail=f"ffmpeg failed to extract audio: {stderr[-300:]}")

    ext = ".mp3" if chunk_mime == "audio/mp3" else ".wav"
    chunk_files = sorted(f for f in tmp_dir.iterdir() if f.name.startswith("chunk_") and f.suffix == ext)
    if not chunk_files:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail="ffmpeg produced zero audio chunks.")

    chunks_meta: list[dict[str, Any]] = []
    running_start = 0.0
    for idx, cf in enumerate(chunk_files):
        info = probe_media(cf)
        probed_dur = float(info.get("duration") or 0.0)
        actual_dur = round(probed_dur if probed_dur > 0.05 else float(CHUNK_SECONDS), 2)
        chunk_start = round(running_start, 2)
        chunks_meta.append(
            {
                "index": idx,
                "startSeconds": chunk_start,
                "durationSeconds": actual_dur,
                "sizeBytes": cf.stat().st_size,
            }
        )
        running_start += actual_dur

    with AUDIO_SESSIONS_LOCK:
        AUDIO_SESSIONS[session_id] = {
            "dir": tmp_dir,
            "files": chunk_files,
            "chunksMeta": chunks_meta,
            "mimeType": chunk_mime,
            "filename": target_path.name,
            "createdAt": now_iso(),
        }

    return {
        "sessionId": session_id,
        "filename": target_path.name,
        "totalChunks": len(chunk_files),
        "chunkDurationSeconds": CHUNK_SECONDS,
        "chunks": chunks_meta,
    }


@app.get("/api/audio-chunks/{session_id}/{chunk_index}")
def get_audio_chunk(session_id: str, chunk_index: int) -> dict[str, Any]:
    with AUDIO_SESSIONS_LOCK:
        session = AUDIO_SESSIONS.get(session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Audio chunk session not found or expired.")
    files: list[Path] = session["files"]
    if chunk_index < 0 or chunk_index >= len(files):
        raise HTTPException(status_code=404, detail="Audio chunk index out of range.")

    chunk_path = files[chunk_index]
    if not chunk_path.is_file():
        raise HTTPException(status_code=404, detail="Audio chunk file missing.")

    chunks_meta: list[dict[str, Any]] = session.get("chunksMeta") or []
    entry = chunks_meta[chunk_index] if chunk_index < len(chunks_meta) else {}
    start_sec = float(entry.get("startSeconds", chunk_index * CHUNK_SECONDS))
    dur_sec = float(entry.get("durationSeconds", CHUNK_SECONDS))

    chunk_b64 = base64.b64encode(chunk_path.read_bytes()).decode("ascii")
    return {
        "index": chunk_index,
        "startSeconds": start_sec,
        "durationSeconds": dur_sec,
        "mimeType": session.get("mimeType", "audio/wav"),
        "filename": session["filename"],
        "base64": chunk_b64,
    }


@app.delete("/api/audio-chunks/{session_id}")
def delete_audio_chunks(session_id: str) -> dict[str, str]:
    with AUDIO_SESSIONS_LOCK:
        session = AUDIO_SESSIONS.pop(session_id, None)
    if session:
        shutil.rmtree(session["dir"], ignore_errors=True)
    return {"deleted": session_id}


@app.get("/api/projects/{project_id}/assets")
def list_assets(project_id: str) -> dict[str, list[dict[str, Any]]]:
    pdir = resolve_project_dir(project_id)
    meta = read_meta(pdir)
    return {
        "projectAssets": build_assets_list(pdir / "assets", "project", project_id, meta.get("assetMeta") or {}),
        "sharedAssets": build_assets_list(SHARED_ASSETS_DIR, "shared", "_shared_assets", {}),
    }


@app.post("/api/projects/{project_id}/assets")
async def upload_asset(
    project_id: str,
    file: UploadFile = File(...),
    name: str = Form(""),
    category: str = Form("logo"),
    scope: str = Form("project"),
) -> dict[str, Any]:
    asset_scope: Literal["project", "shared"] = "shared" if scope == "shared" else "project"
    pdir = ensure_project(project_id)
    dest_dir = SHARED_ASSETS_DIR if asset_scope == "shared" else (pdir / "assets")
    dest_dir.mkdir(parents=True, exist_ok=True)

    safe_name = Path(file.filename or "asset").name
    dest = dest_dir / safe_name
    with dest.open("wb") as out:
        shutil.copyfileobj(file.file, out)

    thumb = create_image_thumb(dest)
    mime = mimetypes.guess_type(safe_name)[0] or "application/octet-stream"
    created = now_iso()

    if asset_scope == "project":
        meta = read_meta(pdir)
        asset_meta = meta.setdefault("assetMeta", {})
        asset_meta[safe_name] = {
            "name": name or dest.stem,
            "category": category,
            "createdAt": created,
        }
        write_meta(pdir, meta)

    rel_path = f"_shared_assets/{safe_name}" if asset_scope == "shared" else f"assets/{safe_name}"
    file_url = f"/files/_shared_assets/{safe_name}" if asset_scope == "shared" else f"/files/{project_id}/assets/{safe_name}"
    preview_url = (
        f"/files/_shared_assets/{thumb.name}"
        if (asset_scope == "shared" and thumb)
        else (f"/files/{project_id}/assets/{thumb.name}" if thumb else file_url)
    )

    return {
        "id": safe_name,
        "name": name or dest.stem,
        "originalFilename": safe_name,
        "category": category,
        "scope": asset_scope,
        "relativePath": rel_path,
        "previewUrl": preview_url,
        "mimeType": mime,
        "sizeBytes": dest.stat().st_size,
        "createdAt": created,
    }


@app.delete("/api/projects/{project_id}/assets/{asset_id}")
def delete_asset(project_id: str, asset_id: str) -> dict[str, str]:
    safe_name = Path(asset_id).name
    pdir = resolve_project_dir(project_id)
    target = pdir / "assets" / safe_name
    if not target.is_file():
        target = SHARED_ASSETS_DIR / safe_name
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Asset not found")
    thumb = target.with_name(f"{target.stem}_thumb.jpg")
    target.unlink()
    if thumb.is_file():
        thumb.unlink()
    meta = read_meta(pdir)
    if safe_name in (meta.get("assetMeta") or {}):
        del meta["assetMeta"][safe_name]
        write_meta(pdir, meta)
    return {"deleted": safe_name}


@app.post("/api/projects/{project_id}/captions")
def save_captions(project_id: str, req: ClipCaptionBundleReq) -> dict[str, Any]:
    pdir = ensure_project(project_id)
    safe_clip = re.sub(r"[^0-9A-Za-z_-]+", "_", req.clipId).strip("_") or "clip"
    fname = f"{safe_clip}.srt"
    dest = pdir / "captions" / fname
    dest.write_text(req.srtContent, encoding="utf-8")

    bundle = {
        "clipId": req.clipId,
        "range": req.range,
        "srtContent": req.srtContent,
        "title": req.title,
        "description": req.description,
        "hashtags": req.hashtags,
        "updatedAt": now_iso(),
        "savedPath": f"captions/{fname}",
    }
    meta = read_meta(pdir)
    meta.setdefault("captionsByClip", {})[req.clipId] = bundle
    write_meta(pdir, meta)
    return bundle


@app.post("/api/projects/{project_id}/render")
def start_render(project_id: str, req: RenderConfigReq) -> dict[str, Any]:
    pdir = ensure_project(project_id)
    video_name = Path(req.sourceVideoId or req.sourcePath).name
    video_path = pdir / "source" / video_name
    if not video_path.is_file():
        raise HTTPException(status_code=404, detail=f"Source video not found: {video_name}")

    out_dir = pdir / "output"
    out_dir.mkdir(parents=True, exist_ok=True)
    base_stem = slugify(req.youtubeTitle or video_path.stem)
    base_out_name = f"{base_stem}_{req.quality}.mp4"
    with JOBS_LOCK:
        reserved_names = {f.name for f in out_dir.iterdir() if f.is_file()}
        for existing_job in JOBS.values():
            if (
                existing_job.get("projectId") == project_id
                and existing_job.get("status") in {"queued", "running"}
                and existing_job.get("outputClipId")
            ):
                reserved_names.add(str(existing_job["outputClipId"]))
        out_name = next_versioned_filename(base_out_name, reserved_names)

    safe_tag = re.sub(r"[^0-9A-Za-z_-]+", "_", req.range.strip()).strip("_") or "clip"
    srt_stem = re.sub(r"[^0-9A-Za-z_()-]+", "_", Path(out_name).stem).strip("_") or f"render_{safe_tag}"
    srt_path = pdir / "captions" / f"{srt_stem}.srt"
    srt_text = req.srtContent.strip() if req.showSubtitles else ""
    srt_path.write_text((srt_text + "\n") if srt_text else "", encoding="utf-8")

    meta = read_meta(pdir)
    source_meta = meta.get("source") or {}
    render_range = req.range
    hook_at = req.hookAt
    source_dur = float(source_meta.get("duration") or 0.0)
    if source_meta.get("is_trimmed") and source_meta.get("section_range"):
        sec_range = source_meta["section_range"]
        sec_start, sec_end = [parse_to_seconds(x) for x in sec_range.split("-", 1)]
        req_start, req_end = [parse_to_seconds(x) for x in req.range.split("-", 1)]
        # Only convert when the requested timestamps lie in the original full-video
        # coordinate space (beyond the trimmed clip length or explicitly absolute).
        req_is_absolute = (
            source_dur <= 0.0
            or req_end > source_dur + 1.0
        ) and req_start >= sec_start - 0.5 and req_end <= sec_end + 1.0
        if req_is_absolute:
            render_range = to_relative_range(req.range, sec_range)
            if hook_at and parse_to_seconds(hook_at) >= sec_start:
                hook_at = f"{max(0.0, parse_to_seconds(hook_at) - sec_start):.2f}"

    cmd = [
        "python3",
        str(SCRIPTS_DIR / "build_short.py"),
        str(video_path),
        str(srt_path),
        render_range,
        "--project",
        project_id,
        "-o",
        out_name,
        "--quality",
        req.quality,
        "--bg-mode",
        req.bgMode,
        "--bg-color",
        req.bgColor,
        "--video-scale",
        str(req.videoScale),
        "--video-offset-x",
        str(req.videoOffsetX),
        "--video-offset-y",
        str(req.videoOffsetY),
        "--bg-blur",
        str(req.bgBlurStrength),
        "--font",
        req.font,
        "--font-size",
        str(req.fontSize),
        "--caption-margin-top",
        str(req.captionMarginTop),
        "--font-weight",
        req.fontWeight,
        "--text-case",
        req.textCase,
        "--text-color",
        req.textColor,
        "--outline-color",
        req.outlineColor,
        "--outline-width",
        str(req.outlineWidth),
        "--caption-bg-style",
        req.captionBgStyle,
        "--caption-bg-color",
        req.captionBgColor,
        "--caption-bg-opacity",
        str(req.captionBgOpacity),
        "--letter-spacing",
        str(req.letterSpacing),
        "--caption-align",
        str(req.captionAlignment),
        "--caption-margin-x",
        str(req.captionMarginX),
        "--hook-pos",
        req.hookPosition,
        "--logo-pos",
        req.logoPos,
        "--logo-width",
        str(req.logoWidth),
        "--logo-opacity",
        str(req.logoOpacity),
        "--bgm-db",
        str(req.bgmDb),
    ]

    if req.bgBrightness is not None:
        cmd.extend(["--bg-brightness", str(req.bgBrightness)])
    if req.bgSaturation is not None:
        cmd.extend(["--bg-saturation", str(req.bgSaturation)])
    if req.logoPositionMode == "custom" and req.logoX is not None and req.logoY is not None:
        cmd.extend(["--logo-x", str(req.logoX), "--logo-y", str(req.logoY)])
    if req.fontItalic:
        cmd.append("--italic")

    eff_intro_duration = (
        max(0.0, min(10.0, float(req.introDelaySeconds)))
        if req.introDelaySeconds is not None
        else (3.0 if req.introDelayEnabled else 0.0)
    )
    eff_intro_enabled = eff_intro_duration > 0.0
    eff_cap_intro = (
        req.showCaptionOnIntro
        if req.showCaptionOnIntro is not None
        else req.showHookCaption
    )
    eff_cap_clip = (
        req.showCaptionOnClip
        if req.showCaptionOnClip is not None
        else bool(req.showHookCaption and req.permanentHookCaption)
    )
    has_custom_window = req.captionStartSeconds is not None or req.captionEndSeconds is not None
    has_any_cap = (
        (
            req.showHookCaption
            and (
                req.captionEndSeconds is None
                or req.captionEndSeconds > (req.captionStartSeconds or 0.0)
            )
        )
        if has_custom_window
        else ((eff_intro_enabled and eff_cap_intro) or eff_cap_clip)
    )

    if not eff_intro_enabled:
        cmd.append("--no-intro-delay")
    else:
        cmd.extend(["--intro-duration", str(eff_intro_duration)])
        if not req.introSoundEnabled:
            cmd.append("--no-intro-sound")
        else:
            cmd.extend([
                "--intro-riser-vol", str(req.introRiserVolume),
                "--intro-hit-vol", str(req.introHitVolume),
            ])
    if not has_any_cap:
        cmd.append("--no-hook-caption")
    else:
        if req.hookText:
            cmd.extend(["--hook-text", req.hookText])
        if has_custom_window:
            cmd.extend(["--caption-start", str(req.captionStartSeconds or 0.0)])
            if req.captionEndSeconds is not None:
                cmd.extend(["--caption-end", str(req.captionEndSeconds)])
            else:
                cmd.append("--caption-on-clip")
        else:
            if eff_intro_enabled and not eff_cap_intro:
                cmd.append("--no-caption-on-intro")
            if eff_cap_clip:
                cmd.append("--caption-on-clip")
            if eff_intro_enabled and eff_cap_intro and eff_cap_clip:
                cmd.append("--permanent-hook-caption")
    if not req.showSubtitles:
        cmd.append("--no-subtitles")
    elif req.subtitleOffsetSeconds != 0:
        cmd.extend(["--subtitle-offset", str(req.subtitleOffsetSeconds)])
    if req.hookStyle:
        cmd.extend(["--hook-style-json", json.dumps(req.hookStyle)])
    if eff_intro_enabled:
        if req.introMode == "image":
            hook_img = resolve_asset_file(pdir, req.hookImagePath or req.hookImageAssetId)
            if hook_img:
                cmd.extend(["--hook-image", str(hook_img)])
        elif hook_at:
            cmd.extend(["--hook-at", hook_at])

    if req.thumbnailPath:
        candidate_thumb = (pdir / req.thumbnailPath).resolve()
        if candidate_thumb.is_relative_to(pdir.resolve()) and candidate_thumb.is_file():
            cmd.extend(["--thumbnail-image", str(candidate_thumb)])
    elif req.thumbnailTimestamp is not None and req.thumbnailTimestamp >= 0:
        thumb_at = adjust_timestamp_for_section(
            float(req.thumbnailTimestamp),
            source_meta.get("section_range"),
            bool(source_meta.get("is_trimmed")),
        )
        cmd.extend(["--thumbnail-at", f"{thumb_at:.2f}"])

    if req.bgMode == "image":
        bg_img = resolve_asset_file(pdir, req.bgImagePath or req.bgImageAssetId)
        if bg_img:
            cmd.extend(["--bg-image", str(bg_img)])

    logo_file = resolve_asset_file(pdir, req.logoPath or req.logoAssetId)
    if logo_file:
        cmd.extend(["--logo", str(logo_file)])

    bgm_file = resolve_asset_file(pdir, req.bgmPath or req.bgmAssetId)
    if bgm_file:
        cmd.extend(["--bgm", str(bgm_file)])

    for ov in req.overlays:
        ov_file = resolve_asset_file(pdir, ov.path or ov.assetId)
        if ov_file:
            cmd.extend(["--overlay", f"{ov_file}@{ov.start}-{ov.end}"])

    meta["savedRenderConfig"] = req.model_dump()
    write_meta(pdir, meta)

    job_id = str(uuid.uuid4())
    created = now_iso()
    job = {
        "id": job_id,
        "projectId": project_id,
        "status": "queued",
        "progress": 5,
        "stage": f"Queued {out_name}...",
        "outputClipId": out_name,
        "logs": [stamp_log(f"Queued render job {job_id} -> {out_name}")],
        "createdAt": created,
        "updatedAt": created,
    }
    log_event(f"Queued render job {job_id} for project '{project_id}' -> {out_name}")
    with JOBS_LOCK:
        JOBS[job_id] = job

    output_meta = {
        "range": req.range,
        "hookText": req.hookText,
        "youtubeTitle": req.youtubeTitle or out_name,
        "youtubeDescription": req.youtubeDescription,
        "hashtags": req.hashtags or ["#Shorts"],
        "createdAt": created,
    }
    threading.Thread(
        target=run_render_job,
        args=(job_id, pdir, cmd, out_name, output_meta),
        daemon=True,
    ).start()
    return job


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str) -> dict[str, Any]:
    with JOBS_LOCK:
        job = JOBS.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail=f'Render job "{job_id}" not found.')
    return job
