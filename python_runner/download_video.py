#!/usr/bin/env python3
import argparse
import json
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

PROJECTS_ROOT = Path.home() / "Desktop" / "shorts_projects"


def log_line(message: str, error: bool = False) -> None:
    ts = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    stream = sys.stderr if error else sys.stdout
    for line in str(message).splitlines():
        print(f"[{ts}] {line}", file=stream, flush=True)

QUALITY_HEIGHTS = {
    "720p": 720,
    "1080p": 1080,
    "2k": 1440,
    "4k": 2160,
}


def slugify(text: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", text.strip().lower()).strip("-")
    return slug[:60] or "video-project"


def find_yt_dlp() -> str:
    for candidate in ("/usr/local/bin/yt-dlp", shutil.which("yt-dlp")):
        if candidate and Path(candidate).is_file():
            return str(candidate)
    raise RuntimeError(
        "yt-dlp not found. Install it with:\n"
        "  sudo curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos "
        "-o /usr/local/bin/yt-dlp && sudo chmod a+rx /usr/local/bin/yt-dlp"
    )


def ensure_project_dirs(project_slug: str) -> Path:
    PROJECTS_ROOT.mkdir(parents=True, exist_ok=True)
    (PROJECTS_ROOT / "_shared_assets").mkdir(exist_ok=True)
    project_dir = PROJECTS_ROOT / project_slug
    for sub in ("source", "assets", "captions", "output"):
        (project_dir / sub).mkdir(parents=True, exist_ok=True)
    return project_dir


def probe_video_json(file_path: Path) -> dict:
    if not shutil.which("ffprobe"):
        return {}
    res = subprocess.run(
        [
            "ffprobe", "-v", "error",
            "-select_streams", "v:0",
            "-show_entries", "stream=width,height,r_frame_rate:format=duration",
            "-of", "json",
            str(file_path),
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
            "fps": stream.get("r_frame_rate"),
            "duration": float(fmt["duration"]) if fmt.get("duration") else None,
        }
    except (ValueError, KeyError, IndexError):
        return {}


def update_project_json(
    project_dir: Path,
    url: str,
    quality: str,
    source_file: Path | None,
    section_range: str | None = None,
) -> None:
    meta_path = project_dir / "project.json"
    meta = {}
    if meta_path.is_file():
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            meta = {}

    now = datetime.now(timezone.utc).isoformat()
    meta.setdefault("id", project_dir.name)
    meta.setdefault("title", project_dir.name.replace("-", " ").title())
    meta.setdefault("created_at", now)
    meta["url"] = url
    meta["updated_at"] = now
    meta["quality_requested"] = quality

    if source_file and source_file.is_file():
        info = probe_video_json(source_file)
        meta["source"] = {
            "filename": source_file.name,
            "path": str(source_file),
            "is_trimmed": bool(section_range),
            "section_range": section_range,
            **info,
        }

    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")


def normalize_range(range_str: str) -> str:
    cleaned = re.sub(r"\s+(?:to|–|—)\s+", "-", range_str.strip(), flags=re.IGNORECASE)
    cleaned = cleaned.replace("–", "-").replace("—", "-")
    parts = [p.strip() for p in cleaned.split("-") if p.strip()]
    if len(parts) != 2:
        raise ValueError(f"Invalid range '{range_str}'. Expected format like '23:18-24:12'.")
    return f"*{parts[0]}-{parts[1]}"


def download_video(
    url: str,
    project: str | None = None,
    output: str | None = None,
    quality: str = "2k",
    section_range: str | None = None,
    cookies_browser: str | None = None,
) -> Path:
    yt_dlp = find_yt_dlp()
    if shutil.which("ffmpeg") is None:
        raise RuntimeError("ffmpeg is required to merge video and audio streams (sudo port install ffmpeg).")

    project_slug = slugify(project) if project else slugify(url.split("v=")[-1].split("&")[0].split("/")[-1])
    project_dir = ensure_project_dirs(project_slug)
    source_dir = project_dir / "source"

    max_h = QUALITY_HEIGHTS[quality.lower()]
    format_spec = f"bestvideo[height<={max_h}]+bestaudio/best[height<={max_h}]"

    if output:
        out_name = Path(output).name
        if not out_name.endswith(".mp4"):
            out_name += ".mp4"
        out_template = str(source_dir / out_name)
    else:
        tag = f"_{re.sub(r'[^0-9A-Za-z_-]+', '_', section_range).strip('_')}" if section_range else ""
        out_template = str(source_dir / f"full_video_{quality}{tag}.%(ext)s")

    cmd = [
        yt_dlp,
        "--extractor-args", "youtube:player_client=default,mweb,web_safari",
        "-f", format_spec,
        "--merge-output-format", "mp4",
        "--no-playlist",
        "-o", out_template,
    ]

    if section_range:
        cmd.extend([
            "--download-sections", normalize_range(section_range),
            "--force-keyframes-at-cuts",
        ])

    if cookies_browser:
        cmd.extend(["--cookies-from-browser", cookies_browser])

    cmd.extend(["--print", "after_move:filepath", url])

    log_line(f"Downloading ({quality.upper()} max) into project '{project_slug}' -> {source_dir}")
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.stdout:
        log_line(result.stdout.strip())
    if result.returncode != 0:
        if result.stderr:
            log_line(result.stderr.strip(), error=True)
        raise RuntimeError("yt-dlp failed to download the video.")

    printed_lines = [line.strip() for line in result.stdout.splitlines() if line.strip()]
    downloaded_file: Path | None = None
    for line in reversed(printed_lines):
        candidate = Path(line)
        if candidate.is_file():
            downloaded_file = candidate
            break

    update_project_json(project_dir, url, quality, downloaded_file, section_range=section_range)
    if downloaded_file:
        log_line(f"Saved -> {downloaded_file}")
        return downloaded_file
    return source_dir


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Download YouTube videos into ~/Desktop/shorts_projects/<project>/source/."
    )
    parser.add_argument("url", type=str, help="YouTube video URL")
    parser.add_argument("-p", "--project", type=str, default=None, help="Project folder slug")
    parser.add_argument("-o", "--output", type=str, default=None, help="Output filename inside source/")
    parser.add_argument(
        "-q", "--quality",
        choices=["720p", "1080p", "2k", "4k"],
        default="2k",
        help="Max video resolution (default: 2k / 1440p)",
    )
    parser.add_argument("-r", "--range", type=str, default=None, help="Optional clip range (e.g. '23:18-24:12')")
    parser.add_argument("--cookies", type=str, default=None, help="Optional browser name for cookies")
    args = parser.parse_args()

    try:
        download_video(
            url=args.url,
            project=args.project,
            output=args.output,
            quality=args.quality,
            section_range=args.range,
            cookies_browser=args.cookies,
        )
    except Exception as exc:
        log_line(f"Error: {exc}", error=True)
        sys.exit(1)


if __name__ == "__main__":
    main()
