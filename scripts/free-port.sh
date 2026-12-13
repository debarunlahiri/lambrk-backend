#!/bin/bash
# Stops whatever is SERVING a port, so the API can be (re)started. Used by run.sh and stop.sh.
#
# Only listening processes are stopped. A plain "lsof -ti:PORT" also returns every program CONNECTED
# to the port, which includes the Android emulator's network process (netsimd): killing it closes the emulator.

port="$1"
[ -n "$port" ] || { echo "Usage: $0 <port>" >&2; exit 2; }

listeners() { lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null; }

pids=$(listeners)
if [ -z "$pids" ]; then
    echo "[OK] Port $port is free"
    exit 0
fi

# Also stop the dev runner above each server (ts-node-dev / npm), otherwise it can start it again.
targets=""
for pid in $pids; do
    if ps -o command= -p "$pid" | grep -q 'com\.docker'; then
        echo "[ERROR] Port $port is published by a Docker container. Stop the container first (./stop.sh)."
        exit 1
    fi
    targets="$targets $pid"
    parent=$(ps -o ppid= -p "$pid" | tr -d ' ')
    while [ -n "$parent" ] && [ "$parent" -gt 1 ]; do
        if [ "$parent" != "$$" ] && [ "$parent" != "$PPID" ] &&
            ps -o command= -p "$parent" | grep -q 'ts-node-dev\|npm run dev\|npm start'; then
            targets="$targets $parent"
        fi
        parent=$(ps -o ppid= -p "$parent" | tr -d ' ')
    done
done

echo "Stopping the server on port $port (PID:$targets)..."
kill -TERM $targets 2>/dev/null

for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
    [ -z "$(listeners)" ] && break
    sleep 0.5
done

# Still there (for example waiting on open connections): force it.
if [ -n "$(listeners)" ]; then
    kill -KILL $targets $(listeners) 2>/dev/null
    sleep 1
fi

if [ -n "$(listeners)" ]; then
    echo "[ERROR] Port $port is still in use by PID: $(listeners | tr '\n' ' ')"
    exit 1
fi
echo "[OK] Port $port freed"
