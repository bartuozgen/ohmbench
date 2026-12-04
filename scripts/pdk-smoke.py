#!/usr/bin/env python3
"""Run small installed PDK testbenches against the packaged loopback server."""
import argparse
import json
import os
from pathlib import Path
import re
import selectors
import shutil
import subprocess
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen


def benches(tech):
    candidates = []
    visited = set()
    root = Path(os.environ['PDK_ROOT']).resolve()
    for current, dirs, files in os.walk(tech, followlinks=True):
        real = Path(current).resolve()
        if real in visited or root not in (real, *real.parents):
            dirs.clear()
            continue
        visited.add(real)
        dirs.sort()
        for name in files:
            if not name.endswith('.sch'):
                continue
            sch = Path(current) / name
            if root not in sch.resolve().parents:
                continue
            text = sch.read_text(errors='replace')
            if re.search(r'(?im)(?:^\s*|value=")\.(?:control|op|ac|dc|tran)\b', text):
                candidates.append(sch)
    return sorted(candidates, key=lambda p: (p.stat().st_size, str(p.relative_to(tech))))


def startup_line(stream, timeout):
    deadline = time.monotonic() + timeout
    line = bytearray()
    with selectors.DefaultSelector() as selector:
        selector.register(stream, selectors.EVENT_READ)
        while len(line) < 8192 and selector.select(max(0, deadline - time.monotonic())):
            chunk = os.read(stream.fileno(), 8192 - len(line))
            if not chunk:
                break
            line.extend(chunk)
            if b'\n' in chunk:
                return line.partition(b'\n')[0].decode().strip()
    return ''


def run(source, pdk, timeout):
    launcher = Path(__file__).resolve().parents[1] / 'build/ohmbench/ohmbench.mjs'
    with tempfile.TemporaryDirectory() as tmp:
        shutil.copyfile(source, Path(tmp) / source.name)
        env = dict(os.environ, PDK=pdk, XSCHEM_LIBRARY_PATH=os.pathsep.join(
            filter(None, [str(source.parent), os.environ.get('XSCHEM_LIBRARY_PATH')])))
        server = None
        try:
            try:
                server = subprocess.Popen(['node', str(launcher), tmp, '--no-open'], env=env,
                                          stdout=subprocess.PIPE)
                url = urlsplit(startup_line(server.stdout, timeout))
                token = parse_qs(url.query).get('token', [''])[0]
                if url.scheme != 'http' or url.hostname != '127.0.0.1' or not url.port or not token:
                    return 'local server did not start'
            except (OSError, ValueError):
                return 'local server did not start'
            headers = {'x-ohmbench-token': token,
                       'content-type': 'application/json'}

            def request(route, body=None):
                data = None if body is None else json.dumps(body).encode()
                return urlopen(Request(f'http://{url.netloc}/api/{route}', data, headers), timeout=timeout)

            with request('simulate', {'path': source.name}) as response:
                run_id = json.load(response)['runId']
            deadline = time.monotonic() + timeout
            while time.monotonic() < deadline:
                try:
                    with request(f'simulate/{run_id}/raw') as response:
                        header = response.read(8192)
                        if re.search(rb'No\. Points:\s*[1-9]', header, re.I):
                            return 'pass'
                        return 'unrecognized or empty RAW'
                except HTTPError as error:
                    if error.code != 409:
                        raise
                time.sleep(.25)
            with request(f'simulate/{run_id}/stop', {}):
                return 'timeout'
        except HTTPError as error:
            return json.load(error).get('error', str(error.code)).splitlines()[0]
        except (URLError, TimeoutError):
            return 'local server did not respond'
        finally:
            if server is not None:
                server.terminate()
                try:
                    server.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    server.kill()
                    server.wait()
                server.stdout.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('pdk', nargs='*')
    parser.add_argument('--limit', type=int, default=8)
    parser.add_argument('--timeout', type=int, default=40)
    args = parser.parse_args()
    if not os.environ.get('PDK_ROOT'):
        parser.error('set PDK_ROOT to the installed PDK directory')
    root = Path(os.environ['PDK_ROOT']).resolve()
    names = args.pdk or sorted(p.name for p in root.iterdir() if (p/'libs.tech/xschem').is_dir())
    print('| PDK | Bench | Result | Seconds |\n|---|---|---|---:|', flush=True)
    failed = False
    for name in names:
        if not re.fullmatch(r'[\w-]+', name):
            parser.error('invalid PDK name')
        tech = root/name/'libs.tech/xschem'
        selected = benches(tech)[:args.limit]
        if not selected:
            print(f'| {name} | — | No testbench found | — |')
            failed = True
        for sch in selected:
            start = time.monotonic()
            result = run(sch, name, args.timeout)
            failed |= result != 'pass'
            result = re.sub(r'(?<!\w)/\S+', '<path>', result).replace('|', '/')
            print(f'| {name} | {sch.relative_to(tech)} | {result} | {time.monotonic()-start:.2f} |', flush=True)
    return int(failed or not names)


if __name__ == '__main__':
    raise SystemExit(main())
