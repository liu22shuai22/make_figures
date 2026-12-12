"""Export account manuscripts to Markdown or Word (.docx)."""
from __future__ import annotations

import io
import re
from typing import Any

from . import paper_store

_HEADING = re.compile(r'^(#{1,6})\s+(.*)$')
_UL = re.compile(r'^[-*+]\s+(.*)$')
_OL = re.compile(r'^(\d+)[.)]\s+(.*)$')
_BOLD = re.compile(r'\*\*(.+?)\*\*|__(.+?)__')
_ITALIC = re.compile(r'(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)|(?<!_)_(?!_)(.+?)(?<!_)_(?!_)')
_CODE = re.compile(r'`([^`]+)`')


def _slug_filename(title: str, paper_id: str, ext: str) -> str:
    slug = re.sub(r'[^a-zA-Z0-9\u4e00-\u9fff]+', '-', title).strip('-') or paper_id
    return f'{slug[:60]}.{ext}'


def _paper_markdown(paper: dict[str, Any]) -> str:
    body = paper['body'] or ''
    if not body.lstrip().startswith('#'):
        body = f"# {paper['title']}\n\n{body}"
    return body


def export_markdown(owner: str, paper_id: str) -> tuple[str, str]:
    paper = paper_store.get_paper(owner, paper_id)
    if not paper:
        raise ValueError('文稿不存在')
    return _slug_filename(paper['title'], paper_id, 'md'), _paper_markdown(paper)


def export_docx(owner: str, paper_id: str) -> tuple[str, bytes]:
    from docx import Document
    from docx.oxml.ns import qn
    from docx.shared import Pt

    paper = paper_store.get_paper(owner, paper_id)
    if not paper:
        raise ValueError('文稿不存在')

    doc = Document()
    style = doc.styles['Normal']
    style.font.name = 'Times New Roman'
    style.font.size = Pt(12)
    # Prefer a CJK-capable East Asian font when Word opens the file.
    rpr = style.element.get_or_add_rPr()
    rfonts = rpr.get_or_add_rFonts()
    rfonts.set(qn('w:eastAsia'), '宋体')

    markdown = _paper_markdown(paper)
    in_code = False
    code_lines: list[str] = []

    def flush_code():
        nonlocal code_lines
        if not code_lines:
            return
        para = doc.add_paragraph()
        run = para.add_run('\n'.join(code_lines))
        run.font.name = 'Consolas'
        run.font.size = Pt(10)
        code_lines = []

    for raw in markdown.splitlines():
        line = raw.rstrip()
        if line.startswith('```'):
            if in_code:
                flush_code()
                in_code = False
            else:
                in_code = True
            continue
        if in_code:
            code_lines.append(raw)
            continue

        if not line.strip():
            continue

        heading = _HEADING.match(line)
        if heading:
            level = min(len(heading.group(1)), 3)
            text = heading.group(2).strip()
            para = doc.add_heading(level=level)
            _add_runs(para, text)
            continue

        ul = _UL.match(line)
        if ul:
            para = doc.add_paragraph(style='List Bullet')
            _add_runs(para, ul.group(1).strip())
            continue

        ol = _OL.match(line)
        if ol:
            para = doc.add_paragraph(style='List Number')
            _add_runs(para, ol.group(2).strip())
            continue

        para = doc.add_paragraph()
        _add_runs(para, line.strip())

    if in_code:
        flush_code()

    buffer = io.BytesIO()
    doc.save(buffer)
    return _slug_filename(paper['title'], paper_id, 'docx'), buffer.getvalue()


def _add_runs(paragraph, text: str) -> None:
    """Apply light Markdown inline marks: code, bold, italic."""
    # Split by inline code first, then bold/italic on remaining text.
    pos = 0
    for match in _CODE.finditer(text):
        if match.start() > pos:
            _add_styled_text(paragraph, text[pos:match.start()])
        run = paragraph.add_run(match.group(1))
        run.font.name = 'Consolas'
        pos = match.end()
    if pos < len(text):
        _add_styled_text(paragraph, text[pos:])
    if not text:
        paragraph.add_run('')


def _add_styled_text(paragraph, text: str) -> None:
    # Process bold then italic greedily with a simple scanner.
    pattern = re.compile(r'(\*\*(.+?)\*\*|__(.+?)__|(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)|(?<!_)_(?!_)(.+?)(?<!_)_(?!_))')
    pos = 0
    for match in pattern.finditer(text):
        if match.start() > pos:
            paragraph.add_run(text[pos:match.start()])
        bold = match.group(2) or match.group(3)
        italic = match.group(4) or match.group(5)
        if bold is not None:
            run = paragraph.add_run(bold)
            run.bold = True
        else:
            run = paragraph.add_run(italic or '')
            run.italic = True
        pos = match.end()
    if pos < len(text):
        paragraph.add_run(text[pos:])
