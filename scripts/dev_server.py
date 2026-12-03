# 내 컴퓨터 시험용 서버. 브라우저가 옛 파일을 기억해 두고 쓰지 않도록 "매번 새로 받기"를 붙임.
# 이 컴퓨터에서만 접속됨(같은 와이파이의 다른 기기는 못 들어옴). 점(.)으로 시작하는 파일·폴더(.env 등)는 보내지 않음.
import http.server, sys, urllib.parse

class NoCache(http.server.SimpleHTTPRequestHandler):
    def send_head(self):
        path = urllib.parse.unquote(self.path.split('?')[0].split('#')[0])  # %2e 같은 우회도 막음
        if any(p.startswith('.') for p in path.replace('\\', '/').split('/')):
            self.send_error(404)
            return None
        return super().send_head()

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

port = int(sys.argv[1]) if len(sys.argv) > 1 else 5173
http.server.ThreadingHTTPServer(('127.0.0.1', port), NoCache).serve_forever()
