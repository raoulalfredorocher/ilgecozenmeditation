#!/usr/bin/env python3
"""
mail_skincare.py — manda la mail delle routine Skin care (Personal brand) all'ora giusta.

Gira ogni 15 minuti con GitHub Actions (.github/workflows/mail-skincare.yml), gratis.
  • legge le routine da users/{uid}/direction/skincare (solo quelle con il flag "Avvisami via mail")
  • legge la casella Gmail (indirizzo + password per app) che l'utente imposta nell'app: users/{uid}/direction/mail_gmail
  • manda una mail per ogni routine che "scatta" tra il giro precedente e adesso (ora di Roma; senza ora: 08:00)
  • salva l'ora del giro in users/{uid}/direction/skincare_mail, così nessuna mail parte due volte

Accede a Firebase con l'utente dedicato del sync Zepp (nessuna chiave di amministratore): le regole gli permettono
di leggere solo questi documenti. Il repository è pubblico: si stampano SOLO conteggi.
"""
import json
import os
import smtplib
import urllib.error
import urllib.parse
import urllib.request
from calendar import monthrange
from datetime import date, datetime, timedelta
from email.message import EmailMessage
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Europe/Rome")
PROJECT = os.environ.get("FIREBASE_PROJECT", "ilgecozen-b2df7")
SYNC_EMAIL = os.environ.get("ZEPP_SYNC_EMAIL", "zepp-sync@ilgecozen-b2df7.firebaseapp.com")
DOCS = f"https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents"
MAX_WINDOW = timedelta(hours=6)   # dopo un lungo stop non recupera tutto il passato
DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]


def http(method, url, body=None, token=None):
    req = urllib.request.Request(url, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise RuntimeError(f"HTTP {e.code} su {method} {urllib.parse.urlsplit(url).path[-40:]}") from None


def dec(v):
    k = next(iter(v)); x = v[k]
    if k == "nullValue": return None
    if k == "integerValue": return int(x)
    if k == "doubleValue": return float(x)
    if k == "arrayValue": return [dec(i) for i in x.get("values", [])]
    if k == "mapValue": return {a: dec(b) for a, b in x.get("fields", {}).items()}
    return x


def get(token, path):
    d = http("GET", f"{DOCS}/{path}", token=token)
    return {k: dec(v) for k, v in (d or {}).get("fields", {}).items()}


def occurs(r, day):
    """True se la routine cade nel giorno `day` secondo la sua frequenza."""
    f = r.get("freq") or {}
    tipo = f.get("tipo", "giorno")
    try:
        dal = date.fromisoformat(r.get("dal") or "")
    except ValueError:
        dal = None
    if dal and day < dal:
        return False
    if tipo == "ngiorni":
        n = max(2, int(f.get("ogni") or 2))
        return dal is not None and (day - dal).days % n == 0
    if tipo == "settimana":
        g = f.get("giorni") or []
        return DAY_KEYS[day.weekday()] in g if g else (dal is None or day.weekday() == dal.weekday())
    if tipo == "mese":
        base = dal.day if dal else 1
        return day.day == min(base, monthrange(day.year, day.month)[1])
    return True


def when(r, day):
    ora = (r.get("freq") or {}).get("ora") or "08:00"
    h, m = (int(x) for x in ora.split(":")[:2])
    return datetime(day.year, day.month, day.day, h, m, tzinfo=TZ)


def main():
    uid = os.environ["FIREBASE_UID"]
    cfg = http("GET", f"https://{PROJECT}.firebaseapp.com/__/firebase/init.json")
    token = http("POST", f"https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key={cfg['apiKey']}",
                 {"email": SYNC_EMAIL, "password": os.environ["ZEPP_SYNC_PASSWORD"], "returnSecureToken": True})["idToken"]
    base = f"users/{uid}/direction"
    now = datetime.now(TZ)
    state = get(token, f"{base}/skincare_mail")
    try:
        last = datetime.fromisoformat(state["lastRun"]).astimezone(TZ)
    except (KeyError, ValueError, TypeError):
        last = now - timedelta(minutes=15)
    last = max(last, now - MAX_WINDOW)

    routine = [r for r in (get(token, f"{base}/skincare").get("routine") or []) if r.get("mail")]
    due = []
    d = last.date()
    while d <= now.date():
        due += [r for r in routine if occurs(r, d) and last < when(r, d) <= now]
        d += timedelta(days=1)
    print(f"Routine con mail: {len(routine)} · da mandare ora: {len(due)}", flush=True)

    if due:
        box = get(token, f"{base}/mail_gmail")
        user, pw = (box.get("user") or "").strip(), (box.get("pass") or "").replace(" ", "")
        if not user or not pw:
            raise SystemExit("Casella Gmail non impostata nell'app (Personal brand → ⋯ → Mail)")
        with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=30) as s:
            s.login(user, pw)
            for r in due:
                msg = EmailMessage()
                msg["From"], msg["To"] = f"Il Geco Zen <{user}>", user
                msg["Subject"] = f"Skin care · {r.get('nome') or 'Routine'}"
                msg.set_content((r.get("descrizione") or "È il momento della tua routine.") +
                                "\n\n— Il Geco Zen · https://ilgecozen-b2df7.firebaseapp.com/personal-brand.html")
                s.send_message(msg)
        print(f"Mail inviate: {len(due)}", flush=True)

    http("PATCH", f"{DOCS}/{base}/skincare_mail?updateMask.fieldPaths=lastRun",
         {"fields": {"lastRun": {"stringValue": now.isoformat()}}}, token)


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as e:
        # 403 = regole di Firestore non ancora pubblicate: niente run rossi (e niente mail di GitHub) finché non lo sono
        if "HTTP 403" in str(e):
            print("Permessi non ancora attivi (regole Firestore da pubblicare): salto", flush=True)
        else:
            raise
