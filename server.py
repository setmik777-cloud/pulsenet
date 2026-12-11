import json, os, random, threading, time
from http.server import BaseHTTPRequestHandler, HTTPServer

PORT = int(os.environ.get("PORT", 8088))
DB_FILE = "ghostgrid_db.json"

def gen_ip(port=False):
    ip = f"10.{random.randint(10,250)}.{random.randint(1,250)}.{random.randint(1,254)}"
    return f"{ip}:{random.randint(1000,9999)}" if port else ip

db = {"users": {}, "rooms": {}, "msgs": [], "calls": {}, "signals": []}
if os.path.exists(DB_FILE):
    try:
        db.update(json.load(open(DB_FILE, encoding="utf-8")))
    except Exception:
        pass

lock = threading.Lock()
def save_db():
    with lock:
        json.dump(db, open(DB_FILE, "w", encoding="utf-8"), ensure_ascii=False)

def get_user(uid, nick="", phone="", pwd=""):
    uid = uid.lower().strip()
    if not uid.startswith("@"):
        uid = "@" + uid
    if uid not in db["users"]:
        db["users"][uid] = {
            "uid": uid, "addr": gen_ip(), "nick": nick or uid, "phone": phone,
            "pwd": pwd, "decoy_pwd": "", "avatar": "", "banner": "", "voice_limit": 0,
            "theme": {"bg": "#0D1117", "bubble": "#1F6FEB"},
            "contacts": [], "requests": [], "blocked": [], "rooms": [],
            "decoy_contacts": ["@info_bot"],
            "decoy_msgs": [{"from": "@info_bot", "to": uid, "nick": "Инфо", "text": "Добро пожаловать!", "kind": "text", "ts": time.time()}],
            "last_seen": time.time()
        }
    u = db["users"][uid]
    if nick:
        u["nick"] = nick
    if phone:
        u["phone"] = phone
    if pwd:
        u["pwd"] = pwd
    u["last_seen"] = time.time()
    save_db()
    return u

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def reply(self, data, code=200, ctype="application/json"):
        raw = data if isinstance(data, bytes) else json.dumps(data).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self):
        self.reply(b"")

    def do_GET(self):
        p = self.path.split("?")[0]
        if p == "/app.js":
            self.reply(open("app.js", "rb").read(), 200, "application/javascript; charset=utf-8")
        else:
            self.reply(open("index.html", "rb").read(), 200, "text/html; charset=utf-8")

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        uid = body.get("uid", "").lower().strip()
        if uid and not uid.startswith("@"):
            uid = "@" + uid
        is_decoy = body.get("decoy", False)

        if self.path == "/login":
            u = db["users"].get(uid)
            pwd = body.get("pwd", "")
            if u:
                if u.get("decoy_pwd") and pwd == u["decoy_pwd"]:
                    return self.reply({"ok": True, "decoy": True, "user": u})
                if u.get("pwd") and pwd != u["pwd"]:
                    return self.reply({"err": "Неверный пароль"})
            u = get_user(uid, body.get("nick", ""), body.get("phone", ""), pwd)
            self.reply({"ok": True, "decoy": False, "user": u})

        elif self.path == "/state" and uid in db["users"]:
            u = get_user(uid)
            if is_decoy:
                return self.reply({
                    "uid": u["uid"], "addr": u["addr"], "nick": u["nick"], "avatar": u["avatar"],
                    "banner": u["banner"], "theme": u["theme"], "voice_limit": u.get("voice_limit", 0),
                    "contacts": u["decoy_contacts"], "requests": [], "blocked": [], "rooms_data": [],
                    "msgs": u["decoy_msgs"], "online": {}, "limits": {}
                })
            online = {k: (time.time() - v.get("last_seen", 0) < 10) for k, v in db["users"].items()}
            limits = {k: v.get("voice_limit", 0) for k, v in db["users"].items()}
            my_rooms = [db["rooms"][r] for r in u["rooms"] if r in db["rooms"]]
            my_msgs = [m for m in db["msgs"] if m["from"] == uid or m["to"] == uid or m["to"] in u["rooms"]][-150:]
            c_info = db["calls"].get(uid, {})
            sigs = [s for s in db["signals"] if s["to"] == uid]
            db["signals"] = [s for s in db["signals"] if s["to"] != uid]
            self.reply(dict(u, online=online, limits=limits, rooms_data=my_rooms, msgs=my_msgs, incoming=c_info.get("incoming"), call_state=c_info.get("state", "idle"), signals=sigs))

        elif self.path == "/search" and uid in db["users"]:
            q = body.get("q", "").lower().strip()
            found = [{"uid": v["uid"], "nick": v["nick"], "addr": v["addr"]} for v in db["users"].values() if q in v["uid"] or q in v["addr"]]
            self.reply({"results": found[:10]})

        elif self.path == "/add" and uid in db["users"]:
            c = body.get("c", "").lower().strip()
            target = next((v for v in db["users"].values() if v["uid"] == c or v["addr"] == c), None)
            if not target:
                if not c.startswith("@"):
                    c = "@" + c
                target = get_user(c)
            if target["uid"] != uid and uid not in target["contacts"] and not any(r["uid"] == uid for r in target["requests"]):
                target["requests"].append({"uid": uid, "nick": db["users"][uid]["nick"]})
                save_db()
            self.reply({"msg": f"Запрос отправлен: {target['uid']}"})

        elif self.path == "/req_ans" and uid in db["users"]:
            peer, ok = body.get("peer", ""), body.get("ok")
            u = db["users"][uid]
            u["requests"] = [r for r in u["requests"] if r["uid"] != peer]
            if ok:
                if peer not in u["contacts"]:
                    u["contacts"].append(peer)
                p = get_user(peer)
                if uid not in p["contacts"]:
                    p["contacts"].append(uid)
            save_db()
            self.reply({"ok": True})

        elif self.path == "/block" and uid in db["users"]:
            peer = body.get("peer", "")
            u = db["users"][uid]
            if peer in u["blocked"]:
                u["blocked"].remove(peer)
            else:
                u["blocked"].append(peer)
            save_db()
            self.reply({"ok": True})

        elif self.path == "/create_room" and uid in db["users"]:
            rip = gen_ip(True)
            name = body.get("name", "Сервер " + rip)
            db["rooms"][rip] = {"ip": rip, "name": name, "owner": uid, "members": [uid]}
            db["users"][uid]["rooms"].append(rip)
            save_db()
            self.reply({"ok": True, "room": db["rooms"][rip]})

        elif self.path == "/join_room" and uid in db["users"]:
            rip = body.get("ip", "").strip()
            if rip not in db["rooms"]:
                return self.reply({"err": "Сервер с таким IP не найден"})
            if rip not in db["users"][uid]["rooms"]:
                db["users"][uid]["rooms"].append(rip)
            if uid not in db["rooms"][rip]["members"]:
                db["rooms"][rip]["members"].append(uid)
            save_db()
            self.reply({"ok": True})

        elif self.path == "/send" and uid in db["users"]:
            to, txt = body.get("to", ""), body.get("text", "")
            kind, dur = body.get("kind", "text"), int(body.get("dur", 0))
            if is_decoy:
                db["users"][uid]["decoy_msgs"].append({"from": uid, "to": to, "nick": "Вы", "text": txt, "kind": kind, "ts": time.time()})
                save_db()
                return self.reply({"ok": True})
            target = db["users"].get(to, {})
            v_lim = target.get("voice_limit", 0)
            if kind == "voice" and v_lim > 0 and dur > v_lim + 1:
                return self.reply({"err": f"Лимит голосовых получателя: {v_lim} сек"})
            if kind == "round" and dur > 301:
                return self.reply({"err": "Видеосообщение не длиннее 5 мин"})
            if uid not in target.get("blocked", []) and to not in db["users"][uid].get("blocked", []):
                db["msgs"].append({
                    "from": uid, "to": to, "nick": db["users"][uid]["nick"],
                    "text": txt, "kind": kind, "file": body.get("file", ""),
                    "fname": body.get("fname", ""), "transcript": body.get("transcript", ""),
                    "ts": time.time()
                })
                save_db()
            self.reply({"ok": True})

        elif self.path == "/signal":
            db["signals"].append(body)
            self.reply({"ok": True})

        elif self.path == "/call" and uid in db["users"]:
            to = body.get("to", "")
            db["calls"][uid] = {"state": "calling", "peer": to}
            if uid not in db["users"].get(to, {}).get("blocked", []):
                db["calls"][to] = {"state": "ringing", "incoming": {"from": uid, "nick": db["users"][uid]["nick"], "avatar": db["users"][uid]["avatar"]}}
            self.reply({"ok": True})

        elif self.path == "/ans" and uid in db["users"]:
            c_info = db["calls"].get(uid, {})
            caller = c_info.get("incoming", {}).get("from")
            if body.get("ok") and caller:
                db["calls"][uid] = {"state": "active", "peer": caller}
                db["calls"][caller] = {"state": "active", "peer": uid}
            else:
                db["calls"].pop(uid, None)
                if caller:
                    db["calls"].pop(caller, None)
            self.reply({"ok": True})

        elif self.path == "/end_call" and uid in db["users"]:
            peer = db["calls"].get(uid, {}).get("peer") or body.get("to")
            db["calls"].pop(uid, None)
            if peer:
                db["calls"].pop(peer, None)
            self.reply({"ok": True})

        elif self.path == "/profile" and uid in db["users"]:
            u = db["users"][uid]
            for k in ("nick", "pwd", "decoy_pwd", "phone", "avatar", "banner", "theme", "voice_limit"):
                if k in body and body[k] != "":
                    u[k] = body[k]
            save_db()
            self.reply({"ok": True})

if __name__ == "__main__":
    print(f"GhostGrid running on {PORT}")
    HTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
