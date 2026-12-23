"""本機遊戲伺服器：告訴瀏覽器不要快取，並自動用預設瀏覽器打開遊戲。

用法：python serve.py [port]            （預設 8173，網址 http://localhost:8173）
      python serve.py 8174 --lan      讓同一個 Wi-Fi 的手機也能連進來玩
已經有伺服器在跑的話，就直接打開瀏覽器。
"""
import functools
import http.server
import os
import socket
import sys
import threading
import urllib.request
import webbrowser


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, must-revalidate')
        super().end_headers()

    def log_message(self, fmt, *args):
        # 主控台只留錯誤，避免黑色視窗一直洗版
        if len(args) > 1 and str(args[1]).startswith(('4', '5')) and 'favicon' not in str(args[0]):
            super().log_message(fmt, *args)


class Server(http.server.ThreadingHTTPServer):
    # Windows 預設允許兩個程式搶同一個連接埠，會變成不知道是哪個在回應，這裡改成獨佔
    allow_reuse_address = os.name != 'nt'
    request_queue_size = 128      # 預設只排 5 個，瀏覽器一次抓很多檔案時會被拒絕連線

    def server_bind(self):
        if os.name == 'nt' and hasattr(socket, 'SO_EXCLUSIVEADDRUSE'):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def lan_ip():
    # 找出這台電腦在區網的 IP（不會真的送出資料）
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(('10.255.255.255', 1))
            return s.getsockname()[0]
    except OSError:
        return None


def already_running(url):
    try:
        with urllib.request.urlopen(url, timeout=2) as r:
            return 'Smash Cross' in r.read().decode('utf-8', 'ignore')
    except Exception:
        return False


if __name__ == '__main__':
    nums = [a for a in sys.argv[1:] if a.isdigit()]
    port = int(nums[0]) if nums else 8173
    url = f'http://localhost:{port}/'
    no_browser = '--no-browser' in sys.argv
    lan = '--lan' in sys.argv
    host = '0.0.0.0' if lan else '127.0.0.1'
    root = os.path.dirname(os.path.abspath(__file__))
    handler = functools.partial(NoCacheHandler, directory=root)
    try:
        httpd = Server((host, port), handler)
    except OSError:
        if already_running(url):
            print(f'遊戲伺服器已經在執行，直接打開 {url}')
            if not no_browser:
                webbrowser.open(url)
            sys.exit(0)
        print(f'連接埠 {port} 被別的程式占用了，可以改用：python serve.py 8174')
        sys.exit(1)

    print(f'Smash Cross：{url}', flush=True)
    if lan:
        ip = lan_ip()
        print()
        print('====== 手機玩法 ======')
        print('1. 手機和這台電腦連同一個 Wi-Fi')
        print(f'2. 手機瀏覽器打開：http://{ip}:{port}' if ip else '2. 找不到這台電腦的區網 IP，請確認有連上 Wi-Fi')
        print('3. 手機直著拿；Windows 若跳出防火牆詢問，請按「允許」（私人網路）')
        print('======================', flush=True)
    print('玩完把這個視窗關掉即可。')
    if not no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    with httpd:
        httpd.serve_forever()
