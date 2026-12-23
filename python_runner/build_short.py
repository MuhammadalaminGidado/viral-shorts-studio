#!/usr/bin/env python3
import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

HOOK_DURATION = 3.0


def log_line(message: str, error: bool = False) -> None:
    ts = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    stream = sys.stderr if error else sys.stdout
    for line in str(message).splitlines():
        print(f"[{ts}] {line}", file=stream, flush=True)
PROJECTS_ROOT = Path.home() / "Desktop" / "shorts_projects"
FALLBACK_OUTPUT_DIR = Path.home() / "Desktop" / "clips"


def parse_timestamp(ts: str) -> float:
    ts = ts.strip().replace(",", ".")
    parts = ts.split(":")
    try:
        if len(parts) == 1:
            return float(parts[0])
        elif len(parts) == 2:
            return int(parts[0]) * 60 + float(parts[1])
        elif len(parts) == 3:
            return int(parts[0]) * 3600 + int(parts[1]) * 60 + float(parts[2])
    except ValueError:
        pass
    raise ValueError(f"Invalid timestamp format: '{ts}'. Use MM:SS, HH:MM:SS, or seconds.")


def format_srt_timestamp(seconds: float) -> str:
    total_ms = max(0, round(seconds * 1000))
    hours, rem = divmod(total_ms, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    secs, ms = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{ms:03d}"


def parse_range(range_str: str) -> tuple[float, float]:
    cleaned = re.sub(r"\s+(?:to|–|—)\s+", "-", range_str.strip(), flags=re.IGNORECASE)
    cleaned = cleaned.replace("–", "-").replace("—", "-")
    parts = [p.strip() for p in cleaned.split("-") if p.strip()]
    if len(parts) != 2:
        raise ValueError(f"Invalid timestamp range: '{range_str}'. Expected '23:18-24:11'.")
    start_sec = parse_timestamp(parts[0])
    end_sec = parse_timestamp(parts[1])
    if end_sec <= start_sec:
        raise ValueError(f"End timestamp ({parts[1]}) must be greater than start ({parts[0]}).")
    return start_sec, end_sec


def parse_overlay_spec(spec: str) -> tuple[Path, float, float]:
    if "@" not in spec:
        raise ValueError(f"Invalid overlay format: '{spec}'. Expected 'image.png@START-END'.")
    path_part, time_part = spec.rsplit("@", 1)
    img_path = Path(path_part).expanduser().resolve()
    if not img_path.is_file():
        raise FileNotFoundError(f"Overlay image not found: {img_path}")
    start_s, end_s = parse_range(time_part)
    return img_path, start_s, end_s


def parse_srt_blocks(srt_text: str) -> list[tuple[float, float, str]]:
    blocks = re.split(r"\r?\n\r?\n", srt_text.strip())
    cues: list[tuple[float, float, str]] = []
    time_re = re.compile(
        r"(\d{2}:\d{2}:\d{2}[,\.]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[,\.]\d{3})"
    )
    for block in blocks:
        lines = [line.strip() for line in block.splitlines() if line.strip()]
        if len(lines) < 3:
            continue
        match = time_re.match(lines[1])
        if not match:
            continue
        start = parse_timestamp(match.group(1))
        end = parse_timestamp(match.group(2))
        text = "\n".join(lines[2:])
        cues.append((start, end, text))
    return cues


def hex_to_ass_color(hex_color: str, opacity: float = 1.0) -> str:
    cleaned = (hex_color or "").strip().lstrip("#")
    if not re.fullmatch(r"[0-9A-Fa-f]{6}", cleaned):
        cleaned = "FFFFFF"
    r, g, b = cleaned[0:2].upper(), cleaned[2:4].upper(), cleaned[4:6].upper()
    clamped = max(0.0, min(1.0, float(opacity)))
    alpha = round((1.0 - clamped) * 255)
    return f"&H{alpha:02X}{b}{g}{r}"


def apply_text_case(text: str, text_case: str) -> str:
    if text_case == "uppercase":
        return text.upper()
    if text_case == "lowercase":
        return text.lower()
    return text


def clamp_alignment_to_bg(alignment: int) -> int:
    """Keep captions strictly inside the top (7-9) or bottom (1-3) BG band, never over 16:9 content."""
    if alignment == 4:
        return 7
    if alignment == 5:
        return 8
    if alignment == 6:
        return 9
    if 1 <= alignment <= 9:
        return alignment
    return 8


def max_bg_caption_margin(font_size: int) -> int:
    """Maximum vertical margin (at 1080x1920) so captions stay inside the 656px top/bottom BG band."""
    safe_font = max(24, min(120, int(font_size)))
    return max(80, min(460, 656 - round(safe_font * 2.6)))


def prepare_srt(
    srt_path: Path,
    hook_text_override: str | None = None,
    text_case: str = "normal",
    hook_position: str = "top",
    fallback_alignment: int = 8,
    show_hook_caption: bool = True,
    show_subtitles: bool = True,
    permanent_hook_caption: bool = False,
    total_duration: float | None = None,
    intro_delay_enabled: bool = True,
    intro_duration: float | None = None,
    show_caption_on_intro: bool | None = None,
    show_caption_on_clip: bool | None = None,
    caption_start: float | None = None,
    caption_end: float | None = None,
    subtitle_offset: float = 0.0,
) -> tuple[str, str, bool]:
    if intro_duration is not None:
        intro_offset = max(0.0, min(10.0, float(intro_duration)))
        eff_delay = intro_offset > 0.0
    else:
        eff_delay = bool(intro_delay_enabled)
        intro_offset = HOOK_DURATION if eff_delay else 0.0

    eff_cap_intro = (
        (show_caption_on_intro if show_caption_on_intro is not None else show_hook_caption)
        if eff_delay
        else False
    )
    eff_cap_clip = (
        show_caption_on_clip
        if show_caption_on_clip is not None
        else bool(show_hook_caption and permanent_hook_caption)
    )
    has_custom_window = caption_start is not None or caption_end is not None
    if has_custom_window:
        has_hook_event = show_hook_caption and (
            caption_end is None or caption_end > (caption_start if caption_start is not None else 0.0)
        )
    else:
        has_hook_event = eff_cap_intro or eff_cap_clip

    if not has_hook_event and not show_subtitles:
        return "", "", False

    raw_content = srt_path.read_text(encoding="utf-8-sig") if srt_path.is_file() else ""
    cues = parse_srt_blocks(raw_content) if raw_content.strip() else []
    if show_subtitles and not cues:
        raise ValueError(f"No valid subtitle cues found in {srt_path}")

    first_start, first_end, first_text = cues[0] if cues else (0.0, 0.0, "")
    has_existing_hook = (
        len(cues) > 1
        and first_start <= 0.2
        and abs((first_end - first_start) - HOOK_DURATION) <= 0.6
        and cues[1][0] >= (HOOK_DURATION - 0.3)
    )

    if eff_delay:
        if has_existing_hook:
            hook_caption = apply_text_case(hook_text_override or first_text, text_case)
            base_shift = (intro_offset - HOOK_DURATION) + float(subtitle_offset)
            rest_cues = [
                (
                    max(0.0, start + base_shift),
                    max(0.1, end + base_shift),
                    apply_text_case(text, text_case),
                )
                for start, end, text in cues[1:]
            ] if show_subtitles else []
            was_shifted = abs(base_shift) > 0.001 and bool(show_subtitles and rest_cues)
        else:
            hook_caption = apply_text_case(hook_text_override or "Watch what happens next...", text_case)
            total_shift = intro_offset + float(subtitle_offset)
            rest_cues = [
                (
                    max(0.0, start + total_shift),
                    max(0.1, end + total_shift),
                    apply_text_case(text, text_case),
                )
                for start, end, text in cues
            ] if show_subtitles else []
            was_shifted = abs(total_shift) > 0.001 and bool(show_subtitles and rest_cues)
    else:
        if has_existing_hook:
            hook_caption = apply_text_case(hook_text_override or first_text, text_case)
            base_shift = -HOOK_DURATION + float(subtitle_offset)
            rest_cues = [
                (
                    max(0.0, start + base_shift),
                    max(0.1, end + base_shift),
                    apply_text_case(text, text_case),
                )
                for start, end, text in cues[1:]
            ] if show_subtitles else []
            was_shifted = True
        else:
            hook_caption = apply_text_case(hook_text_override or "Watch what happens next...", text_case)
            total_shift = float(subtitle_offset)
            rest_cues = [
                (
                    max(0.0, start + total_shift),
                    max(max(0.0, start + total_shift) + 0.1, end + total_shift),
                    apply_text_case(text, text_case),
                )
                for start, end, text in cues
            ] if show_subtitles else []
            was_shifted = abs(total_shift) > 0.001 and bool(show_subtitles and rest_cues)

    final_cues: list[tuple[float, float, str]] = []
    if has_hook_event:
        safe_align = clamp_alignment_to_bg(fallback_alignment)
        if hook_position == "bottom":
            hook_prefix = "{\\an2}"
        elif hook_position == "auto":
            hook_prefix = f"{{\\an{safe_align}}}"
        else:
            # Always keep hook in top BG band rather than center over 16:9 content
            hook_prefix = "{\\an8}"
        clip_end = (
            max(intro_offset + 0.5, float(total_duration))
            if total_duration is not None
            else max(intro_offset + 0.5, HOOK_DURATION)
        )
        if has_custom_window:
            hook_start = max(0.0, float(caption_start)) if caption_start is not None else 0.0
            if caption_end is not None:
                hook_end = max(hook_start + 0.1, float(caption_end))
            else:
                hook_end = max(hook_start + 0.1, clip_end)
        else:
            hook_start = 0.0 if eff_cap_intro else intro_offset
            hook_end = clip_end if eff_cap_clip else intro_offset
        final_cues.append((hook_start, hook_end, f"{hook_prefix}{hook_caption}"))
    if show_subtitles:
        final_cues.extend(rest_cues)

    if not final_cues:
        return "", hook_caption, False

    rendered_blocks = [
        f"{idx}\n{format_srt_timestamp(start)} --> {format_srt_timestamp(end)}\n{text}"
        for idx, (start, end, text) in enumerate(final_cues, start=1)
    ]
    return "\n\n".join(rendered_blocks) + "\n", hook_caption, was_shifted


def run(cmd: list[str], cwd: Path | None = None) -> None:
    subprocess.run(cmd, cwd=cwd, check=True)


def get_duration(video_path: Path) -> float:
    result = subprocess.run(
        [
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            str(video_path),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    return float(result.stdout.strip())


def next_available_output_path(candidate: Path) -> Path:
    """Append sequential (1), (2), ... before extension so old renders are never overwritten."""
    ext = candidate.suffix or ".mp4"
    if re.search(r" \(\d+\)$", candidate.stem) and not candidate.exists():
        return candidate
    base_stem = re.sub(r" \(\d+\)$", "", candidate.stem)
    pattern = re.compile(rf"^{re.escape(base_stem)} \((\d+)\){re.escape(ext)}$", re.IGNORECASE)
    max_version = 0
    if candidate.parent.is_dir():
        for entry in candidate.parent.iterdir():
            if not entry.is_file():
                continue
            m = pattern.match(entry.name)
            if m:
                num = int(m.group(1))
                if num > max_version:
                    max_version = num
    return candidate.parent / f"{base_stem} ({max_version + 1}){ext}"


def resolve_output_path(
    output: Path | None,
    video_path: Path,
    timestamp_range: str,
    project: str | None = None,
) -> Path:
    base_dir = (PROJECTS_ROOT / project / "output") if project else FALLBACK_OUTPUT_DIR
    base_dir.mkdir(parents=True, exist_ok=True)
    if output is None:
        safe_tag = re.sub(r"[^0-9A-Za-z_-]+", "_", timestamp_range.strip()).strip("_")
        candidate = base_dir / f"{video_path.stem}_{safe_tag}_short.mp4"
    elif output.parent == Path("."):
        candidate = base_dir / output.name
    else:
        candidate = output.expanduser().resolve()
        candidate.parent.mkdir(parents=True, exist_ok=True)
    return next_available_output_path(candidate)


def build_short(
    video_path: Path,
    srt_path: Path,
    timestamp_range: str,
    project: str | None = None,
    output_path: Path | None = None,
    hook_text: str | None = None,
    hook_at: str | None = None,
    hook_image: Path | None = None,
    bg_mode: str = "blur",
    bg_image: Path | None = None,
    bg_color: str = "#0B0F19",
    video_scale: float = 100.0,
    video_offset_x: float = 0.0,
    video_offset_y: float = 0.0,
    bg_blur: int = 24,
    bg_brightness: float | None = None,
    bg_saturation: float | None = None,
    font_name: str = "Helvetica Neue",
    font_size: int = 18,
    caption_margin_top: int = 120,
    font_weight: str = "bold",
    font_italic: bool = False,
    text_case: str = "normal",
    text_color: str = "#FFFFFF",
    outline_color: str = "#000000",
    outline_width: float = 3.0,
    caption_bg_style: str = "box",
    caption_bg_color: str = "#000000",
    caption_bg_opacity: float = 0.65,
    letter_spacing: int = 0,
    caption_alignment: int = 8,
    caption_margin_x: int = 48,
    hook_position: str = "top",
    hook_style: dict | None = None,
    logo_path: Path | None = None,
    logo_pos: str = "bottom-center",
    logo_x: float | None = None,
    logo_y: float | None = None,
    logo_width: int = 260,
    logo_opacity: float = 0.95,
    overlays: list[tuple[Path, float, float]] | None = None,
    bgm_path: Path | None = None,
    bgm_db: float = -21.0,
    quality: str = "1080p",
    show_hook_caption: bool = True,
    show_subtitles: bool = True,
    permanent_hook_caption: bool = False,
    intro_delay_enabled: bool = True,
    intro_duration: float | None = None,
    intro_sound_enabled: bool = True,
    intro_riser_vol: float = 100.0,
    intro_hit_vol: float = 100.0,
    show_caption_on_intro: bool | None = None,
    show_caption_on_clip: bool | None = None,
    caption_start: float | None = None,
    caption_end: float | None = None,
    subtitle_offset: float = 0.0,
    thumbnail_image: Path | None = None,
    thumbnail_at: str | None = None,
) -> Path:
    for path, label in (
        (video_path, "Video"),
        (srt_path if show_subtitles else None, "Caption"),
        (hook_image, "Hook image"),
        (thumbnail_image, "Thumbnail image"),
        (bg_image, "Background image"),
        (logo_path, "Logo"),
        (bgm_path, "BGM"),
    ):
        if path is not None and not path.is_file():
            raise FileNotFoundError(f"{label} file not found: {path}")

    for tool in ("ffmpeg", "ffprobe"):
        if shutil.which(tool) is None:
            raise RuntimeError(f"Required tool '{tool}' is not installed or not in PATH.")

    start_sec, end_sec = parse_range(timestamp_range)
    clip_duration = end_sec - start_sec
    if clip_duration < 3.0:
        raise ValueError(f"Clip duration ({clip_duration:.1f}s) is too short; minimum is 3.0s.")

    video_duration = get_duration(video_path)
    if end_sec > video_duration + 0.5:
        raise ValueError(
            f"End timestamp ({end_sec:.1f}s) exceeds video duration ({video_duration:.1f}s)."
        )
    end_sec = min(end_sec, video_duration)

    still_ts = parse_timestamp(hook_at) if hook_at else start_sec
    still_ts = max(0.0, min(still_ts, max(0.0, video_duration - 0.1)))
    thumb_ts = parse_timestamp(thumbnail_at) if thumbnail_at else still_ts
    thumb_ts = max(0.0, min(thumb_ts, max(0.0, video_duration - 0.1)))

    if intro_duration is not None:
        intro_offset = max(0.0, min(10.0, float(intro_duration)))
        eff_intro_delay = intro_offset > 0.0
    else:
        eff_intro_delay = bool(intro_delay_enabled)
        intro_offset = HOOK_DURATION if eff_intro_delay else 0.0

    eff_cap_intro = (
        (show_caption_on_intro if show_caption_on_intro is not None else show_hook_caption)
        if eff_intro_delay
        else False
    )
    eff_cap_clip = (
        show_caption_on_clip
        if show_caption_on_clip is not None
        else bool(show_hook_caption and permanent_hook_caption)
    )
    has_custom_window = caption_start is not None or caption_end is not None
    if has_custom_window:
        has_hook_event = show_hook_caption and (
            caption_end is None or caption_end > (caption_start if caption_start is not None else 0.0)
        )
    else:
        has_hook_event = eff_cap_intro or eff_cap_clip
    total_dur = intro_offset + clip_duration

    normalized_srt, hook_caption, was_shifted = prepare_srt(
        srt_path,
        hook_text_override=hook_text,
        text_case=text_case,
        hook_position=hook_position,
        fallback_alignment=caption_alignment,
        show_hook_caption=show_hook_caption,
        show_subtitles=show_subtitles,
        permanent_hook_caption=permanent_hook_caption,
        total_duration=total_dur,
        intro_delay_enabled=eff_intro_delay,
        intro_duration=intro_offset,
        show_caption_on_intro=eff_cap_intro,
        show_caption_on_clip=eff_cap_clip,
        caption_start=caption_start,
        caption_end=caption_end,
        subtitle_offset=subtitle_offset,
    )
    final_output = resolve_output_path(output_path, video_path, timestamp_range, project=project)
    thumb_path = final_output.with_name(f"{final_output.stem}_thumbnail.jpg")

    is_2k = quality.lower() == "2k"
    out_w, out_h = (1440, 2560) if is_2k else (1080, 1920)
    scale_factor = 1440 / 1080 if is_2k else 1.0
    hook_frames = max(1, round(intro_offset * 30)) if eff_intro_delay else 0
    effective_bg = "image" if bg_image else bg_mode

    eff_bg_blur = max(0, min(60, int(bg_blur)))
    def_bg_br = -12.0 if effective_bg == "image" else -18.0
    def_bg_sat = 100.0 if effective_bg == "image" else 115.0
    eff_bg_br_eq = max(-50.0, min(30.0, def_bg_br if bg_brightness is None else float(bg_brightness))) / 100.0
    eff_bg_sat_eq = max(0.0, min(200.0, def_bg_sat if bg_saturation is None else float(bg_saturation))) / 100.0

    clamped_scale = max(50.0, min(200.0, float(video_scale)))
    clamped_offset_x = max(-35.0, min(35.0, float(video_offset_x)))
    clamped_offset_y = max(-35.0, min(35.0, float(video_offset_y)))
    fg_w = max(2, (round(out_w * (clamped_scale / 100.0)) // 2) * 2)
    offset_x_px = round(out_w * (clamped_offset_x / 100.0))
    offset_y_px = round(out_h * (clamped_offset_y / 100.0))
    fg_overlay_coords = f"(W-w)/2+({offset_x_px}):(H-h)/2+({offset_y_px})"

    log_line(
        f"Building Short ({quality.upper()} {out_w}x{out_h}):\n"
        f"  Project:     {project or 'standalone'}\n"
        f"  Source:      {video_path.name} ({start_sec:.2f}s -> {end_sec:.2f}s)\n"
        f"  Start Delay: {f'{intro_offset:.1f}s still intro' if eff_intro_delay else '0.0s (immediate start)'}"
        f"{' (sound muted)' if (eff_intro_delay and not intro_sound_enabled) else ''}\n"
        f"  Layout:      framed video ({clamped_scale:.0f}% scale, {clamped_offset_x:+.0f}% X, {clamped_offset_y:+.0f}% Y) over '{effective_bg}' bg (blur={eff_bg_blur}, br={eff_bg_br_eq*100:+.0f}%, sat={eff_bg_sat_eq*100:.0f}%)\n"
        f"  Captions:    intro={'on' if eff_cap_intro else 'off'}, clip={'on' if eff_cap_clip else 'off'}, subtitles={'on' if show_subtitles else 'off'} (sub_offset={subtitle_offset:+.1f}s), align={caption_alignment} ({font_name}, size {round(font_size * scale_factor)}, bg={caption_bg_style})\n"
        f"  Hook Intro:  {'disabled' if not eff_intro_delay else (hook_image.name if hook_image else f'still frame @ {still_ts:.2f}s')} (pos={hook_position}, no AI voiceover)\n"
        f"  Output:      {final_output}"
    )

    with tempfile.TemporaryDirectory(prefix="yt_short_") as tmp:
        tmp_dir = Path(tmp)
        local_srt = tmp_dir / "captions.srt"
        local_srt.write_text(normalized_srt, encoding="utf-8")

        inputs: list[str] = []
        filters: list[str] = []
        next_idx = 0

        blur_filter = f"boxblur={eff_bg_blur}:4," if eff_bg_blur > 0 else ""

        if eff_intro_delay:
            eff_riser_amp = 0.14 * max(0.0, min(2.0, float(intro_riser_vol) / 100.0))
            eff_hit_vol = 0.85 * max(0.0, min(2.0, float(intro_hit_vol) / 100.0))
            riser_fade_in = max(0.1, round(intro_offset * 0.86, 2))
            riser_fade_out_st = max(0.0, round(intro_offset - 0.15, 2))
            riser = tmp_dir / "riser.wav"
            hit = tmp_dir / "hit.wav"
            if intro_sound_enabled and eff_riser_amp > 0.001:
                run([
                    "ffmpeg", "-y", "-f", "lavfi",
                    "-i", f"anoisesrc=d={intro_offset:.2f}:c=pink:r=48000:a={eff_riser_amp:.4f}",
                    "-af", f"highpass=f=200,lowpass=f=4000,afade=t=in:ss=0:d={riser_fade_in:.2f},afade=t=out:st={riser_fade_out_st:.2f}:d=0.15",
                    str(riser),
                ])
            else:
                run([
                    "ffmpeg", "-y", "-f", "lavfi",
                    "-i", "anullsrc=r=48000:cl=stereo",
                    "-t", f"{intro_offset:.2f}",
                    str(riser),
                ])
            if intro_sound_enabled and eff_hit_vol > 0.001:
                run([
                    "ffmpeg", "-y", "-f", "lavfi",
                    "-i", "sine=f=65:d=0.45:r=48000",
                    "-af", f"afade=t=out:st=0.05:d=0.40,volume={eff_hit_vol:.3f}",
                    str(hit),
                ])
            else:
                run([
                    "ffmpeg", "-y", "-f", "lavfi",
                    "-i", "anullsrc=r=48000:cl=stereo",
                    "-t", "0.45",
                    str(hit),
                ])

            if hook_image:
                hook_input_args = ["-loop", "1", "-t", f"{intro_offset:.2f}", "-i", str(hook_image)]
                hook_raw_filter = (
                    f"[0:v]fps=30,eq=brightness=-0.04:contrast=1.06,"
                    f"trim=duration={intro_offset:.2f},setpts=PTS-STARTPTS[raw_hook]"
                )
            else:
                hook_input_args = ["-ss", f"{still_ts:.3f}", "-t", "0.5", "-i", str(video_path)]
                hook_raw_filter = (
                    f"[0:v]select='eq(n,0)',fps=30,loop=loop={max(0, hook_frames - 1)}:size=1:start=0,"
                    f"setpts=N/(30*TB),eq=brightness=-0.04:contrast=1.06,"
                    f"trim=duration={intro_offset:.2f},setpts=PTS-STARTPTS[raw_hook]"
                )

            inputs.extend([
                *hook_input_args,
                "-ss", f"{start_sec:.3f}", "-t", f"{clip_duration:.3f}", "-i", str(video_path),
                "-i", str(riser),
                "-i", str(hit),
            ])
            next_idx = 4
            main_v_in = "1:v"
            main_a_in = "1:a"
            filters.extend([
                hook_raw_filter,
                f"[{main_v_in}]fps=30,scale={fg_w}:-2:flags=lanczos,setsar=1,format=yuv420p,setpts=PTS-STARTPTS[fg_main_pre]",
                f"[raw_hook]scale={fg_w}:-2:flags=lanczos,setsar=1,format=yuv420p,setpts=PTS-STARTPTS[fg_hook_pre]",
            ])

            if effective_bg == "image" and bg_image:
                inputs.extend(["-loop", "1", "-t", f"{total_dur + 1.0:.2f}", "-i", str(bg_image)])
                bg_idx = next_idx
                next_idx += 1
                filters.extend([
                    f"[{bg_idx}:v]fps=30,scale={out_w}:{out_h}:force_original_aspect_ratio=increase:flags=lanczos,"
                    f"crop={out_w}:{out_h},setsar=1,format=yuv420p,eq=brightness={eff_bg_br_eq:.3f}:saturation={eff_bg_sat_eq:.3f}:contrast=1.04,split=2[h_bg_src][m_bg_src]",
                    f"[h_bg_src]trim=duration={intro_offset:.2f},setpts=PTS-STARTPTS[h_bg]",
                    f"[m_bg_src]trim=duration={clip_duration + 0.5:.2f},setpts=PTS-STARTPTS[m_bg]",
                    f"[h_bg][fg_hook_pre]overlay={fg_overlay_coords}:shortest=1,setsar=1,format=yuv420p[v_hook]",
                    f"[m_bg][fg_main_pre]overlay={fg_overlay_coords}:shortest=1,setsar=1,format=yuv420p[v_main]",
                    "[v_hook][v_main]concat=n=2:v=1:a=0[v_base]",
                ])
            elif effective_bg == "solid":
                hex_color = bg_color if bg_color.startswith("#") else f"#{bg_color}"
                filters.extend([
                    f"color=c={hex_color}:s={out_w}x{out_h}:r=30:d={intro_offset:.2f},setsar=1,format=yuv420p[h_bg]",
                    f"color=c={hex_color}:s={out_w}x{out_h}:r=30:d={clip_duration + 0.5:.2f},setsar=1,format=yuv420p[m_bg]",
                    f"[h_bg][fg_hook_pre]overlay={fg_overlay_coords}:shortest=1,setsar=1,format=yuv420p[v_hook]",
                    f"[m_bg][fg_main_pre]overlay={fg_overlay_coords}:shortest=1,setsar=1,format=yuv420p[v_main]",
                    "[v_hook][v_main]concat=n=2:v=1:a=0[v_base]",
                ])
            else:
                filters.extend([
                    "[fg_hook_pre]split=2[h_fg][h_bg_src]",
                    f"[h_bg_src]scale={out_w}:{out_h}:force_original_aspect_ratio=increase:flags=lanczos,"
                    f"crop={out_w}:{out_h},{blur_filter}eq=brightness={eff_bg_br_eq:.3f}:saturation={eff_bg_sat_eq:.3f},setsar=1,format=yuv420p[h_bg]",
                    f"[h_bg][h_fg]overlay={fg_overlay_coords}:shortest=1,setsar=1,format=yuv420p[v_hook]",
                    "[fg_main_pre]split=2[m_fg][m_bg_src]",
                    f"[m_bg_src]scale={out_w}:{out_h}:force_original_aspect_ratio=increase:flags=lanczos,"
                    f"crop={out_w}:{out_h},{blur_filter}eq=brightness={eff_bg_br_eq:.3f}:saturation={eff_bg_sat_eq:.3f},setsar=1,format=yuv420p[m_bg]",
                    f"[m_bg][m_fg]overlay={fg_overlay_coords}:shortest=1,setsar=1,format=yuv420p[v_main]",
                    "[v_hook][v_main]concat=n=2:v=1:a=0[v_base]",
                ])
        else:
            inputs.extend(["-ss", f"{start_sec:.3f}", "-t", f"{clip_duration:.3f}", "-i", str(video_path)])
            next_idx = 1
            main_v_in = "0:v"
            main_a_in = "0:a"
            filters.append(
                f"[{main_v_in}]fps=30,scale={fg_w}:-2:flags=lanczos,setsar=1,format=yuv420p,setpts=PTS-STARTPTS[fg_main_pre]"
            )
            if effective_bg == "image" and bg_image:
                inputs.extend(["-loop", "1", "-t", f"{clip_duration + 0.5:.2f}", "-i", str(bg_image)])
                bg_idx = next_idx
                next_idx += 1
                filters.extend([
                    f"[{bg_idx}:v]fps=30,scale={out_w}:{out_h}:force_original_aspect_ratio=increase:flags=lanczos,"
                    f"crop={out_w}:{out_h},setsar=1,format=yuv420p,eq=brightness={eff_bg_br_eq:.3f}:saturation={eff_bg_sat_eq:.3f}:contrast=1.04,"
                    f"trim=duration={clip_duration + 0.5:.2f},setpts=PTS-STARTPTS[m_bg]",
                    f"[m_bg][fg_main_pre]overlay={fg_overlay_coords}:shortest=1,setsar=1,format=yuv420p[v_base]",
                ])
            elif effective_bg == "solid":
                hex_color = bg_color if bg_color.startswith("#") else f"#{bg_color}"
                filters.extend([
                    f"color=c={hex_color}:s={out_w}x{out_h}:r=30:d={clip_duration + 0.5:.2f},setsar=1,format=yuv420p[m_bg]",
                    f"[m_bg][fg_main_pre]overlay={fg_overlay_coords}:shortest=1,setsar=1,format=yuv420p[v_base]",
                ])
            else:
                filters.extend([
                    "[fg_main_pre]split=2[m_fg][m_bg_src]",
                    f"[m_bg_src]scale={out_w}:{out_h}:force_original_aspect_ratio=increase:flags=lanczos,"
                    f"crop={out_w}:{out_h},{blur_filter}eq=brightness={eff_bg_br_eq:.3f}:saturation={eff_bg_sat_eq:.3f},setsar=1,format=yuv420p[m_bg]",
                    f"[m_bg][m_fg]overlay={fg_overlay_coords}:shortest=1,setsar=1,format=yuv420p[v_base]",
                ])

        current_v = "[v_base]"

        if logo_path:
            inputs.extend(["-i", str(logo_path)])
            logo_idx = next_idx
            next_idx += 1

            margin_x = round(60 * scale_factor)
            margin_top = round(140 * scale_factor)
            margin_bot = round(360 * scale_factor)
            pos_map = {
                "bottom-center": f"(W-w)/2:H-h-{margin_bot}",
                "bottom-left": f"{margin_x}:H-h-{margin_bot}",
                "top-right": f"W-w-{margin_x}:{margin_top}",
                "top-left": f"{margin_x}:{margin_top}",
                "top-center": f"(W-w)/2:{margin_top}",
            }
            if logo_x is not None and logo_y is not None:
                lx = max(0.0, min(100.0, float(logo_x))) / 100.0
                ly = max(0.0, min(100.0, float(logo_y))) / 100.0
                coords = f"(W*{lx:.4f}-w/2):(H*{ly:.4f}-h/2)"
            else:
                coords = pos_map.get(logo_pos, f"(W-w)/2:H-h-{margin_bot}")
            scaled_logo_w = round(logo_width * scale_factor)
            filters.append(
                f"[{logo_idx}:v]scale={scaled_logo_w}:-1:flags=lanczos,"
                f"format=rgba,colorchannelmixer=aa={logo_opacity:.2f}[logo_scaled]"
            )
            filters.append(f"{current_v}[logo_scaled]overlay={coords}[v_logo]")
            current_v = "[v_logo]"

        if overlays:
            max_ov_w = round(760 * scale_factor)
            ov_y = round(240 * scale_factor)
            for ov_i, (ov_path, ov_start, ov_end) in enumerate(overlays):
                inputs.extend(["-i", str(ov_path)])
                ov_idx = next_idx
                next_idx += 1
                filters.append(
                    f"[{ov_idx}:v]scale='min({max_ov_w},iw)':-1:flags=lanczos,format=rgba[ov_{ov_i}]"
                )
                filters.append(
                    f"{current_v}[ov_{ov_i}]overlay=(W-w)/2:{ov_y}:"
                    f"enable='between(t,{ov_start:.2f},{ov_end:.2f})'[v_ov_{ov_i}]"
                )
                current_v = f"[v_ov_{ov_i}]"

        eff_align = clamp_alignment_to_bg(caption_alignment)
        safe_margin_top = max(24, min(max_bg_caption_margin(font_size), int(caption_margin_top)))
        eff_font_sz = round(font_size * scale_factor)
        eff_margin_v = round(safe_margin_top * scale_factor)
        eff_margin_h = round(caption_margin_x * scale_factor)
        eff_spacing = round(letter_spacing * scale_factor)
        is_bold = 1 if font_weight in ("bold", "black") else 0
        is_italic = 1 if font_italic else 0
        ass_primary = hex_to_ass_color(text_color, 1.0)

        def _make_style_params(
            f_name: str,
            f_size: int,
            f_weight: str,
            f_italic: bool,
            t_color: str,
            o_color: str,
            o_width: float,
            bg_st: str,
            bg_col: str,
            bg_op: float,
            sp: int,
            al: int,
            m_v: int,
            m_h: int,
        ) -> dict:
            safe_al = clamp_alignment_to_bg(al)
            safe_mv = max(24, min(max_bg_caption_margin(f_size), int(m_v)))
            if bg_st == "box":
                b_style = 3
                a_out = hex_to_ass_color(bg_col, bg_op)
                a_back = "&H00000000"
                e_ow = max(4, round(max(2.0, o_width) * 1.8 * scale_factor))
                e_sh = 0
            elif bg_st == "none":
                b_style = 1
                a_out = hex_to_ass_color(o_color, 1.0)
                a_back = "&H00000000"
                e_ow = round(max(0.0, o_width) * scale_factor, 1)
                e_sh = 0
            else:
                b_style = 1
                a_out = hex_to_ass_color(o_color, 1.0)
                a_back = "&H88000000"
                e_ow = round(max(0.0, o_width) * scale_factor, 1)
                e_sh = 2
            return {
                "font": f_name.replace(",", "").replace("'", ""),
                "size": round(f_size * scale_factor),
                "bold": 1 if f_weight in ("bold", "black") else 0,
                "italic": 1 if f_italic else 0,
                "spacing": round(sp * scale_factor),
                "primary": hex_to_ass_color(t_color, 1.0),
                "outline": a_out,
                "back": a_back,
                "border_style": b_style,
                "outline_w": e_ow,
                "shadow": e_sh,
                "align": safe_al,
                "margin_v": round(safe_mv * scale_factor),
                "margin_h": round(m_h * scale_factor),
            }

        if not normalized_srt.strip():
            filters.append(f"{current_v}null[v_out]")
        elif hook_style:
            # Dual-style ASS file so 0-3s Hook Caption and 3s+ Subtitles render independently
            sub_p = _make_style_params(
                font_name, font_size, font_weight, font_italic,
                text_color, outline_color, outline_width,
                caption_bg_style, caption_bg_color, caption_bg_opacity,
                letter_spacing, eff_align, safe_margin_top, caption_margin_x,
            )
            hs = hook_style
            hk_case = str(hs.get("textCase") or text_case)
            hk_p = _make_style_params(
                str(hs.get("font") or font_name),
                int(hs.get("fontSize") or font_size),
                str(hs.get("fontWeight") or font_weight),
                bool(hs.get("fontItalic") if "fontItalic" in hs else font_italic),
                str(hs.get("textColor") or text_color),
                str(hs.get("outlineColor") or outline_color),
                float(hs.get("outlineWidth") if hs.get("outlineWidth") is not None else outline_width),
                str(hs.get("bgStyle") or caption_bg_style),
                str(hs.get("bgColor") or caption_bg_color),
                float(hs.get("bgOpacity") if hs.get("bgOpacity") is not None else caption_bg_opacity),
                int(hs.get("letterSpacing") if hs.get("letterSpacing") is not None else letter_spacing),
                int(hs.get("alignment") or eff_align),
                int(hs.get("marginV") or safe_margin_top),
                int(hs.get("marginX") or caption_margin_x),
            )

            def _ass_ts(sec: float) -> str:
                total_cs = max(0, round(sec * 100))
                h, rem = divmod(total_cs, 360000)
                m, rem = divmod(rem, 6000)
                s, cs = divmod(rem, 100)
                return f"{h}:{m:02d}:{s:02d}.{cs:02d}"

            def _style_line(name: str, p: dict) -> str:
                return (
                    f"Style: {name},{p['font']},{p['size']},{p['primary']},&H000000FF,"
                    f"{p['outline']},{p['back']},{p['bold']},{p['italic']},0,0,100,100,"
                    f"{p['spacing']},0,{p['border_style']},{p['outline_w']},{p['shadow']},"
                    f"{p['align']},{p['margin_h']},{p['margin_h']},{p['margin_v']},1"
                )

            parsed_norm = parse_srt_blocks(normalized_srt)
            ev_lines = []
            for idx, (st, en, txt) in enumerate(parsed_norm):
                clean_txt = re.sub(r"^\{\\an\d+\}", "", txt).replace("\n", "\\N")
                if idx == 0 and has_hook_event:
                    base_hk_txt = (hook_text or clean_txt).replace("\n", "\\N")
                    hk_txt = apply_text_case(base_hk_txt, hk_case)
                    layer = 1 if eff_cap_clip else 0
                    ev_lines.append(f"Dialogue: {layer},{_ass_ts(st)},{_ass_ts(en)},Hook,,0,0,0,,{hk_txt}")
                else:
                    ev_lines.append(f"Dialogue: 0,{_ass_ts(st)},{_ass_ts(en)},Subtitle,,0,0,0,,{clean_txt}")

            ass_content = (
                "[Script Info]\nScriptType: v4.00+\n"
                f"PlayResX: {out_w}\nPlayResY: {out_h}\nWrapStyle: 0\n\n"
                "[V4+ Styles]\n"
                "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, "
                "BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, "
                "BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
                f"{_style_line('Hook', hk_p)}\n"
                f"{_style_line('Subtitle', sub_p)}\n\n"
                "[Events]\n"
                "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
                + "\n".join(ev_lines) + "\n"
            )
            (tmp_dir / "captions.ass").write_text(ass_content, encoding="utf-8")
            filters.append(f"{current_v}ass=captions.ass[v_out]")
        else:
            if caption_bg_style == "box":
                border_style = 3
                ass_outline = hex_to_ass_color(caption_bg_color, caption_bg_opacity)
                ass_back = "&H00000000"
                eff_outline_w = max(4, round(max(2.0, outline_width) * 1.8 * scale_factor))
                eff_shadow = 0
            elif caption_bg_style == "none":
                border_style = 1
                ass_outline = hex_to_ass_color(outline_color, 1.0)
                ass_back = "&H00000000"
                eff_outline_w = round(max(0.0, outline_width) * scale_factor, 1)
                eff_shadow = 0
            else:
                border_style = 1
                ass_outline = hex_to_ass_color(outline_color, 1.0)
                ass_back = "&H88000000"
                eff_outline_w = round(max(0.0, outline_width) * scale_factor, 1)
                eff_shadow = 2

            safe_font = font_name.replace(",", "").replace("'", "")
            subtitle_style = (
                f"FontName={safe_font},FontSize={eff_font_sz},Bold={is_bold},Italic={is_italic},"
                f"Spacing={eff_spacing},PrimaryColour={ass_primary},OutlineColour={ass_outline},"
                f"BackColour={ass_back},BorderStyle={border_style},"
                f"Outline={eff_outline_w},Shadow={eff_shadow},Alignment={eff_align},"
                f"MarginV={eff_margin_v},MarginL={eff_margin_h},MarginR={eff_margin_h}"
            )
            filters.append(f"{current_v}subtitles=captions.srt:force_style='{subtitle_style}'[v_out]")

        if eff_intro_delay:
            hit_delay_ms = max(0, round((intro_offset - 0.15) * 1000))
            filters.extend([
                f"[3:a]adelay={hit_delay_ms}|{hit_delay_ms}[hit_del]",
                "[2:a][hit_del]amix=inputs=2:duration=first:normalize=0,"
                "aresample=48000,aformat=channel_layouts=stereo[a_hook]",
                f"[{main_a_in}]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS[a_main]",
                "[a_hook][a_main]concat=n=2:v=0:a=1[a_voice]",
            ])
        else:
            filters.append(
                f"[{main_a_in}]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS[a_voice]"
            )
        current_a = "[a_voice]"

        if bgm_path:
            inputs.extend(["-stream_loop", "-1", "-i", str(bgm_path)])
            bgm_idx = next_idx
            next_idx += 1
            filters.append(
                f"[{bgm_idx}:a]aresample=48000,aformat=channel_layouts=stereo,volume={bgm_db}dB[a_bgm]"
            )
            filters.append(f"{current_a}[a_bgm]amix=inputs=2:duration=first:normalize=0[a_out]")
        else:
            filters.append(f"{current_a}anull[a_out]")

        run(
            [
                "ffmpeg", "-y", *inputs,
                "-filter_complex", ";".join(filters),
                "-map", "[v_out]", "-map", "[a_out]",
                "-c:v", "libx264", "-profile:v", "high", "-pix_fmt", "yuv420p",
                "-crf", "15" if is_2k else "16", "-preset", "slow",
                "-c:a", "aac", "-b:a", "256k",
                str(final_output),
            ],
            cwd=tmp_dir,
        )

    thumb_vf = (
        "scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,"
        "crop=1080:1920,setsar=1,format=yuvj420p"
    )
    if thumbnail_image:
        run([
            "ffmpeg", "-y", "-i", str(thumbnail_image),
            "-frames:v", "1", "-vf", thumb_vf,
            "-f", "image2", "-q:v", "2", str(thumb_path),
        ])
    elif hook_image and not thumbnail_at:
        run([
            "ffmpeg", "-y", "-i", str(hook_image),
            "-frames:v", "1", "-vf", thumb_vf,
            "-f", "image2", "-q:v", "2", str(thumb_path),
        ])
    else:
        run([
            "ffmpeg", "-y", "-ss", f"{thumb_ts:.2f}", "-i", str(video_path),
            "-frames:v", "1", "-vf", thumb_vf,
            "-f", "image2", "-q:v", "2", str(thumb_path),
        ])

    log_line(f"Done -> {final_output}\nThumbnail -> {thumb_path}")
    return final_output


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Render a framed 9:16 YouTube Short with background, top captions, and still-image intro."
    )
    parser.add_argument("video", type=Path, help="Path to source video file")
    parser.add_argument("captions", type=Path, help="Path to .srt caption file")
    parser.add_argument("range", type=str, help="Timestamp range (e.g. '23:18-24:11')")
    parser.add_argument("-p", "--project", type=str, default=None, help="Project folder slug (outputs to project/output/)")
    parser.add_argument("-o", "--output", type=Path, default=None, help="Output filename or path")
    parser.add_argument("--hook-text", type=str, default=None, help="Opening caption over the still intro")
    parser.add_argument("--hook-at", type=str, default=None, help="Timestamp in source for the still frame")
    parser.add_argument("--hook-image", type=Path, default=None, help="Custom still image for intro/thumbnail")
    parser.add_argument("--quality", choices=["1080p", "2k"], default="1080p")

    parser.add_argument("--bg-mode", choices=["blur", "solid", "image"], default="blur")
    parser.add_argument("--bg-image", type=Path, default=None)
    parser.add_argument("--bg-color", type=str, default="#0B0F19")
    parser.add_argument("--video-scale", type=float, default=100.0, help="Video width scale percentage inside 9:16 frame (50-200)")
    parser.add_argument("--video-offset-x", type=float, default=0.0, help="Horizontal offset percentage inside 9:16 frame (-35 to +35)")
    parser.add_argument("--video-offset-y", type=float, default=0.0, help="Vertical offset percentage inside 9:16 frame (-35 to +35)")
    parser.add_argument("--bg-blur", type=int, default=24, help="Background blur radius (0-60)")
    parser.add_argument("--bg-brightness", type=float, default=None, help="Background brightness %% (-50 to +30)")
    parser.add_argument("--bg-saturation", type=float, default=None, help="Background saturation %% (0 to 200)")
    parser.add_argument("--font", type=str, default="Helvetica Neue")
    parser.add_argument("--font-size", type=int, default=18)
    parser.add_argument("--caption-margin-top", type=int, default=120)
    parser.add_argument("--font-weight", choices=["normal", "bold", "black"], default="bold")
    parser.add_argument("--italic", action="store_true", default=False)
    parser.add_argument("--text-case", choices=["normal", "uppercase", "lowercase"], default="normal")
    parser.add_argument("--text-color", type=str, default="#FFFFFF")
    parser.add_argument("--outline-color", type=str, default="#000000")
    parser.add_argument("--outline-width", type=float, default=3.0)
    parser.add_argument("--caption-bg-style", choices=["none", "shadow", "box"], default="box")
    parser.add_argument("--caption-bg-color", type=str, default="#000000")
    parser.add_argument("--caption-bg-opacity", type=float, default=0.65)
    parser.add_argument("--letter-spacing", type=int, default=0)
    parser.add_argument("--caption-align", type=int, choices=range(1, 10), default=8)
    parser.add_argument("--caption-margin-x", type=int, default=48)
    parser.add_argument("--hook-pos", choices=["auto", "top", "center", "bottom"], default="center")
    parser.add_argument(
        "--hook-style-json",
        type=str,
        default=None,
        help="Optional JSON dict overriding 0-3s hook caption styling independently from subtitles",
    )
    parser.add_argument("--no-hook-caption", action="store_true", default=False, help="Omit opening hook caption")
    parser.add_argument("--permanent-hook-caption", action="store_true", default=False, help="Keep opening hook caption visible for the full video duration")
    parser.add_argument("--no-intro-delay", action="store_true", default=False, help="Start clip immediately at 0:00 with no still intro or riser/hit")
    parser.add_argument("--intro-duration", type=float, default=None, help="Custom still-image intro duration in seconds (0-10)")
    parser.add_argument("--no-intro-sound", action="store_true", default=False, help="Mute riser and bass hit SFX during the intro delay")
    parser.add_argument("--intro-riser-vol", type=float, default=100.0, help="Intro riser SFX volume percentage (0-200)")
    parser.add_argument("--intro-hit-vol", type=float, default=100.0, help="Intro bass hit SFX volume percentage (0-200)")
    parser.add_argument("--no-caption-on-intro", action="store_true", default=False, help="Hide caption during the intro")
    parser.add_argument("--caption-on-clip", action="store_true", default=False, help="Show caption during the main clip video")
    parser.add_argument("--caption-start", type=float, default=None, help="Custom caption start time in seconds")
    parser.add_argument("--caption-end", type=float, default=None, help="Custom caption end time in seconds")
    parser.add_argument("--subtitle-offset", type=float, default=0.0, help="Dialogue subtitle timing offset in seconds (-10 to +10)")
    parser.add_argument("--no-subtitles", action="store_true", default=False, help="Omit dialogue subtitles")
    parser.add_argument("--thumbnail-image", type=Path, default=None, help="Approved thumbnail image to normalize to 1080x1920 JPEG")
    parser.add_argument("--thumbnail-at", type=str, default=None, help="Timestamp in source for companion 1080x1920 JPEG thumbnail")

    parser.add_argument("--logo", type=Path, default=None)
    parser.add_argument(
        "--logo-pos",
        choices=["bottom-center", "bottom-left", "top-right", "top-left", "top-center"],
        default="bottom-center",
    )
    parser.add_argument("--logo-x", type=float, default=None, help="Custom logo horizontal center position (0-100%%)")
    parser.add_argument("--logo-y", type=float, default=None, help="Custom logo vertical center position (0-100%%)")
    parser.add_argument("--logo-width", type=int, default=260)
    parser.add_argument("--logo-opacity", type=float, default=0.95)
    parser.add_argument("--overlay", action="append", default=[])
    parser.add_argument("--bgm", type=Path, default=None)
    parser.add_argument("--bgm-db", type=float, default=-21.0)

    args = parser.parse_args()

    try:
        parsed_overlays = [parse_overlay_spec(spec) for spec in args.overlay]
        parsed_hook_style = None
        if args.hook_style_json:
            loaded = json.loads(args.hook_style_json)
            if not isinstance(loaded, dict):
                raise ValueError("--hook-style-json must be a JSON object.")
            parsed_hook_style = loaded
        build_short(
            video_path=args.video.expanduser().resolve(),
            srt_path=args.captions.expanduser().resolve(),
            timestamp_range=args.range,
            project=args.project,
            output_path=args.output,
            hook_text=args.hook_text,
            hook_at=args.hook_at,
            hook_image=args.hook_image.expanduser().resolve() if args.hook_image else None,
            bg_mode=args.bg_mode,
            bg_image=args.bg_image.expanduser().resolve() if args.bg_image else None,
            bg_color=args.bg_color,
            video_scale=args.video_scale,
            video_offset_x=args.video_offset_x,
            video_offset_y=args.video_offset_y,
            bg_blur=args.bg_blur,
            bg_brightness=args.bg_brightness,
            bg_saturation=args.bg_saturation,
            font_name=args.font,
            font_size=args.font_size,
            caption_margin_top=args.caption_margin_top,
            font_weight=args.font_weight,
            font_italic=args.italic,
            text_case=args.text_case,
            text_color=args.text_color,
            outline_color=args.outline_color,
            outline_width=args.outline_width,
            caption_bg_style=args.caption_bg_style,
            caption_bg_color=args.caption_bg_color,
            caption_bg_opacity=args.caption_bg_opacity,
            letter_spacing=args.letter_spacing,
            caption_alignment=args.caption_align,
            caption_margin_x=args.caption_margin_x,
            hook_position=args.hook_pos,
            hook_style=parsed_hook_style,
            logo_path=args.logo.expanduser().resolve() if args.logo else None,
            logo_pos=args.logo_pos,
            logo_x=args.logo_x,
            logo_y=args.logo_y,
            logo_width=args.logo_width,
            logo_opacity=args.logo_opacity,
            overlays=parsed_overlays,
            bgm_path=args.bgm.expanduser().resolve() if args.bgm else None,
            bgm_db=args.bgm_db,
            quality=args.quality,
            show_hook_caption=not args.no_hook_caption,
            show_subtitles=not args.no_subtitles,
            permanent_hook_caption=args.permanent_hook_caption,
            intro_delay_enabled=not args.no_intro_delay,
            intro_duration=args.intro_duration,
            intro_sound_enabled=not args.no_intro_sound,
            intro_riser_vol=args.intro_riser_vol,
            intro_hit_vol=args.intro_hit_vol,
            show_caption_on_intro=(False if args.no_caption_on_intro else None),
            show_caption_on_clip=(True if args.caption_on_clip else None),
            caption_start=args.caption_start,
            caption_end=args.caption_end,
            subtitle_offset=args.subtitle_offset,
            thumbnail_image=args.thumbnail_image.expanduser().resolve() if args.thumbnail_image else None,
            thumbnail_at=args.thumbnail_at,
        )
    except Exception as exc:
        log_line(f"Error: {exc}", error=True)
        sys.exit(1)


if __name__ == "__main__":
    main()
