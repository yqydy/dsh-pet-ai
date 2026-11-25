"""AI-video route: plan -> import/key/normalise/encode -> verify -> complete pack.
Raw source videos and intermediates stay under ignored video/ and build/.
The existing procedural build_assets.py route remains available independently.
"""
import argparse
import datetime
import hashlib
import json
import re
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path
import numpy as np
from PIL import Image
import spec
from media_tools import find_ffmpeg

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "build" / "video" / "chibi-v2"
OUTPUT = WORK / "step04"
FPS = 24
SIZE = (640, 360)
SOURCE_SIZE = (1280, 720)
SOURCE_PIVOT_X = 640
SOURCE_STANDING_FEET = 612
SOURCE_DRAG_FEET = 590
SOURCE_CHARACTER_HEIGHT = 468
UPSTREAM_SCALE = (900.0 / SOURCE_CHARACTER_HEIGHT) * (360.0 / 1215)
SOURCE_SCALE = 0.49
FRAMINGS = {
    "upstream": (UPSTREAM_SCALE, 320 - SOURCE_PIVOT_X * UPSTREAM_SCALE,
                 1115 * (360.0 / 1215) - SOURCE_STANDING_FEET * UPSTREAM_SCALE),
    "source": (SOURCE_SCALE, (SIZE[0] - SOURCE_SIZE[0] * SOURCE_SCALE) / 2,
               (SIZE[1] - SOURCE_SIZE[1] * SOURCE_SCALE) / 2),
}
DRAG = "被鼠标拖拽悬空反馈"
IDS = [c["id"] for c in spec.CHARACTERS]
NAMES = [a[0] for a in spec.ANIMATIONS]

def save_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()

def output_path(cid, action, output_root=OUTPUT):
    return Path(output_root) / cid / (action + ".webm")

def video_info(path, ffmpeg):
    result = subprocess.run([ffmpeg, "-hide_banner", "-i", str(path)], capture_output=True)
    text = result.stderr.decode("utf-8", errors="replace")
    stream = re.search(r"Video:\s*([^,\s]+)[^\n]*", text)
    if not stream:
        raise ValueError("No video stream: " + str(path))
    dimensions = re.search(r"(?<!\d)(\d{2,5})x(\d{2,5})(?!\d)", stream.group(0))
    frame_rate = re.search(r"(\d+(?:\.\d+)?)\s*fps", stream.group(0))
    return {
        "codec": stream.group(1),
        "width": int(dimensions.group(1)) if dimensions else None,
        "height": int(dimensions.group(2)) if dimensions else None,
        "fps": float(frame_rate.group(1)) if frame_rate else None,
        "audio": bool(re.search(r"Stream #[^\n]*Audio:", text)),
        "alpha_tag": bool(re.search(r"alpha_mode\s*:\s*1", text, re.I)),
    }

def exact_read(stream, count):
    parts = []
    left = count
    while left:
        part = stream.read(left)
        if not part:
            if left != count:
                raise ValueError("Truncated raw video frame")
            return b""
        parts.append(part)
        left -= len(part)
    return b"".join(parts)

def frames(path, ffmpeg, size, fit_source=False):
    info = video_info(path, ffmpeg)
    decoder = ["-c:v", "libvpx-vp9"] if info["codec"] == "vp9" else []
    command = [ffmpeg, "-hide_banner", "-loglevel", "error"] + decoder + ["-i", str(path)]
    if fit_source:
        ratio = info["width"] / float(info["height"])
        if abs(ratio - 16.0 / 9) > 0.02:
            raise ValueError("Source must be 16:9; crop deliberately before importing")
        command += ["-vf", "fps=24,scale=1280:720"]
    command += ["-an", "-f", "rawvideo", "-pix_fmt", "rgba", "-"]
    with tempfile.TemporaryFile() as errors:
        process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=errors)
        try:
            while True:
                raw = exact_read(process.stdout, size[0] * size[1] * 4)
                if not raw:
                    break
                yield np.frombuffer(raw, dtype=np.uint8).reshape((size[1], size[0], 4)).copy()
            code = process.wait()
            if code:
                errors.seek(0)
                raise RuntimeError(errors.read().decode("utf-8", errors="replace")[-3000:])
        finally:
            process.stdout.close()
            if process.poll() is None:
                process.terminate()
                process.wait()

def key_green(rgba):
    """Soft green-excess matte. Use alpha input for green costume details."""
    rgb = rgba[:, :, :3].astype(np.float32)
    excess = (rgb[:, :, 1] - np.maximum(rgb[:, :, 0], rgb[:, :, 2])) / 255.0
    opacity = 1.0 - np.clip((excess - 0.08) / 0.30, 0, 1)
    result = rgba.copy()
    result[:, :, 3] = np.round(rgba[:, :, 3].astype(np.float32) * opacity).astype(np.uint8)
    edge = (opacity > 0) & (opacity < 1)
    result[:, :, 1][edge] = np.minimum(rgb[:, :, 1][edge], np.maximum(rgb[:, :, 0], rgb[:, :, 2])[edge]).astype(np.uint8)
    result[:, :, :3][result[:, :, 3] == 0] = 0
    return result

def bounds(rgba, threshold=24):
    yy, xx = np.nonzero(rgba[:, :, 3] > threshold)
    if not len(xx):
        raise ValueError("Empty frame after background removal")
    return np.array([xx.min(), yy.min(), xx.max() + 1, yy.max() + 1], dtype=float)

def normalise(rgba, framing="upstream"):
    # Use one transform for the whole library so movement and pose transitions
    # retain their original direction and scale.
    scale, tx, ty = FRAMINGS[framing]
    box = bounds(rgba)
    projected = box * scale + np.array([tx, ty, tx, ty])
    if projected[0] < 1 or projected[1] < 1 or projected[2] > 639 or projected[3] > 359:
        raise ValueError("Action exceeds final canvas; regenerate with more source safety margin")
    return Image.fromarray(rgba, "RGBA").transform(
        SIZE, Image.AFFINE, (1 / scale, 0, -tx / scale, 0, 1 / scale, -ty / scale), Image.BICUBIC)

def endpoint_difference(first, last):
    union = (first[:, :, 3] > 24) | (last[:, :, 3] > 24)
    if not union.any():
        return 1.0
    a = first.astype(np.float32) / 255
    b = last.astype(np.float32) / 255
    a[:, :, :3] *= a[:, :, 3:4]
    b[:, :, :3] *= b[:, :, 3:4]
    return float(np.mean(np.abs(a[union] - b[union])))

def verify_video(path, ffmpeg, action, write_report=True, cid=None, framing="upstream"):
    path = Path(path)
    errors = []
    info = video_info(path, ffmpeg)
    if (info["width"], info["height"]) != SIZE:
        errors.append("Expected exactly 640x360")
    if info["codec"] != "vp9":
        errors.append("Expected VP9")
    if info["fps"] != FPS:
        errors.append("Expected 24fps")
    if info["audio"]:
        errors.append("Expected no audio stream")
    first = last = None
    count = 0
    min_transparent = 1.0
    boxes = []
    if not errors:
        for frame in frames(path, ffmpeg, SIZE):
            if first is None:
                first = frame.copy()
            last = frame.copy()
            count += 1
            try:
                box = bounds(frame)
                boxes.append(box)
                if box[0] < 1 or box[1] < 1 or box[2] > 639 or box[3] > 359:
                    errors.append("Visible content touches final frame edge")
            except ValueError:
                errors.append("Empty frame")
            fraction = float(np.mean(frame[:, :, 3] < 8))
            min_transparent = min(min_transparent, fraction)
        if min_transparent < 0.05:
            errors.append("Missing usable alpha background")
        if not 12 <= count <= 720:
            errors.append("Expected duration 0.5 to 30 seconds")
    endpoint_error = None
    if first is not None and last is not None:
        endpoint_error = endpoint_difference(first, last)
        if endpoint_error > 0.18:
            errors.append("First/last appearance discontinuity")
        first_box, last_box = bounds(first), bounds(last)
        if np.max(np.abs(first_box - last_box)) > 8:
            errors.append("First/last position or scale differs")
        scale, _, ty = FRAMINGS[framing]
        source_feet = SOURCE_DRAG_FEET if action == DRAG else SOURCE_STANDING_FEET
        expected_feet = source_feet * scale + ty
        for frame in (first, last):
            if abs(shoe_anchor(frame) - 320) > 9:
                errors.append('First/last horizontal shoe anchor differs from S/H')
        source_height = SOURCE_CHARACTER_HEIGHT
        if action == DRAG and cid in IDS:
            manifest = json.loads((ROOT / "reference/chibi-v2/manifest.json").read_text(encoding="utf-8"))
            source_height = manifest["characters"][cid]["drag_source_height"]
        expected_height = source_height * scale
        for name, box in (("first", first_box), ("last", last_box)):
            if abs(box[3] - expected_feet) > 9:
                errors.append(name + " frame is not at S/H baseline")
            if abs((box[3] - box[1]) - expected_height) > 14:
                errors.append(name + " frame does not retain canonical character height")
    report = {
        "status": "pass" if not errors else "fail", "errors": sorted(set(errors)),
        "file": str(path), "sha256": digest(path), "info": info, "frames": count,
        "min_transparent_fraction": min_transparent, "endpoint_error": endpoint_error, "framing": framing,
        "human_review_required": ["identity and anatomy", "all three view transitions",
                                  "edge halos on black/white backgrounds", "timing and motion seam"]
    }
    if first is not None:
        for label, frame in (("first", first), ("last", last)):
            for bg_name, colour in (("black", (0, 0, 0, 255)), ("white", (255, 255, 255, 255))):
                bg = Image.new("RGBA", SIZE, colour)
                bg.alpha_composite(Image.fromarray(frame, "RGBA"))
                target = path.parent / "review" / (path.stem + "-" + label + "-" + bg_name + ".png")
                target.parent.mkdir(parents=True, exist_ok=True)
                bg.convert("RGB").save(target)
    if write_report:
        save_json(path.with_suffix(".report.json"), report)
    return report

def shoe_anchor(frame):
    yy, xx = np.nonzero(frame[:, :, 3] > 32)
    band = yy >= yy.max() - 8
    return (xx[band].min() + xx[band].max()) / 2.0


def mix_alpha(first, last, weight):
    a = first.astype(np.float32) / 255
    b = last.astype(np.float32) / 255
    alpha = a[:, :, 3:4] * (1 - weight) + b[:, :, 3:4] * weight
    premultiplied = (a[:, :, :3] * a[:, :, 3:4] * (1 - weight) +
                     b[:, :, :3] * b[:, :, 3:4] * weight)
    rgb = np.divide(premultiplied, alpha, out=np.zeros_like(premultiplied), where=alpha > 0)
    return np.rint(np.concatenate((rgb, alpha), axis=2) * 255).astype(np.uint8)


def encode_rgba(images, target, ffmpeg):
    command = [
        ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
        "-f", "rawvideo", "-pix_fmt", "rgba", "-s", "640x360", "-r", "24", "-i", "-",
        "-an", "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0",
        "-b:v", "0", "-crf", "28", "-threads", "2", "-row-mt", "1",
        "-metadata:s:v:0", "alpha_mode=1", str(target),
    ]
    with tempfile.TemporaryFile() as errors:
        encoder = subprocess.Popen(command, stdin=subprocess.PIPE, stderr=errors)
        count = 0
        try:
            for image in images:
                encoder.stdin.write(image.tobytes())
                count += 1
            encoder.stdin.close()
            if encoder.wait() or not count:
                errors.seek(0)
                raise RuntimeError("Encoder failed: " + errors.read().decode("utf-8", errors="replace")[-2500:])
        except Exception:
            if not encoder.stdin.closed:
                encoder.stdin.close()
            if encoder.poll() is None:
                encoder.terminate()
                encoder.wait()
            if target.exists():
                target.unlink()
            raise


def repair_video(cid, action, ffmpeg, output_root=OUTPUT, framing="source", neutral_ends=False):
    """Align an existing decode to the character pivot and close the action."""
    from collections import deque

    target = output_path(cid, action, output_root)
    rejected = target.with_name(target.stem + ".rejected.webm")
    if not rejected.is_file():
        raise ValueError("No rejected conversion for " + cid + "/" + action)
    source_report = json.loads(rejected.with_suffix(".report.json").read_text(encoding="utf-8"))
    decode = frames(rejected, ffmpeg, SIZE)
    first = next(decode)
    first_box = bounds(first)
    scale, _, ty = FRAMINGS[framing]
    feet = (SOURCE_DRAG_FEET if action == DRAG else SOURCE_STANDING_FEET) * scale + ty
    pivot = shoe_anchor(first)

    # Reserve the same margin for all frames. A few jumping clips use the
    # complete source height, so a simple translation would cut the character.
    extent = first_box.copy()
    try:
        for frame in decode:
            current = bounds(frame)
            extent[:2] = np.minimum(extent[:2], current[:2])
            extent[2:] = np.maximum(extent[2:], current[2:])
    finally:
        decode.close()
    distances = [pivot - extent[0], first_box[3] - extent[1], extent[2] - pivot, extent[3] - first_box[3]]
    room = [317, feet - 3, 317, SIZE[1] - 3 - feet]
    factor = min([1.0] + [available / used for available, used in zip(room, distances) if used > 0])
    if factor <= 0:
        raise ValueError("Invalid bounds for pivot repair")
    dx = 320 - pivot * factor
    dy = feet - first_box[3] * factor

    def position(frame):
        return np.asarray(Image.fromarray(frame, "RGBA").transform(
            SIZE, Image.AFFINE, (1 / factor, 0, -dx / factor, 0, 1 / factor, -dy / factor), Image.BICUBIC))

    decode = frames(rejected, ffmpeg, SIZE)
    first = next(decode)
    temp = target.with_name(target.stem + ".repairing.webm")

    def repaired_images():
        source_start = position(first)
        start = source_start
        if neutral_ends:
            neutral = frames(output_path(cid, "待机呼吸", output_root), ffmpeg, SIZE)
            try:
                start = next(neutral)
            finally:
                neutral.close()
        opening = bounds(start)
        yield start
        if neutral_ends:
            for index in range(1, 7):
                yield mix_alpha(start, source_start, index / 6)
        tail = deque()
        for frame in decode:
            tail.append(position(frame))
            if len(tail) > 44:
                yield tail.popleft()
        if not tail:
            return
        for index in range(len(tail) - 1, -1, -1):
            candidate = tail[index]
            if (np.max(np.abs(bounds(candidate) - opening)) <= 6 and
                    endpoint_difference(start, candidate) <= 0.12):
                yield from list(tail)[:index + 1]
                yield start
                return
        yield from tail
        for index in range(1, 11):
            yield mix_alpha(tail[-1], start, index / 10)

    try:
        encode_rgba(repaired_images(), temp, ffmpeg)
    finally:
        decode.close()
    report = verify_video(temp, ffmpeg, action, write_report=False, cid=cid, framing=framing)
    if report["status"] != "pass":
        temp.unlink()
        return report
    temp.replace(target)
    report["file"] = str(target)
    report["source"] = source_report.get("source")
    report["repair"] = {"translation": [dx, dy], "scale": factor, "loop_closure": True, "neutral_ends": neutral_ends}
    save_json(target.with_suffix(".report.json"), report)
    return report


def import_video(source, cid, action, ffmpeg, background="green", output_root=OUTPUT, framing="upstream"):
    source = Path(source)
    target = output_path(cid, action, output_root)
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_name(target.stem + ".processing.webm")
    def prepared():
        for rgba in frames(source, ffmpeg, SOURCE_SIZE, fit_source=True):
            yield normalise(key_green(rgba) if background == "green" else rgba, framing)
    encode_rgba(prepared(), temp, ffmpeg)
    report = verify_video(temp, ffmpeg, action, cid=cid, framing=framing)
    if report['status'] == 'pass':
        temp.replace(target)
    else:
        rejected = target.with_name(target.stem + '.rejected.webm')
        temp.replace(rejected)
        target = rejected
    report['file'] = str(target)
    report["source"] = {"path": str(source), "sha256": digest(source), "background": background}
    report["stages"] = ["decode/fps/size", "chroma-key or preserve alpha", "fixed anchor normalisation", "VP9-alpha encode", "decode and verify"]
    save_json(target.with_suffix(".report.json"), report)
    return report

def find_source(cid, action):
    for ext in (".mp4", ".mov", ".webm"):
        path = ROOT / "video" / "chibi-v2" / cid / (action + ext)
        if path.exists():
            return path
    return None

def plan():
    entries = []
    for char in spec.CHARACTERS:
        for action in NAMES:
            source = find_source(char["id"], action)
            target = output_path(char["id"], action)
            entries.append({
                "character": char["id"], "action": action,
                "expected_source": "video/chibi-v2/" + char["id"] + "/" + action + ".mp4",
                "source_exists": bool(source), "output_exists": target.exists(),
                "reference": "reference/chibi-v2/firstframes/" + char["id"] + ("-drag.png" if action == DRAG else ".png")
            })
    return {"expected": 136, "sources_present": sum(e["source_exists"] for e in entries), "entries": entries}

def pack(ffmpeg, write_plugin=False, output_root=OUTPUT, character=None, framing="upstream"):
    characters = [char for char in spec.CHARACTERS if character is None or char["id"] == character]
    if not characters:
        raise ValueError("Unknown character: " + str(character))
    # Recheck every selected file; reports alone are insufficient if the video changed.
    selected = [(char["id"], name) for char in characters for name in NAMES]
    missing = [str(output_path(cid, name, output_root)) for cid, name in selected
               if not output_path(cid, name, output_root).is_file()]
    if missing:
        raise ValueError("Incomplete set: missing %d/%d videos. First missing: %s" % (
            len(missing), len(selected), missing[0]))
    for cid, name in selected:
        report = verify_video(output_path(cid, name, output_root), ffmpeg, name, cid=cid, framing=framing)
        if report["status"] != "pass":
            raise ValueError("Verification failed: " + cid + "/" + name + ": " + "; ".join(report["errors"]))
    staged = WORK / "plugin" / "packs"
    staged.mkdir(parents=True, exist_ok=True)
    for char in characters:
        prefix, cid = char["prefix"], char["id"]
        cfg = ROOT / "plugin" / "packs" / (prefix + "-config.json")
        shutil.copyfile(cfg, staged / cfg.name)
        destination = staged / (prefix + "-animation")
        destination.mkdir(exist_ok=True)
        for name in NAMES:
            shutil.copyfile(output_path(cid, name, output_root), destination / (name + ".webm"))
    if write_plugin:
        package_path = ROOT / "plugin" / "package.json"
        package = json.loads(package_path.read_text(encoding="utf-8"))
        parts = package["version"].split(".")
        if len(parts) != 3 or not all(part.isdigit() for part in parts):
            raise ValueError("Update plugin version manually before replacing non-semver package")
        stamp = datetime.datetime.utcnow().strftime("%Y%m%d-%H%M%S-%f")
        backup = WORK / "backups" / ("plugin-" + stamp + ".zip")
        backup.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(str(backup), "w", zipfile.ZIP_DEFLATED) as archive:
            for path in (ROOT / "plugin" / "packs").rglob("*"):
                if path.is_file():
                    archive.write(str(path), str(path.relative_to(ROOT / "plugin")))
            archive.write(str(package_path), "package.json")
            geometry_path = ROOT / "plugin" / "desktop" / "geometry.json"
            archive.write(str(geometry_path), "desktop/geometry.json")
        geometry = json.loads(geometry_path.read_text(encoding="utf-8"))
        for char in characters:
            idle = frames(output_path(char["id"], "待机呼吸", output_root), ffmpeg, SIZE)
            try:
                geometry["roles"][char["id"]] = bounds(next(idle), threshold=128).astype(int).tolist()
            finally:
                idle.close()
        for char in characters:
            destination = ROOT / "plugin" / "packs" / (char["prefix"] + "-animation")
            destination.mkdir(exist_ok=True)
            for name in NAMES:
                shutil.copyfile(staged / destination.name / (name + ".webm"), destination / (name + ".webm"))
        save_json(geometry_path, geometry)
        package["version"] = ".".join(parts[:2] + [str(int(parts[2]) + 1)])
        save_json(package_path, package)
    return staged

def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ffmpeg")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("plan")
    imp = sub.add_parser("import")
    imp.add_argument("--character", choices=IDS, required=True)
    imp.add_argument("--action", choices=NAMES, help="Omit to import all actions for this character.")
    imp.add_argument("--input", type=Path)
    imp.add_argument("--background", choices=("green", "alpha"), default="green")
    repair = sub.add_parser("repair")
    repair.add_argument("--character", choices=IDS, required=True)
    repair.add_argument("--action", choices=NAMES, required=True)
    repair.add_argument("--neutral-ends", action="store_true")
    check = sub.add_parser("verify")
    check.add_argument("--character", choices=IDS, required=True)
    check.add_argument("--action", choices=NAMES, required=True)
    package = sub.add_parser("pack")
    package.add_argument("--write-plugin", action="store_true")
    package.add_argument("--character", choices=IDS, help="Replace only this character's verified animations.")
    for command in (imp, check, package):
        command.add_argument("--framing", choices=FRAMINGS, default="upstream",
                             help="Use source to keep the full 16:9 motion safe area.")
    args = parser.parse_args(argv)
    if args.command == "plan":
        report = plan()
        save_json(WORK / "plan.json", report)
        print("sources: %d/136; plan: %s" % (report["sources_present"], WORK / "plan.json"))
        return 0
    ffmpeg = find_ffmpeg(args.ffmpeg)
    if args.command == "pack":
        print(pack(ffmpeg, args.write_plugin, character=args.character, framing=args.framing))
        return 0
    if args.command == "repair":
        report = repair_video(args.character, args.action, ffmpeg, neutral_ends=args.neutral_ends)
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 0 if report["status"] == "pass" else 1
    if args.command == "import":
        if args.input and not args.action:
            parser.error("--input requires --action")
        actions = [args.action] if args.action else NAMES
        sources = [(name, args.input or find_source(args.character, name)) for name in actions]
        for name, source in sources:
            if not source or not source.is_file():
                raise ValueError("Source video missing for " + name + "; see video_pipeline.py plan")
        reports = [import_video(source, args.character, name, ffmpeg, args.background, framing=args.framing)
                   for name, source in sources]
        if not args.action:
            for (name, _), result in zip(sources, reports):
                print(name + ": " + result["status"] + " " + ", ".join(result["errors"]))
            return 0 if all(result["status"] == "pass" for result in reports) else 1
        report = reports[0]
    else:
        report = verify_video(output_path(args.character, args.action), ffmpeg, args.action,
                              cid=args.character, framing=args.framing)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["status"] == "pass" else 1

if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ValueError, RuntimeError, OSError) as error:
        raise SystemExit(str(error))
