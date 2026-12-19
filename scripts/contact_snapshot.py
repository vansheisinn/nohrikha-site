"""Build a read-only copy of public totals for contact pages, outside Git history."""
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import urllib.error
import urllib.request
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
ENDPOINT = 'https://nohrikha-counter.vansheisinn.workers.dev'
FILE = 'contact-figures.json'
SOURCES = ('direct', 'google', 'yandex', 'bing', 'telegram', 'whatsapp', 'social', 'other')
MOSCOW = ZoneInfo('Europe/Moscow')


def read(url):
    req = urllib.request.Request(url, headers={
        'User-Agent': 'Nohrikha Contact Figures/1.0 (+https://nohrikha.com/)',
        'Accept': 'application/json', 'Cache-Control': 'no-cache',
    })
    with urllib.request.urlopen(req, timeout=20) as res:
        if res.status != 200 or res.url != url or res.headers.get_content_type() != 'application/json':
            raise ValueError('Unexpected response')
        raw = res.read(16385)
        if len(raw) > 16384:
            raise ValueError('Unexpected payload size')
        return json.loads(raw)


def number(n):
    if type(n) is not int or not 0 <= n <= 9007199254740991:
        raise ValueError('Invalid count')
    return n


def public_data(data, now):
    # Rebuild from an allowlist. Never copy arbitrary fields from a response.
    day = now.astimezone(MOSCOW).date()
    if data['day'] != day.isoformat() or len(data['days']) != 7 or type(data['capped']) is not bool:
        raise ValueError('Invalid day or period')
    days = []
    for i, row in enumerate(data['days']):
        expected = (day - timedelta(days=6 - i)).isoformat()
        views, browsers = number(row['views']), number(row['browsers'])
        if row['date'] != expected or browsers > views:
            raise ValueError('Invalid daily totals')
        days.append({'date': expected, 'views': views, 'browsers': browsers})
    total = number(data['totalViews'])
    if (total < sum(d['views'] for d in days) or
            any(number(data['today'][key]) != days[-1][key] for key in ('views', 'browsers'))):
        raise ValueError('Inconsistent totals')
    sources = {key: number(data['sources'][key]) for key in SOURCES}
    return {'day': day.isoformat(), 'today': days[-1], 'totalViews': total,
            'days': days, 'sources': sources, 'capped': data['capped']}


def main():
    if ENDPOINT not in (ROOT / 'counter-config.js').read_text():
        raise ValueError('Check the counter configuration before publishing')
    data = read(ENDPOINT + '/stats')
    now = datetime.now(timezone.utc).replace(microsecond=0)
    figures = public_data(data, now)
    try:
        previous = read('https://nohrikha.com/' + FILE)
    except urllib.error.HTTPError as exc:
        if exc.code != 404:
            raise
        previous = {}
    if previous and previous['data']['totalViews'] > figures['totalViews']:
        raise ValueError('Unexpected decrease in total views')
    # No deployments for an unchanged snapshot, except a six-hour freshness check.
    if (previous.get('data') == figures and
            now - datetime.fromisoformat(previous['asOf']) < timedelta(hours=6)):
        print('No changes.')
        return
    snapshot = {'asOf': now.isoformat(), 'data': figures}
    (ROOT / FILE).write_text(json.dumps(snapshot, separators=(',', ':')) + '\n')
    if 'GITHUB_OUTPUT' in os.environ:
        with open(os.environ['GITHUB_OUTPUT'], 'a') as target:
            print('publish=true', file=target)
    print('Validated current public aggregates.')


if __name__ == '__main__':
    main()
