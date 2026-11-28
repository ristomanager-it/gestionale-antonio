#!/usr/bin/env python3
# Ponte Ristoflow sul computer del locale (al posto del Raspberry).
# A ogni (ri)partenza, come run.sh sul Raspberry:
#   1) scarica l'ultima versione da GitHub (solo se compila),
#   2) carica .env e le impostazioni a distanza da agenti_ponte.config,
#   3) avvia realtime.py e lo tiene vivo (se cade, riparte in 5 secondi).
import json
import os
import py_compile
import shutil
import socket
import subprocess
import sys
import time
import urllib.request

DIR = os.path.dirname(os.path.abspath(__file__))
LOG = os.path.join(DIR, "agent.log")
REPO = "ristomanager-it/gestionale-antonio"
FILE = ["agent.py", "realtime.py", "stampe.py", "ponte.py", "avvia.py"]
MAPPA = {"sede_id": "RISTOFLOW_SEDE_ID", "stampanti": "RISTOFLOW_STAMPANTI", "azienda_id": "RISTOFLOW_AZIENDA_ID"}


def scrivi_log(msg):
    try:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(time.strftime("%d/%m/%Y %H:%M:%S") + ": " + msg + "\n")
    except Exception:
        pass


def scarica(url, timeout=30, intestazioni=None):
    h = {"User-Agent": "ristoflow-ponte"}
    h.update(intestazioni or {})
    with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=timeout) as r:
        return r.read()


def aggiorna():
    try:
        sha = json.loads(scarica("https://api.github.com/repos/%s/commits/main" % REPO, 15))["sha"]
    except Exception:
        return
    vers = os.path.join(DIR, ".versione")
    try:
        if open(vers, encoding="utf-8").read().strip() == sha:
            return
    except Exception:
        pass
    nuovo = os.path.join(DIR, ".nuovo")
    shutil.rmtree(nuovo, ignore_errors=True)
    os.makedirs(nuovo)
    base = "https://raw.githubusercontent.com/%s/%s/tools/fiscal-agent/" % (REPO, sha)
    try:
        for f in FILE:
            with open(os.path.join(nuovo, f), "wb") as out:
                out.write(scarica(base + f))
            py_compile.compile(os.path.join(nuovo, f), doraise=True)
    except Exception as e:
        scrivi_log("aggiornamento scartato (" + str(e)[:120] + ")")
        return
    for f in FILE:
        shutil.copyfile(os.path.join(nuovo, f), os.path.join(DIR, f))
    with open(vers, "w", encoding="utf-8") as v:
        v.write(sha)
    shutil.rmtree(os.path.join(DIR, "__pycache__"), ignore_errors=True)
    scrivi_log("aggiornato a " + sha[:7])


def carica_env():
    for riga in open(os.path.join(DIR, ".env"), encoding="utf-8"):
        riga = riga.strip()
        if riga and not riga.startswith("#") and "=" in riga:
            k, v = riga.split("=", 1)
            os.environ[k.strip()] = v.strip()
    os.environ["PYTHONIOENCODING"] = "utf-8"


def impostazioni_remote():
    nome = os.environ.get("RISTOFLOW_PONTE_NOME", "").strip() or socket.gethostname()
    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    chiave = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    # con il codice ponte le impostazioni a distanza le legge agent.py da ponte-api
    if not url or not chiave or os.environ.get("RISTOFLOW_PONTE_TOKEN"):
        return
    try:
        righe = json.loads(scarica(url + "/rest/v1/agenti_ponte?id=eq." + urllib.request.quote(nome) + "&select=config", 10,
                                   {"apikey": chiave, "Authorization": "Bearer " + chiave}))
        cfg = (righe[0].get("config") if righe else None) or {}
    except Exception:
        return
    for k, v in cfg.items():
        if k in MAPPA and v is not None:
            os.environ[MAPPA[k]] = str(v)


python = sys.executable.replace("pythonw.exe", "python.exe")
while True:
    aggiorna()
    carica_env()
    impostazioni_remote()
    with open(LOG, "a", encoding="utf-8") as log:
        r = subprocess.call([python, "-u", os.path.join(DIR, "realtime.py")], cwd=DIR,
                            stdout=log, stderr=subprocess.STDOUT,
                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    scrivi_log("agente terminato (" + str(r) + "), riavvio tra 5s")
    time.sleep(5)
