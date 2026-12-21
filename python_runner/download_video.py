#!/usr/bin/env python3
import argparse
import html
import http.cookiejar
import json
import mimetypes
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

PROJECTS_ROOT = Path.home() / "Desktop" / "shorts_projects"
ALLOWED_COOKIE_BROWSERS = {"chrome", "safari", "firefox", "edge", "brave"}
DIRECT_MEDIA_EXTENSIONS = {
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
STREAM_CHUNK_BYTES = 1024 * 1024
USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)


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


def sanitize_filename(name: str, fallback: str = "source_video.mp4") -> str:
    base = Path(name.strip().replace("\\", "/")).name
    cleaned = re.sub(r"[^a-zA-Z0-9._()-]+", "_", base).strip("._")
    return cleaned or fallback


def _normalize_host(hostname: str | None) -> str:
    host = (hostname or "").lower()
    for prefix in ("www.", "m."):
        if host.startswith(prefix):
            host = host[len(prefix):]
    return host


def _matches_domain(host: str, domain: str) -> bool:
    return host == domain or host.endswith(f".{domain}")


def validate_http_url(url: str) -> str:
    cleaned = url.strip()
    parsed = urllib.parse.urlparse(cleaned)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError("Only valid http:// and https:// URLs are supported.")
    return cleaned


def validate_cookie_browser(cookies_browser: str | None) -> str | None:
    if not cookies_browser:
        return None
    normalized = cookies_browser.strip().lower()
    if not normalized:
        return None
    if normalized not in ALLOWED_COOKIE_BROWSERS:
        allowed = ", ".join(sorted(ALLOWED_COOKIE_BROWSERS))
        raise ValueError(f"Unsupported cookie browser '{cookies_browser}'. Choose one of: {allowed}.")
    return normalized


def is_youtube_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url.strip())
    except ValueError:
        return False
    if parsed.scheme not in {"http", "https"}:
        return False
    host = _normalize_host(parsed.hostname)
    return (
        _matches_domain(host, "youtube.com")
        or _matches_domain(host, "youtube-nocookie.com")
        or _matches_domain(host, "youtu.be")
    )


def is_gdrive_folder_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url.strip())
    except ValueError:
        return False
    if parsed.scheme not in {"http", "https"}:
        return False
    host = _normalize_host(parsed.hostname)
    if not _matches_domain(host, "drive.google.com"):
        return False
    return bool(re.search(r"/drive/(?:u/\d+/)?folders/[a-zA-Z0-9_-]+", parsed.path))


def extract_gdrive_file_id(url: str) -> str | None:
    try:
        parsed = urllib.parse.urlparse(url.strip())
    except ValueError:
        return None
    if parsed.scheme not in {"http", "https"}:
        return None
    host = _normalize_host(parsed.hostname)
    if not (
        _matches_domain(host, "drive.google.com")
        or _matches_domain(host, "drive.usercontent.google.com")
        or _matches_domain(host, "docs.google.com")
    ):
        return None
    if re.search(r"/drive/(?:u/\d+/)?folders/", parsed.path):
        return None

    m = re.search(r"/(?:file/d|d)/([a-zA-Z0-9_-]{10,})", parsed.path)
    if m:
        return m.group(1)

    query_id = (urllib.parse.parse_qs(parsed.query).get("id") or [None])[0]
    if query_id and re.match(r"^[a-zA-Z0-9_-]{10,}$", query_id):
        return query_id

    return None


def is_direct_media_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url.strip())
    except ValueError:
        return False
    if parsed.scheme not in {"http", "https"}:
        return False
    decoded_path = urllib.parse.unquote(parsed.path)
    ext = Path(decoded_path).suffix.lower()
    return ext in DIRECT_MEDIA_EXTENSIONS


def detect_source_platform(url: str) -> tuple[str, str]:
    """Return (origin, human_platform_label) for a validated http/https URL."""
    if is_gdrive_folder_url(url):
        return ("gdrive", "Google Drive Folder")
    if extract_gdrive_file_id(url):
        return ("gdrive", "Google Drive")
    if is_direct_media_url(url):
        ext = Path(urllib.parse.unquote(urllib.parse.urlparse(url).path)).suffix.lower().lstrip(".")
        return ("direct", f"Direct {ext.upper()}" if ext else "Direct Media")
    if is_youtube_url(url):
        return ("youtube", "YouTube")

    host = _normalize_host(urllib.parse.urlparse(url).hostname)
    known = [
        ("vimeo.com", "Vimeo"),
        ("x.com", "X / Twitter"),
        ("twitter.com", "X / Twitter"),
        ("tiktok.com", "TikTok"),
        ("instagram.com", "Instagram"),
        ("twitch.tv", "Twitch"),
        ("reddit.com", "Reddit"),
        ("redd.it", "Reddit"),
        ("facebook.com", "Facebook"),
        ("fb.watch", "Facebook"),
        ("dailymotion.com", "Dailymotion"),
        ("dai.ly", "Dailymotion"),
    ]
    for domain, label in known:
        if _matches_domain(host, domain):
            return ("web", label)
    return ("web", "Web Video")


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
    origin: str = "web",
    source_platform: str = "Web Video",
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
            "url": url,
            "origin": origin,
            "sourcePlatform": source_platform,
            "is_trimmed": bool(section_range),
            "section_range": section_range,
            **info,
        }
        source_meta = meta.setdefault("sourceMeta", {})
        entry = source_meta.setdefault(source_file.name, {})
        entry["origin"] = origin
        entry["sourcePlatform"] = source_platform
        entry["sourceUrl"] = url
        entry["localDiskPath"] = str(source_file.resolve())

    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")


def normalize_range(range_str: str) -> str:
    cleaned = re.sub(r"\s+(?:to|–|—)\s+", "-", range_str.strip(), flags=re.IGNORECASE)
    cleaned = cleaned.replace("–", "-").replace("—", "-")
    parts = [p.strip() for p in cleaned.split("-") if p.strip()]
    if len(parts) != 2:
        raise ValueError(f"Invalid range '{range_str}'. Expected format like '23:18-24:12'.")
    return f"*{parts[0]}-{parts[1]}"


def parse_range_endpoints(range_str: str) -> tuple[str, str]:
    cleaned = re.sub(r"\s+(?:to|–|—)\s+", "-", range_str.strip(), flags=re.IGNORECASE)
    cleaned = cleaned.replace("–", "-").replace("—", "-")
    parts = [p.strip() for p in cleaned.split("-") if p.strip()]
    if len(parts) != 2:
        raise ValueError(f"Invalid range '{range_str}'. Expected format like '23:18-24:12'.")
    return parts[0], parts[1]


def trim_with_ffmpeg(input_file: Path, output_file: Path, section_range: str) -> Path:
    if shutil.which("ffmpeg") is None:
        raise RuntimeError("ffmpeg is required to trim the downloaded clip range.")
    start_ts, end_ts = parse_range_endpoints(section_range)
    log_line(f"Trimming {input_file.name} ({start_ts} -> {end_ts}) into {output_file.name}")
    res = subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-ss", start_ts,
            "-to", end_ts,
            "-i", str(input_file),
            "-c:v", "libx264",
            "-preset", "fast",
            "-crf", "20",
            "-c:a", "aac",
            "-movflags", "+faststart",
            str(output_file),
        ],
        capture_output=True,
        text=True,
    )
    if res.returncode != 0:
        log_line((res.stderr or "ffmpeg trim failed").strip(), error=True)
        raise RuntimeError("ffmpeg failed to trim the downloaded video.")
    return output_file


def _filename_from_content_disposition(header_value: str | None) -> str | None:
    if not header_value:
        return None
    utf8_match = re.search(r"filename\*\s*=\s*UTF-8''([^;]+)", header_value, flags=re.IGNORECASE)
    if utf8_match:
        return sanitize_filename(urllib.parse.unquote(utf8_match.group(1).strip().strip('"')))
    plain_match = re.search(r'filename\s*=\s*"?([^";]+)"?', header_value, flags=re.IGNORECASE)
    if plain_match:
        return sanitize_filename(plain_match.group(1).strip())
    return None


def _is_html_response(content_type: str, head_bytes: bytes) -> bool:
    ctype = (content_type or "").lower()
    if "text/html" in ctype or "application/xhtml" in ctype:
        return True
    prefix = head_bytes.lstrip()[:128].lower()
    return prefix.startswith(b"<!doctype html") or prefix.startswith(b"<html")


def _extract_gdrive_confirm_url(html_text: str, file_id: str) -> str | None:
    """Parse Google Drive's large-file virus-scan warning page for a direct download URL."""
    form_match = re.search(
        r'<form[^>]+action="([^"]+)"[^>]*>(.*?)</form>',
        html_text,
        flags=re.IGNORECASE | re.DOTALL,
    )
    if form_match:
        action = html.unescape(form_match.group(1))
        body = form_match.group(2)
        params: dict[str, str] = {}
        for name, val in re.findall(
            r'<input[^>]+type="hidden"[^>]+name="([^"]+)"[^>]+value="([^"]*)"',
            body,
            flags=re.IGNORECASE,
        ):
            params[html.unescape(name)] = html.unescape(val)
        if action.startswith("http") and params:
            sep = "&" if "?" in action else "?"
            return f"{action}{sep}{urllib.parse.urlencode(params)}"

    token_match = re.search(r"confirm=([0-9A-Za-z_-]+)", html_text)
    if token_match:
        token = token_match.group(1)
        return (
            f"https://drive.usercontent.google.com/download"
            f"?id={urllib.parse.quote(file_id)}&export=download&confirm={urllib.parse.quote(token)}"
        )
    return None


def _infer_extension(content_type: str, fallback: str = ".mp4") -> str:
    ctype = (content_type or "").split(";", 1)[0].strip().lower()
    if ctype == "video/quicktime":
        return ".mov"
    if ctype == "video/x-matroska":
        return ".mkv"
    if ctype == "video/webm":
        return ".webm"
    if ctype == "video/mp4":
        return ".mp4"
    guessed = mimetypes.guess_extension(ctype) if ctype else None
    if guessed and guessed.lower() in DIRECT_MEDIA_EXTENSIONS:
        return guessed.lower()
    return fallback


def _resolve_output_path(
    source_dir: Path,
    desired_name: str,
    explicit_output: str | None,
    section_range: str | None,
    fallback_ext: str = ".mp4",
) -> Path:
    if explicit_output:
        clean = sanitize_filename(explicit_output, desired_name)
        if not Path(clean).suffix:
            clean += fallback_ext
        return source_dir / clean

    clean = sanitize_filename(desired_name, f"source_video{fallback_ext}")
    p = Path(clean)
    stem = p.stem
    ext = p.suffix if p.suffix.lower() in DIRECT_MEDIA_EXTENSIONS else fallback_ext
    if section_range:
        tag = re.sub(r"[^0-9A-Za-z_-]+", "_", section_range).strip("_")
        stem = f"{stem}_{tag}"
    return source_dir / f"{stem}{ext}"


def _stream_response_to_file(
    response,
    first_chunk: bytes,
    dest_path: Path,
    label: str,
) -> Path:
    total_header = response.headers.get("Content-Length")
    total_bytes = int(total_header) if total_header and total_header.isdigit() else 0
    written = 0
    last_reported_pct = -10
    tmp_path = dest_path.with_suffix(dest_path.suffix + ".part")

    try:
        with tmp_path.open("wb") as out:
            if first_chunk:
                out.write(first_chunk)
                written += len(first_chunk)
            while True:
                chunk = response.read(STREAM_CHUNK_BYTES)
                if not chunk:
                    break
                out.write(chunk)
                written += len(chunk)
                if total_bytes > 0:
                    pct = int((written / total_bytes) * 100)
                    if pct >= last_reported_pct + 20 or pct == 100:
                        last_reported_pct = pct
                        log_line(f"{label}: {pct}% ({written / (1024 * 1024):.1f} MB)")
        tmp_path.replace(dest_path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise

    log_line(f"{label} complete ({written / (1024 * 1024):.1f} MB) -> {dest_path}")
    return dest_path


def download_gdrive_video(
    url: str,
    file_id: str,
    source_dir: Path,
    output: str | None = None,
    section_range: str | None = None,
) -> Path:
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    opener.addheaders = [("User-Agent", USER_AGENT)]

    candidate_url = (
        f"https://drive.usercontent.google.com/download"
        f"?id={urllib.parse.quote(file_id)}&export=download&confirm=t"
    )
    log_line(f"Downloading Google Drive file {file_id}...")

    for attempt in range(2):
        with opener.open(candidate_url, timeout=60) as resp:
            content_type = resp.headers.get("Content-Type", "")
            content_disp = resp.headers.get("Content-Disposition", "")
            first_chunk = resp.read(65536)

            if _is_html_response(content_type, first_chunk):
                rest = resp.read(512 * 1024)
                page_html = (first_chunk + rest).decode("utf-8", errors="replace")
                if attempt == 0:
                    confirm_url = _extract_gdrive_confirm_url(page_html, file_id)
                    if confirm_url:
                        log_line("Google Drive requested large-file confirmation; retrying...")
                        candidate_url = confirm_url
                        continue

                lower_html = page_html.lower()
                if "sign in" in lower_html or "servicelogin" in lower_html or "access denied" in lower_html:
                    raise RuntimeError(
                        "Google Drive denied access to this file. Set sharing to 'Anyone with the link' "
                        "or select browser cookies for a signed-in browser."
                    )
                if "quota exceeded" in lower_html or "too many users" in lower_html:
                    raise RuntimeError(
                        "Google Drive download quota exceeded for this file. Try again later or make a copy in your Drive."
                    )
                raise RuntimeError(
                    "Google Drive returned a web page instead of a video file. Verify the link is a public video file."
                )

            ext = _infer_extension(content_type, ".mp4")
            detected_name = _filename_from_content_disposition(content_disp) or f"gdrive_{file_id[:12]}{ext}"
            final_path = _resolve_output_path(
                source_dir, detected_name, output, section_range, fallback_ext=ext
            )
            raw_target = final_path.with_name(f"{final_path.stem}_full{final_path.suffix}") if section_range else final_path
            _stream_response_to_file(resp, first_chunk, raw_target, "Google Drive download")

            if section_range:
                try:
                    trim_with_ffmpeg(raw_target, final_path, section_range)
                finally:
                    raw_target.unlink(missing_ok=True)
            return final_path

    raise RuntimeError("Google Drive download did not return a valid media stream.")


def download_direct_media_url(
    url: str,
    source_dir: Path,
    output: str | None = None,
    section_range: str | None = None,
) -> Path:
    parsed = urllib.parse.urlparse(url)
    url_filename = Path(urllib.parse.unquote(parsed.path)).name or "direct_video.mp4"
    url_ext = Path(url_filename).suffix.lower() or ".mp4"

    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    log_line(f"Downloading direct media URL -> {url_filename}")
    with urllib.request.urlopen(req, timeout=60) as resp:
        content_type = resp.headers.get("Content-Type", "")
        content_disp = resp.headers.get("Content-Disposition", "")
        first_chunk = resp.read(65536)

        if _is_html_response(content_type, first_chunk):
            raise RuntimeError("Direct URL returned an HTML page instead of a media file.")

        ext = _infer_extension(content_type, url_ext)
        detected_name = _filename_from_content_disposition(content_disp) or url_filename
        final_path = _resolve_output_path(
            source_dir, detected_name, output, section_range, fallback_ext=ext
        )
        raw_target = final_path.with_name(f"{final_path.stem}_full{final_path.suffix}") if section_range else final_path
        _stream_response_to_file(resp, first_chunk, raw_target, "Direct download")

        if section_range:
            try:
                trim_with_ffmpeg(raw_target, final_path, section_range)
            finally:
                raw_target.unlink(missing_ok=True)
        return final_path


def build_yt_dlp_command(
    yt_dlp: str,
    url: str,
    format_spec: str,
    out_template: str,
    section_range: str | None = None,
    cookies_browser: str | None = None,
) -> list[str]:
    cmd = [yt_dlp]
    if is_youtube_url(url):
        cmd.extend(["--extractor-args", "youtube:player_client=default,mweb,web_safari"])

    cmd.extend([
        "-f", format_spec,
        "--merge-output-format", "mp4",
        "--no-playlist",
        "-o", out_template,
    ])

    if section_range:
        cmd.extend([
            "--download-sections", normalize_range(section_range),
            "--force-keyframes-at-cuts",
        ])

    safe_browser = validate_cookie_browser(cookies_browser)
    if safe_browser:
        cmd.extend(["--cookies-from-browser", safe_browser])

    # Use '--' before the URL so values starting with '-' can never be parsed as flags.
    cmd.extend(["--print", "after_move:filepath", "--", url])
    return cmd


def download_via_yt_dlp(
    url: str,
    source_dir: Path,
    quality: str,
    output: str | None = None,
    section_range: str | None = None,
    cookies_browser: str | None = None,
) -> Path | None:
    yt_dlp = find_yt_dlp()
    if shutil.which("ffmpeg") is None:
        raise RuntimeError("ffmpeg is required to merge video and audio streams (sudo port install ffmpeg).")

    max_h = QUALITY_HEIGHTS[quality.lower()]
    if is_youtube_url(url):
        format_spec = f"bestvideo[height<={max_h}]+bestaudio/best[height<={max_h}]"
    else:
        format_spec = (
            f"bestvideo[height<={max_h}]+bestaudio/"
            f"best[height<={max_h}]/best"
        )

    if output:
        out_name = sanitize_filename(output, "source_video.mp4")
        if not Path(out_name).suffix:
            out_name += ".mp4"
        out_template = str(source_dir / out_name)
    else:
        tag = f"_{re.sub(r'[^0-9A-Za-z_-]+', '_', section_range).strip('_')}" if section_range else ""
        out_template = str(source_dir / f"full_video_{quality}{tag}.%(ext)s")

    cmd = build_yt_dlp_command(
        yt_dlp=yt_dlp,
        url=url,
        format_spec=format_spec,
        out_template=out_template,
        section_range=section_range,
        cookies_browser=cookies_browser,
    )

    _, platform_label = detect_source_platform(url)
    log_line(f"Downloading via yt-dlp ({platform_label}, {quality.upper()} max) -> {source_dir}")
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.stdout:
        log_line(result.stdout.strip())
    if result.returncode != 0:
        if result.stderr:
            log_line(result.stderr.strip(), error=True)
        raise RuntimeError(f"yt-dlp failed to download the {platform_label} video.")

    printed_lines = [line.strip() for line in result.stdout.splitlines() if line.strip()]
    for line in reversed(printed_lines):
        candidate = Path(line)
        if candidate.is_file():
            return candidate
    return None


def download_video(
    url: str,
    project: str | None = None,
    output: str | None = None,
    quality: str = "2k",
    section_range: str | None = None,
    cookies_browser: str | None = None,
) -> Path:
    clean_url = validate_http_url(url)
    safe_cookies = validate_cookie_browser(cookies_browser)

    if is_gdrive_folder_url(clean_url):
        raise ValueError("Google Drive folder links are not supported. Paste a single video file link instead.")

    origin, platform_label = detect_source_platform(clean_url)
    gdrive_file_id = extract_gdrive_file_id(clean_url)
    raw_slug = project or gdrive_file_id or clean_url.split("v=")[-1].split("&")[0].split("/")[-1]
    project_slug = slugify(raw_slug)
    project_dir = ensure_project_dirs(project_slug)
    source_dir = project_dir / "source"

    downloaded_file: Path | None = None

    if gdrive_file_id:
        try:
            downloaded_file = download_gdrive_video(
                url=clean_url,
                file_id=gdrive_file_id,
                source_dir=source_dir,
                output=output,
                section_range=section_range,
            )
        except Exception as exc:
            log_line(f"Direct Google Drive download failed ({exc}); trying yt-dlp fallback...", error=True)
            downloaded_file = download_via_yt_dlp(
                url=clean_url,
                source_dir=source_dir,
                quality=quality,
                output=output,
                section_range=section_range,
                cookies_browser=safe_cookies,
            )
    elif is_direct_media_url(clean_url):
        try:
            downloaded_file = download_direct_media_url(
                url=clean_url,
                source_dir=source_dir,
                output=output,
                section_range=section_range,
            )
        except Exception as exc:
            log_line(f"Direct HTTP download failed ({exc}); trying yt-dlp fallback...", error=True)
            downloaded_file = download_via_yt_dlp(
                url=clean_url,
                source_dir=source_dir,
                quality=quality,
                output=output,
                section_range=section_range,
                cookies_browser=safe_cookies,
            )
    else:
        downloaded_file = download_via_yt_dlp(
            url=clean_url,
            source_dir=source_dir,
            quality=quality,
            output=output,
            section_range=section_range,
            cookies_browser=safe_cookies,
        )

    update_project_json(
        project_dir,
        clean_url,
        quality,
        downloaded_file,
        section_range=section_range,
        origin=origin,
        source_platform=platform_label,
    )
    if downloaded_file:
        log_line(f"Saved -> {downloaded_file}")
        return downloaded_file
    return source_dir


def _probe_gdrive_info(
    url: str,
    file_id: str,
    output: str | None = None,
    section_range: str | None = None,
) -> dict:
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    opener.addheaders = [("User-Agent", USER_AGENT)]

    candidate_url = (
        f"https://drive.usercontent.google.com/download"
        f"?id={urllib.parse.quote(file_id)}&export=download&confirm=t"
    )
    for attempt in range(2):
        with opener.open(candidate_url, timeout=25) as resp:
            content_type = resp.headers.get("Content-Type", "")
            content_disp = resp.headers.get("Content-Disposition", "")
            content_len = resp.headers.get("Content-Length", "")
            first_chunk = resp.read(32768)

            if _is_html_response(content_type, first_chunk):
                rest = resp.read(256 * 1024)
                page_html = (first_chunk + rest).decode("utf-8", errors="replace")
                if attempt == 0:
                    confirm_url = _extract_gdrive_confirm_url(page_html, file_id)
                    if confirm_url:
                        candidate_url = confirm_url
                        continue
                return {
                    "url": url,
                    "filename": sanitize_filename(output or f"gdrive_{file_id[:12]}.mp4"),
                    "sizeBytes": None,
                    "sizeEstimated": False,
                    "fileType": "MP4 · Google Drive",
                    "platform": "Google Drive",
                    "origin": "gdrive",
                    "mimeType": content_type.split(";", 1)[0].strip() or None,
                    "note": "Could not inspect remote size directly. Confirm 'Anyone with the link' sharing or select browser cookies.",
                }

            ext = _infer_extension(content_type, ".mp4")
            raw_name = _filename_from_content_disposition(content_disp) or f"gdrive_{file_id[:12]}{ext}"
            final_name = sanitize_filename(output, raw_name) if output else raw_name
            if not Path(final_name).suffix:
                final_name += ext
            size_bytes = int(content_len) if content_len.isdigit() else None
            note = f"Clip range {section_range} will be trimmed after download." if section_range else None
            return {
                "url": url,
                "filename": final_name,
                "sizeBytes": size_bytes,
                "sizeEstimated": bool(section_range and size_bytes is not None),
                "fileType": f"{Path(final_name).suffix.lstrip('.').upper() or 'MP4'} · Google Drive",
                "platform": "Google Drive",
                "origin": "gdrive",
                "mimeType": content_type.split(";", 1)[0].strip() or "video/mp4",
                "note": note,
            }
    raise RuntimeError("Could not inspect Google Drive file metadata.")


def _probe_direct_media_info(
    url: str,
    output: str | None = None,
    section_range: str | None = None,
) -> dict:
    parsed = urllib.parse.urlparse(url)
    url_filename = Path(urllib.parse.unquote(parsed.path)).name or "direct_video.mp4"
    url_ext = Path(url_filename).suffix.lower() or ".mp4"
    headers = {"User-Agent": USER_AGENT}
    content_type = ""
    content_disp = ""
    content_len = ""

    try:
        req = urllib.request.Request(url, headers=headers, method="HEAD")
        with urllib.request.urlopen(req, timeout=20) as resp:
            content_type = resp.headers.get("Content-Type", "")
            content_disp = resp.headers.get("Content-Disposition", "")
            content_len = resp.headers.get("Content-Length", "")
    except Exception:
        req = urllib.request.Request(url, headers={**headers, "Range": "bytes=0-0"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            content_type = resp.headers.get("Content-Type", "")
            content_disp = resp.headers.get("Content-Disposition", "")
            content_range = resp.headers.get("Content-Range", "")
            if "/" in content_range:
                total_part = content_range.rsplit("/", 1)[-1].strip()
                if total_part.isdigit():
                    content_len = total_part
            if not content_len:
                content_len = resp.headers.get("Content-Length", "")

    ext = _infer_extension(content_type, url_ext)
    raw_name = _filename_from_content_disposition(content_disp) or url_filename
    final_name = sanitize_filename(output, raw_name) if output else raw_name
    if not Path(final_name).suffix:
        final_name += ext
    size_bytes = int(content_len) if content_len.isdigit() else None
    ext_label = Path(final_name).suffix.lstrip(".").upper() or "MEDIA"
    note = f"Clip range {section_range} will be trimmed after download." if section_range else None
    return {
        "url": url,
        "filename": final_name,
        "sizeBytes": size_bytes,
        "sizeEstimated": bool(section_range and size_bytes is not None),
        "fileType": f"{ext_label} · Direct {ext_label}",
        "platform": f"Direct {ext_label}",
        "origin": "direct",
        "mimeType": content_type.split(";", 1)[0].strip() or None,
        "note": note,
    }


def _probe_yt_dlp_info(
    url: str,
    quality: str,
    output: str | None = None,
    section_range: str | None = None,
    cookies_browser: str | None = None,
) -> dict:
    yt_dlp = find_yt_dlp()
    origin, platform_label = detect_source_platform(url)
    max_h = QUALITY_HEIGHTS[quality.lower()]
    if is_youtube_url(url):
        format_spec = f"bestvideo[height<={max_h}]+bestaudio/best[height<={max_h}]"
    else:
        format_spec = f"bestvideo[height<={max_h}]+bestaudio/best[height<={max_h}]/best"

    cmd = [yt_dlp]
    if is_youtube_url(url):
        cmd.extend(["--extractor-args", "youtube:player_client=default,mweb,web_safari"])
    cmd.extend(["--dump-json", "--no-playlist", "--skip-download", "-f", format_spec])
    safe_browser = validate_cookie_browser(cookies_browser)
    if safe_browser:
        cmd.extend(["--cookies-from-browser", safe_browser])
    cmd.extend(["--", url])

    result = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
    if result.returncode != 0:
        err = (result.stderr or result.stdout or "yt-dlp metadata probe failed").strip()
        raise RuntimeError(err[-300:])

    meta = json.loads(result.stdout.splitlines()[0])
    ext = str(meta.get("ext") or "mp4").lower()
    title_slug = slugify(str(meta.get("title") or platform_label))
    tag = f"_{re.sub(r'[^0-9A-Za-z_-]+', '_', section_range).strip('_')}" if section_range else ""
    if output:
        filename = sanitize_filename(output, f"{title_slug}.mp4")
        if not Path(filename).suffix:
            filename += ".mp4"
    else:
        filename = f"full_video_{quality}{tag}.mp4" if not meta.get("title") else f"{title_slug}_{quality}{tag}.mp4"

    exact_size = meta.get("filesize")
    approx_size = meta.get("filesize_approx")
    size_bytes: int | None = None
    size_estimated = False
    if isinstance(exact_size, (int, float)) and exact_size > 0:
        size_bytes = int(exact_size)
    elif isinstance(approx_size, (int, float)) and approx_size > 0:
        size_bytes = int(approx_size)
        size_estimated = True
    else:
        req_formats = meta.get("requested_formats") or []
        total = 0
        for fmt in req_formats:
            fsize = fmt.get("filesize") or fmt.get("filesize_approx")
            if isinstance(fsize, (int, float)) and fsize > 0:
                total += int(fsize)
                if not fmt.get("filesize"):
                    size_estimated = True
        if total > 0:
            size_bytes = total
            if not size_estimated:
                size_estimated = True

    note_parts = []
    if section_range:
        note_parts.append(f"Selected clip range ({section_range}) will be smaller than the full video.")
        if size_bytes is not None:
            size_estimated = True
    if ext != "mp4":
        note_parts.append(f"Source container ({ext.upper()}) will be merged to MP4.")

    return {
        "url": url,
        "filename": filename,
        "sizeBytes": size_bytes,
        "sizeEstimated": size_estimated,
        "fileType": f"MP4 · {platform_label}",
        "platform": platform_label,
        "origin": origin,
        "mimeType": "video/mp4",
        "note": " ".join(note_parts) or None,
    }


def probe_download_info(
    url: str,
    quality: str = "2k",
    output: str | None = None,
    section_range: str | None = None,
    cookies_browser: str | None = None,
) -> dict:
    clean_url = validate_http_url(url)
    validate_cookie_browser(cookies_browser)
    if is_gdrive_folder_url(clean_url):
        raise ValueError("Google Drive folder links are not supported. Paste a single video file link instead.")

    gdrive_file_id = extract_gdrive_file_id(clean_url)
    if gdrive_file_id:
        return _probe_gdrive_info(clean_url, gdrive_file_id, output=output, section_range=section_range)
    if is_direct_media_url(clean_url):
        return _probe_direct_media_info(clean_url, output=output, section_range=section_range)
    return _probe_yt_dlp_info(
        clean_url,
        quality=quality,
        output=output,
        section_range=section_range,
        cookies_browser=cookies_browser,
    )


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Download YouTube, Google Drive, direct media, or yt-dlp video URLs into ~/Desktop/shorts_projects/<project>/source/."
    )
    parser.add_argument("url", type=str, help="Video URL (YouTube, Google Drive share link, direct media URL, or any yt-dlp site)")
    parser.add_argument("-p", "--project", type=str, default=None, help="Project folder slug")
    parser.add_argument("-o", "--output", type=str, default=None, help="Output filename inside source/")
    parser.add_argument(
        "-q", "--quality",
        choices=["720p", "1080p", "2k", "4k"],
        default="2k",
        help="Max video resolution for adaptive streams (default: 2k / 1440p)",
    )
    parser.add_argument("-r", "--range", type=str, default=None, help="Optional clip range (e.g. '23:18-24:12')")
    parser.add_argument(
        "--cookies",
        type=str,
        default=None,
        choices=sorted(ALLOWED_COOKIE_BROWSERS),
        help="Optional browser name for cookies",
    )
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
