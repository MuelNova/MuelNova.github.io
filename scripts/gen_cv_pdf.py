#!/usr/bin/env python3
"""Refresh the site's man-page PDF from the shared CV print model."""
import argparse
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import NamedTemporaryFile
import unicodedata
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parent.parent
LOCAL_RUNTIME = Path.home() / "Library/Application Support/kimi-desktop/daimon-share/daimon/runtime/python"

# The original, unmarked man page remains usable on a clean checkout.
STOCK_PDF_HASH = "e907f3da89b047785cc4806e8a15680ef27bbaf02d03f18bfd80ec32a163c398"
STOCK_INPUT_HASH = "ba1674998f99908be97031aa01527d2cac5ce0aac9a6577577176e84aa3a71a0"
STAMP = re.compile(rb"% zm.md/cv-v1 ([0-9a-f]{64}) ([0-9a-f]{64})\n%%EOF\s*\Z")
EOF = b"%%EOF\n"


def input_hash(model):
    # Bump the layout version here when the print style changes.
    data = json.dumps([1, model], sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return sha256(data.encode()).hexdigest()


def generated_input(data):
    """Identify our exact output, including edits that keep the original PDF stamp."""
    if sha256(data).hexdigest() == STOCK_PDF_HASH:
        return STOCK_INPUT_HASH
    stamp = STAMP.search(data, max(0, len(data) - 256))
    if stamp and sha256(data[:stamp.start()]).hexdigest().encode() == stamp[2]:
        return stamp[1].decode()
    return None


def register_fonts():
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    noto = [LOCAL_RUNTIME / "fonts", Path("/usr/share/fonts/truetype/noto")]
    if "CV_FONT_DIR" in os.environ:
        noto.insert(0, Path(os.environ["CV_FONT_DIR"]))
    pairs = [(p / "NotoSansSC-Regular.ttf", p / "NotoSansSC-Bold.ttf") for p in noto]
    pairs.append((Path("/System/Library/Fonts/STHeiti Light.ttc"), Path("/System/Library/Fonts/STHeiti Medium.ttc")))
    for regular, bold in pairs:
        if regular.is_file() and bold.is_file():
            pdfmetrics.registerFont(TTFont("CV-CJK", str(regular)))
            pdfmetrics.registerFont(TTFont("CV-CJK-Bold", str(bold)))
            return
    raise SystemExit("Set CV_FONT_DIR to the directory containing NotoSansSC-Regular.ttf and NotoSansSC-Bold.ttf.")


def mixed(text, bold=False):
    """Typeset Latin text in Courier and wide characters in the embedded CJK font."""
    from itertools import groupby

    def wide(ch):
        return unicodedata.east_asian_width(ch) in ("W", "F") or ch in "★✦·—–…「」『』《》"

    spans = []
    suffix = "-Bold" if bold else ""
    for is_wide, chars in groupby(text, wide):
        font = ("CV-CJK" if is_wide else "Courier") + suffix
        spans.append(f'<font face="{font}">{escape("".join(chars))}</font>')
    return "".join(spans)


def render(model):
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import BaseDocTemplate, Frame, PageTemplate, Paragraph, Spacer

    register_fonts()
    stream = BytesIO()
    width, height = A4
    margin = 20 * mm
    indent = 8 * mm
    body = ParagraphStyle("body", fontName="Courier", fontSize=9.2, leading=13.2, leftIndent=indent)
    head = ParagraphStyle("head", parent=body, leftIndent=0, spaceBefore=10, spaceAfter=2, keepWithNext=True)
    item = ParagraphStyle("item", parent=body, leftIndent=indent * 2, firstLineIndent=-indent)
    project = ParagraphStyle("project", parent=item, leftIndent=indent * 2 + 12 * mm,
                             firstLineIndent=-(indent + 12 * mm))

    def header_footer(canvas, doc):
        canvas.saveState()
        canvas.setFont("Courier", 8)
        top, bottom = height - 12 * mm, 12 * mm
        canvas.drawString(margin, top, model["command"])
        canvas.drawCentredString(width / 2, top, "User Commands")
        canvas.drawRightString(width - margin, top, model["command"])
        canvas.drawString(margin, bottom, "zm.md(1)")
        canvas.drawCentredString(width / 2, bottom, str(model["year"]))
        canvas.drawRightString(width - margin, bottom, model["command"])
        canvas.restoreState()

    story = [Spacer(1, 2 * mm)]
    for section in model["sections"]:
        story.append(Paragraph(mixed(section["title"], bold=True), head))
        for row in section["rows"]:
            text, detail = row["text"], row.get("detail", "")
            kind = row.get("kind")
            if kind == "project":
                story.append(Paragraph(mixed(text, bold=True) + " " + mixed(detail), project))
            else:
                prefix = "· " if kind == "item" else ""
                line = prefix + text + (" " + detail if detail else "")
                story.append(Paragraph(mixed(line), item if kind == "item" else body))

    doc = BaseDocTemplate(stream, pagesize=A4, invariant=True, title=model["author"] + " — CV (man page)",
                          author=model["author"])
    frame = Frame(margin, 18 * mm, width - 2 * margin, height - 36 * mm, id="main",
                  leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    doc.addPageTemplates([PageTemplate(id="man", frames=[frame], onPage=header_footer)])
    doc.build(story)
    return stream.getvalue()


def update(output, model, check):
    try:
        previous = output.read_bytes()
    except FileNotFoundError:
        previous = None
    fingerprint = input_hash(model)
    if previous is not None:
        old = generated_input(previous)
        if old is None:  # A separately authored attachment belongs to the user.
            return
        if old == fingerprint:
            return
    if check:
        raise SystemExit(f"Generated PDF needs an update: {output}")

    try:
        data = render(model)
    except ModuleNotFoundError as exc:
        if exc.name != "reportlab":
            raise
        fallback = LOCAL_RUNTIME / ".venv/bin/python3"
        # Compare prefixes because a venv executable may symlink to a system Python.
        if fallback.is_file() and Path(sys.prefix) != fallback.parent.parent:
            subprocess.run([str(fallback), __file__, "--model-stdin", "--output", str(output)],
                           input=json.dumps(model).encode(), check=True)
            return
        raise SystemExit("Install reportlab in your Python environment to rebuild the generated CV PDF.") from exc
    if not data.endswith(EOF):
        raise ValueError("Expected a complete ReportLab PDF.")
    body = data[:-len(EOF)]
    stamp = f"% zm.md/cv-v1 {fingerprint} {sha256(body).hexdigest()}\n".encode()
    # Serialize completely before replacing the published file. A failed render
    # leaves the last working PDF intact.
    with NamedTemporaryFile(dir=output.parent, delete=False) as tmp:
        temp_path = Path(tmp.name)
    try:
        temp_path.write_bytes(body + stamp + EOF)
        temp_path.chmod(0o644)
        # Another save may have installed a custom PDF while the renderer ran.
        if output.is_file() and generated_input(output.read_bytes()) is None:
            return
        temp_path.replace(output)
    finally:
        temp_path.unlink(missing_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-stdin", action="store_true", help="read the print model from stdin")
    parser.add_argument("--output", type=Path, default=ROOT / "public/cv.pdf")
    parser.add_argument("--check", action="store_true", help="fail on a missing or stale generated PDF")
    args = parser.parse_args()
    model = (json.load(sys.stdin) if args.model_stdin else
             json.loads(subprocess.check_output(["node", ROOT / "scripts/render-cv.mjs", "--pdf-model"])))
    update(args.output, model, args.check)
