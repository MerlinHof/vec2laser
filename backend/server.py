"""Run Vec2Laser Studio locally. Hardware is accessed only by browser Web Serial."""
from argparse import ArgumentParser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import webbrowser

ROOT = Path(__file__).resolve().parents[1]

class StudioHandler(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        target = Path(super().translate_path(path)).resolve()
        allowed = (ROOT / 'studio', ROOT / 'frontend' / 'assets')
        if any(target.is_relative_to(folder) for folder in allowed):
            return str(target)
        return str(ROOT / 'studio' / '.not-served')

    def do_GET(self):
        if self.path in {'/', '/index.html'}:
            self.send_response(302)
            self.send_header('Location', '/studio/')
            self.end_headers()
        else:
            super().do_GET()

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        super().end_headers()

    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.mjs': 'text/javascript'}

def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8766)
    parser.add_argument('--open', action='store_true', help='Open Studio in the default browser')
    args = parser.parse_args()
    with ThreadingHTTPServer(('127.0.0.1', args.port), partial(StudioHandler, directory=ROOT)) as server:
        url = f'http://127.0.0.1:{server.server_port}/studio/'
        print(f'Vec2Laser Studio: {url}', flush=True)
        if args.open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass

if __name__ == '__main__':
    main()
