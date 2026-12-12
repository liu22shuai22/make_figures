"""Allowlisted HTTPS GET for literature metadata (Skill Agent only)."""
from __future__ import annotations

import json
import re
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

_MAX_BYTES = 120_000
_TIMEOUT = 8.0
_HOSTS = frozenset({
    'api.crossref.org',
    'api.openalex.org',
    'api.semanticscholar.org',
    'export.arxiv.org',
    'arxiv.org',
    'eutils.ncbi.nlm.nih.gov',
    'pubmed.ncbi.nlm.nih.gov',
})
_DOI_RE = re.compile(r'^10\.\d{4,9}/\S+$', re.I)


def run_lit_fetch(args: dict[str, Any]) -> dict[str, Any]:
    args = args if isinstance(args, dict) else {}
    url = str(args.get('url') or '').strip()
    doi = str(args.get('doi') or '').strip()
    query = str(args.get('query') or args.get('q') or '').strip()
    source = str(args.get('source') or 'crossref').strip().lower()

    if url:
        target = url
    elif doi:
        if not _DOI_RE.match(doi):
            raise ValueError('DOI 格式无效')
        target = f'https://api.crossref.org/works/{doi}'
    elif query:
        from urllib.parse import quote
        q = quote(query[:200])
        if source == 'openalex':
            target = f'https://api.openalex.org/works?search={q}&per_page=5'
        elif source == 'arxiv':
            target = f'https://export.arxiv.org/api/query?search_query=all:{q}&start=0&max_results=5'
        elif source == 'pubmed':
            target = f'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&retmax=5&term={q}'
        else:
            target = f'https://api.crossref.org/works?query={q}&rows=5'
    else:
        raise ValueError('lit.fetch 需要 url、doi 或 query')

    parsed = urlparse(target)
    if parsed.scheme != 'https' or not parsed.hostname:
        raise ValueError('仅允许 HTTPS URL')
    host = parsed.hostname.lower()
    if host not in _HOSTS:
        raise ValueError(f'域名不在白名单：{host}')

    req = Request(target, headers={'User-Agent': 'SemanticSand-lit-fetch/1.0', 'Accept': '*/*'})
    try:
        with urlopen(req, timeout=_TIMEOUT) as response:  # noqa: S310 — host allowlisted
            raw = response.read(_MAX_BYTES + 1)
            content_type = response.headers.get('Content-Type', '')
            final_url = response.geturl()
    except HTTPError as error:
        body = error.read(_MAX_BYTES) if error.fp else b''
        raise ValueError(f'文献请求失败 HTTP {error.code}: {body[:200]!r}') from error
    except URLError as error:
        raise ValueError(f'文献请求失败：{error.reason}') from error

    truncated = len(raw) > _MAX_BYTES
    raw = raw[:_MAX_BYTES]
    text = raw.decode('utf-8', errors='replace')
    payload: Any
    if 'json' in content_type or text.lstrip().startswith(('{', '[')):
        try:
            payload = json.loads(text)
        except json.JSONDecodeError:
            payload = text
    else:
        payload = text
    return {
        'ok': True,
        'url': final_url,
        'host': host,
        'truncated': truncated,
        'content_type': content_type,
        'data': payload if not isinstance(payload, str) else None,
        'text': payload if isinstance(payload, str) else json.dumps(payload, ensure_ascii=False)[:_MAX_BYTES],
    }
