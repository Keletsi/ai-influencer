"""
Sound Studio audio worker.

Runs locally with free tooling only:
  - edge-tts for narration
  - numpy-synthesised music bed
  - Pillow caption plates
  - ffmpeg for ducking, burn-in and mux

Invoked by server/sound.js as:
  py audio.py <mode> <payload.json> <out_dir> <ffmpeg_path>
Modes: tts | render. Prints one JSON object on stdout.
"""
import asyncio
import json
import os
import re
import subprocess
import sys
import wave

import numpy as np
from PIL import Image, ImageDraw, ImageFont
import edge_tts

MODE = sys.argv[1] if len(sys.argv) > 1 else "tts"
PAYLOAD_PATH = sys.argv[2] if len(sys.argv) > 2 else ""
OUT_DIR = sys.argv[3] if len(sys.argv) > 3 else "."
FFMPEG = sys.argv[4] if len(sys.argv) > 4 else "ffmpeg"
HERE = os.path.dirname(os.path.abspath(__file__))
FONT_PATH = os.path.join(HERE, "fonts", "Poppins-SemiBold.ttf")
ORANGE = (240, 135, 32)
MUSIC_SR = 24000
MAX_SECONDS = 300.0

os.makedirs(OUT_DIR, exist_ok=True)
with open(PAYLOAD_PATH, "r", encoding="utf-8") as f:
    PAYLOAD = json.load(f)


def run(cmd):
    subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)


def safe_name(value, fallback):
    name = re.sub(r"[^A-Za-z0-9_-]", "", str(value))[:40]
    return name or fallback


def wav_duration(path):
    with wave.open(path, "rb") as w:
        return w.getnframes() / float(w.getframerate())


async def synth_one(index, line, default_voice):
    text = str(line.get("text", "")).strip()
    if not text:
        return None
    voice = str(line.get("voice") or default_voice or "en-ZA-LukeNeural")
    key = safe_name(line.get("id", ""), f"line{index}")
    mp3 = os.path.join(OUT_DIR, f"clip_{index}_{key}.mp3")
    wav = os.path.join(OUT_DIR, f"clip_{index}_{key}.wav")
    await edge_tts.Communicate(text, voice, rate="+2%").save(mp3)
    run([
        FFMPEG, "-v", "error", "-y", "-i", mp3, "-ar", "48000", "-ac", "1",
        "-af",
        "silenceremove=start_periods=1:start_threshold=-50dB,"
        "areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse",
        wav,
    ])
    return {
        "id": line.get("id", key),
        "text": text,
        "voice": voice,
        "file": os.path.basename(wav),
        "start": float(line.get("start", 0) or 0),
        "duration": round(wav_duration(wav), 2),
    }


async def synth_all(lines, default_voice):
    clips = []
    for i, line in enumerate(lines):
        clip = await synth_one(i, line, default_voice)
        if clip:
            clips.append(clip)
    return clips


def make_music(duration, mood, out_path):
    """Small deterministic synth bed. No model, no network, no cost."""
    bpm_map = {
        "confident corporate": 100,
        "warm and minimal": 82,
        "bright and upbeat": 118,
        "cinematic and calm": 70,
        "driving and modern": 124,
    }
    bpm = bpm_map.get(str(mood).lower(), 100)
    beat = 60.0 / bpm
    n = int(duration * MUSIC_SR)
    t = np.arange(n) / MUSIC_SR
    rng = np.random.default_rng(7)

    def add(buf, sig, start):
        i = int(start * MUSIC_SR)
        if i < 0 or i >= n:
            return
        j = min(n, i + len(sig))
        buf[i:j] += sig[: j - i]

    def envelope(length, attack, decay):
        e = np.ones(length)
        na = min(int(attack * MUSIC_SR), length)
        nd = min(int(decay * MUSIC_SR), length)
        if na > 0:
            e[:na] = np.linspace(0, 1, na) ** 1.4
        if nd > 0:
            e[length - nd:] *= np.exp(-np.linspace(0, 3.5, nd))
        return e

    def tone(freq, length, harmonics=(1, 0.3, 0.1), attack=0.2, decay=0.6):
        size = int(length * MUSIC_SR)
        tt = np.arange(size) / MUSIC_SR
        s = np.zeros(size)
        for i, amp in enumerate(harmonics):
            s += amp * np.sin(2 * np.pi * freq * (i + 1) * tt)
        return s * envelope(size, attack, decay) * 0.16

    def kick():
        size = int(0.2 * MUSIC_SR)
        tt = np.arange(size) / MUSIC_SR
        f = 110 * np.exp(-tt * 26) + 44
        return np.sin(2 * np.pi * np.cumsum(f) / MUSIC_SR) * np.exp(-tt * 15) * 0.8

    def hat():
        size = int(0.03 * MUSIC_SR)
        x = rng.normal(0, 1, size)
        x = np.diff(np.concatenate([[0], x]))
        return x * np.exp(-np.arange(size) / (0.005 * MUSIC_SR)) * 0.08

    def clap():
        size = int(0.07 * MUSIC_SR)
        x = rng.normal(0, 1, size)
        k = 10
        x = x - np.convolve(x, np.ones(k) / k, mode="same")
        return x * np.exp(-np.arange(size) / (0.018 * MUSIC_SR)) * 0.12

    pad = np.zeros(n)
    bass = np.zeros(n)
    drums = np.zeros(n)
    chords = [
        (130.81, [261.63, 329.63, 392.00]),
        (98.00, [196.00, 246.94, 293.66]),
        (110.00, [220.00, 261.63, 329.63]),
        (87.31, [174.61, 220.00, 261.63]),
    ]
    chord_len = beat * 8
    for i in range(int(duration / chord_len) + 1):
        root, notes = chords[i % len(chords)]
        st = i * chord_len
        for f in notes:
            add(pad, tone(f, chord_len, (1, 0.22, 0.07), 0.5, 0.9), st)
        for b in range(int(chord_len / beat)):
            if b % 4 in (0, 2):
                add(bass, tone(root, beat * 1.5, (1, 0.35), 0.02, 1.0), st + b * beat)
    for b in range(int(duration / beat)):
        bt = b * beat
        if b % 4 == 0:
            add(drums, kick(), bt)
            add(drums, kick(), bt + 2 * beat)
        if b % 4 in (1, 3):
            add(drums, clap(), bt)
        add(drums, hat(), bt + beat / 2)

    # sidechain on the kick pattern
    sc = np.ones(n)
    for b in range(0, int(duration / beat), 2):
        i = int(b * beat * MUSIC_SR)
        size = int(0.28 * MUSIC_SR)
        if i + size < n:
            sc[i:i + size] *= np.linspace(0.55, 1, size) ** 2
    pad *= sc
    bass *= sc

    mix = pad * 0.55 + bass * 0.55 + drums * 0.7
    mix = np.convolve(mix, np.ones(3) / 3, mode="same")
    fi = min(int(0.8 * MUSIC_SR), n)
    fo = min(int(1.8 * MUSIC_SR), n)
    if fi > 0:
        mix[:fi] *= np.linspace(0, 1, fi)
    if fo > 0:
        mix[n - fo:] *= np.linspace(1, 0, fo) ** 1.4
    rms = float(np.sqrt((mix ** 2).mean())) or 1.0
    mix = np.clip(mix / rms * 0.1, -1, 1)  # -20 dBFS RMS

    right = mix.copy()
    d = int(0.01 * MUSIC_SR)
    if d > 0:
        right[d:] = mix[:-d] * 0.35 + mix[d:] * 0.65
    stereo = np.stack([mix, right], axis=1)
    with wave.open(out_path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(MUSIC_SR)
        w.writeframes((stereo * 32767).astype(np.int16).tobytes())
    return out_path


def wrap_lines(text, draw, font, max_width):
    words = str(text or "").split()
    lines, current = [], ""
    for word in words:
        candidate = f"{current} {word}".strip()
        if draw.textlength(candidate, font=font) <= max_width or not current:
            current = candidate
        else:
            lines.append(current)
            current = word
        if len(lines) == 2:
            break
    if current and len(lines) < 2:
        lines.append(current)
    if not lines:
        lines = [""]
    if len(lines) == 2 and len(" ".join(words).split()) > len(lines[0].split()) + len(lines[1].split()):
        lines[1] = lines[1] + " …"
    return lines


def make_caption(text, out_path):
    im = Image.new("RGBA", (1080, 1920), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    x0, x1, y0, y1 = 70, 1010, 1290, 1510
    d.rounded_rectangle([x0, y0, x1, y1], radius=18, fill=(15, 15, 18, 255))
    d.rounded_rectangle([x0, y1 - 12, x1, y1], radius=6, fill=(*ORANGE, 255))

    size = 62
    while size > 32:
        font = ImageFont.truetype(FONT_PATH, size)
        lines = wrap_lines(text, d, font, (x1 - x0) - 80)
        lh = int(size * 1.24)
        if max(d.textlength(line, font=font) for line in lines) <= (x1 - x0) - 80 and lh * len(lines) <= (y1 - y0) - 60:
            break
        size -= 2
    font = ImageFont.truetype(FONT_PATH, size)
    lines = wrap_lines(text, d, font, (x1 - x0) - 80)
    lh = int(size * 1.24)
    total = lh * len(lines)
    cy = (y0 + y1) // 2 - total // 2
    for i, line in enumerate(lines):
        width = d.textlength(line, font=font)
        d.text(((x0 + x1 - width) / 2, cy + i * lh - size * 0.12), line, font=font, fill=(255, 255, 255, 255))
    im.save(out_path)
    return out_path


def do_tts():
    lines = PAYLOAD.get("lines") or []
    clips = asyncio.run(synth_all(lines, PAYLOAD.get("voice", "en-ZA-LukeNeural")))
    for clip in clips:
        clip.pop("text", None)
        clip.pop("voice", None)
    print(json.dumps({"clips": clips}))


def do_render():
    duration = min(float(PAYLOAD.get("duration", 10) or 10), MAX_SECONDS)
    video_path = str(PAYLOAD.get("videoPath", ""))
    if not video_path or not os.path.exists(video_path):
        raise RuntimeError("Uploaded video could not be found on the server")

    beats = PAYLOAD.get("beats") or []
    voice = str(PAYLOAD.get("voice", "en-ZA-LukeNeural"))
    mood = str(PAYLOAD.get("musicMood", "confident corporate"))

    vo_lines = [
        {
            "id": f"b{i + 1}",
            "text": b.get("voText", ""),
            "voice": voice,
            "start": float(b.get("start", 0) or 0),
        }
        for i, b in enumerate(beats)
        if str(b.get("voText", "")).strip()
    ]
    clips = asyncio.run(synth_all(vo_lines, voice))
    music_path = os.path.join(OUT_DIR, "music.wav")
    make_music(duration, mood, music_path)

    cap_paths = []
    for i, b in enumerate(beats):
        cap = os.path.join(OUT_DIR, f"cap_{i}.png")
        make_caption(b.get("caption", ""), cap)
        cap_paths.append(cap)

    cmd = [FFMPEG, "-y", "-v", "error", "-i", video_path, "-i", music_path]
    for clip in clips:
        cmd += ["-i", os.path.join(OUT_DIR, clip["file"])]
    cap_start_index = 2 + len(clips)
    for cap in cap_paths:
        cmd += ["-loop", "1", "-i", cap]

    fg = [f"[0:v]scale=1080:1920:flags=lanczos,fps=30,setsar=1,format=rgba[v0]"]
    prev = "v0"
    overlay_count = 0
    for i, b in enumerate(beats):
        start = max(0.0, float(b.get("start", 0) or 0))
        end = min(duration, float(b.get("end", start + 3) or start + 3))
        if end <= start:
            continue
        out = f"v{overlay_count + 1}"
        fg.append(
            f"[{prev}][{cap_start_index + i}:v]overlay=0:0:"
            f"enable='between(t,{start:.2f},{end:.2f})'[{out}]"
        )
        prev = out
        overlay_count += 1
    fg.append(f"[{prev}]format=yuv420p[vout]")

    fg.append(
        f"[1:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,"
        f"atrim=0:{duration:.2f}[mus]"
    )
    for i, clip in enumerate(clips):
        ms = int(round(clip["start"] * 1000))
        fg.append(
            f"[{2 + i}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,"
            f"adelay={ms}|{ms}[a{i}]"
        )
    if clips:
        mixed = "".join(f"[a{i}]" for i in range(len(clips)))
        fg.append(f"{mixed}amix=inputs={len(clips)}:normalize=0,asplit=2[vo][sc]")
        fg.append("[mus][sc]sidechaincompress=threshold=0.02:ratio=8:attack=6:release=420[duck]")
        fg.append("[duck][vo]amix=inputs=2:normalize=0[pre]")
    else:
        fg.append("[mus]anull[pre]")
    fg.append(
        f"[pre]apad,atrim=0:{duration:.2f},"
        f"loudnorm=I=-14:TP=-1.5:LRA=11[aout]"
    )

    final_path = os.path.join(OUT_DIR, "final.mp4")
    cmd += [
        "-filter_complex", ";".join(fg),
        "-map", "[vout]", "-map", "[aout]",
        "-c:v", "libx264", "-crf", "18", "-preset", "medium",
        "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
        "-shortest", final_path,
    ]
    run(cmd)
    print(json.dumps({"file": os.path.basename(final_path), "duration": round(duration, 2)}))


if __name__ == "__main__":
    if MODE == "tts":
        do_tts()
    elif MODE == "render":
        do_render()
    else:
        raise SystemExit(f"Unknown mode: {MODE}")
