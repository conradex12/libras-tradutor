#!/usr/bin/env python3
"""Servidor local do Tradutor de Libras com banco SQLite."""
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
import json, sqlite3, csv, io, urllib.parse

BASE = Path(__file__).resolve().parent
DATA_DIR = BASE / "Banco_Libras"
DB_PATH = DATA_DIR / "treinamento.db"
DATA_DIR.mkdir(exist_ok=True)
BACKUP_DIR = DATA_DIR / "backups"
BACKUP_DIR.mkdir(exist_ok=True)

def connect():
    con = sqlite3.connect(DB_PATH)
    con.execute("""CREATE TABLE IF NOT EXISTS datasets (
        kind TEXT PRIMARY KEY,
        data_json TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )""")
    return con

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE), **kwargs)

    def send_json(self, payload, status=200):
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.path == "/api/datasets":
            with connect() as con:
                rows = dict(con.execute("SELECT kind, data_json FROM datasets"))
            result = {}
            for kind in ("static", "dynamic"):
                try: result[kind] = json.loads(rows.get(kind, "{}"))
                except json.JSONDecodeError: result[kind] = {}
            return self.send_json(result)
        if self.path == "/api/export/csv":
            return self.export_csv()
        return super().do_GET()

    def do_POST(self):
        if self.path not in ("/api/dataset/static", "/api/dataset/dynamic"):
            return self.send_json({"error": "Rota não encontrada"}, 404)
        kind = self.path.rsplit("/", 1)[-1]
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 50_000_000:
                return self.send_json({"error": "Tamanho inválido"}, 413)
            payload = json.loads(self.rfile.read(length))
            data = payload["data"]
            if not isinstance(data, dict):
                return self.send_json({"error": "Formato inválido"}, 400)
            encoded = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
            # Backup automático do banco antes de substituir um conjunto de dados.
            if DB_PATH.exists() and DB_PATH.stat().st_size:
                import datetime, shutil
                stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
                backup_path = BACKUP_DIR / f"treinamento-{stamp}.db"
                if not backup_path.exists():
                    shutil.copy2(DB_PATH, backup_path)
            with connect() as con:
                con.execute("""INSERT INTO datasets(kind,data_json,updated_at)
                    VALUES(?,?,CURRENT_TIMESTAMP)
                    ON CONFLICT(kind) DO UPDATE SET
                    data_json=excluded.data_json, updated_at=CURRENT_TIMESTAMP""",
                    (kind, encoded))
            return self.send_json({"ok": True, "kind": kind})
        except (ValueError, KeyError, json.JSONDecodeError) as exc:
            return self.send_json({"error": str(exc)}, 400)

    def export_csv(self):
        with connect() as con:
            rows = dict(con.execute("SELECT kind, data_json FROM datasets"))
        static = json.loads(rows.get("static", "{}"))
        dynamic = json.loads(rows.get("dynamic", "{}"))
        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow(["tipo", "letra", "exemplo", "quadro", "coordenadas"])
        for letter, examples in static.items():
            for i, features in enumerate(examples, 1):
                writer.writerow(["estatico", letter, i, 1, " ".join(map(str, features))])
        for letter, examples in dynamic.items():
            for i, sequence in enumerate(examples, 1):
                for frame, features in enumerate(sequence, 1):
                    writer.writerow(["movimento", letter, i, frame, " ".join(map(str, features))])
        raw = ("\ufeff" + output.getvalue()).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/csv; charset=utf-8")
        self.send_header("Content-Disposition", 'attachment; filename="libras-dados-treinamento.csv"')
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, fmt, *args):
        print("[Libras] " + fmt % args)

if __name__ == "__main__":
    print("Tradutor de Libras iniciado.")
    print("Abra http://localhost:8000 no navegador.")
    print(f"Banco de dados: {DB_PATH}")
    ThreadingHTTPServer(("127.0.0.1", 8000), Handler).serve_forever()
