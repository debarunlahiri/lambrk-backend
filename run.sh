#!/bin/bash

# Lambrk Backend Startup Script
# This script checks database and tables before starting services

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Database configuration
# Load the POSTGRES_* settings from .env (also inherited by scripts/check-db.js)
cd "$(dirname "$0")"

# First run: create .env from the template so the script (and the app) have settings to read.
if [ ! -f .env ] && [ -f .env.example ]; then
    cp .env.example .env
    echo -e "${YELLOW}[SETUP] Created .env from .env.example. Edit it to set your database password, JWT secrets and admin login.${NC}"
fi
if [ -f .env ]; then
    while IFS='=' read -r key value; do
        case "$key" in
            POSTGRES_*)
                value="${value%\"}"; value="${value#\"}"
                export "$key=$value"
                ;;
        esac
    done < .env
fi

DB_HOST="${POSTGRES_HOST:-localhost}"
DB_PORT="${POSTGRES_PORT:-5432}"
DB_USER="${POSTGRES_USER:-lambrk_user}"
DB_PASSWORD="${POSTGRES_PASSWORD:-lambrk_password}"
DB_NAME="${POSTGRES_DB:-lambrk}"

echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}Lambrk Backend Startup Script${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""

# Function to check if PostgreSQL is accessible
check_postgres_connection() {
    echo -e "${YELLOW}Checking PostgreSQL connection...${NC}"
    
    if command -v psql &> /dev/null; then
        export PGPASSWORD="$DB_PASSWORD"
        if psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d postgres -c '\q' 2>/dev/null; then
            echo -e "${GREEN}[OK] PostgreSQL connection successful${NC}"
            return 0
        else
            echo -e "${RED}[ERROR] Cannot connect to PostgreSQL${NC}"
            echo -e "${YELLOW}Please ensure PostgreSQL is running and credentials are correct${NC}"
            return 1
        fi
    else
        echo -e "${YELLOW}psql not found. Using Node.js to check connection...${NC}"
        RESULT=$(node scripts/check-db.js check-connection 2>/dev/null)
        if echo "$RESULT" | grep -q '"success":true'; then
            echo -e "${GREEN}[OK] PostgreSQL connection successful${NC}"
            return 0
        else
            echo -e "${RED}[ERROR] Cannot connect to PostgreSQL${NC}"
            echo -e "${YELLOW}Please ensure PostgreSQL is running and credentials are correct${NC}"
            return 1
        fi
    fi
}

# Function to check if database exists
check_database_exists() {
    echo -e "${YELLOW}Checking if database '$DB_NAME' exists...${NC}"
    
    if command -v psql &> /dev/null; then
        export PGPASSWORD="$DB_PASSWORD"
        DB_EXISTS=$(psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'" 2>/dev/null || echo "")
        
        if [ "$DB_EXISTS" = "1" ]; then
            echo -e "${GREEN}[OK] Database '$DB_NAME' exists${NC}"
            return 0
        else
            echo -e "${YELLOW}Database '$DB_NAME' does not exist. Creating...${NC}"
            psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d postgres -c "CREATE DATABASE $DB_NAME;" 2>/dev/null
            if [ $? -eq 0 ]; then
                echo -e "${GREEN}[OK] Database '$DB_NAME' created successfully${NC}"
                return 0
            else
                echo -e "${RED}[ERROR] Failed to create database '$DB_NAME'${NC}"
                return 1
            fi
        fi
    else
        # Use Node.js script
        RESULT=$(node scripts/check-db.js check-database 2>/dev/null)
        if echo "$RESULT" | grep -q '"exists":true'; then
            echo -e "${GREEN}[OK] Database '$DB_NAME' exists${NC}"
            return 0
        else
            echo -e "${YELLOW}Database '$DB_NAME' does not exist. Creating...${NC}"
            CREATE_RESULT=$(node scripts/check-db.js create-database 2>/dev/null)
            if echo "$CREATE_RESULT" | grep -q '"success":true'; then
                echo -e "${GREEN}[OK] Database '$DB_NAME' created successfully${NC}"
                return 0
            else
                echo -e "${RED}[ERROR] Failed to create database '$DB_NAME'${NC}"
                return 1
            fi
        fi
    fi
}

# Function to check required tables
check_required_tables() {
    echo -e "${YELLOW}Checking for required tables...${NC}"
    
    RESULT=$(node scripts/check-db.js check-tables 2>/dev/null)
    
    if echo "$RESULT" | grep -q '"allExist":true'; then
        # All tables exist, print them
        if command -v psql &> /dev/null; then
            export PGPASSWORD="$DB_PASSWORD"
            for table in users videos; do
                echo -e "${GREEN}[OK] Table '$table' exists${NC}"
            done
        else
            echo -e "${GREEN}[OK] All required tables exist${NC}"
        fi
        return 0
    else
        # Some tables are missing
        if command -v psql &> /dev/null; then
            export PGPASSWORD="$DB_PASSWORD"
            for table in users videos; do
                TABLE_EXISTS=$(psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -tAc "SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='$table';" 2>/dev/null || echo "")
                if [ "$TABLE_EXISTS" = "1" ]; then
                    echo -e "${GREEN}[OK] Table '$table' exists${NC}"
                else
                    echo -e "${YELLOW}[WARN] Table '$table' does not exist${NC}"
                fi
            done
        else
            MISSING=$(echo "$RESULT" | grep -o '"missingTables":\[.*\]' | grep -o '"[^"]*"' | tr -d '"' | tr '\n' ' ')
            echo -e "${YELLOW}Missing tables: $MISSING${NC}"
        fi
        echo -e "${YELLOW}Some tables are missing. Running migrations...${NC}"
        return 1
    fi
}

# Function to check dependencies (one package: everything lives in the repo root).
# Installs on first run, and again whenever package.json is newer than the last install.
check_dependencies() {
    echo -e "${YELLOW}Checking dependencies...${NC}"
    if [ ! -d "node_modules/express" ] || [ package.json -nt node_modules/.package-lock.json ]; then
        echo -e "${YELLOW}[SETUP] Installing dependencies (first run takes a few minutes)...${NC}"
        if ! npm install --no-audit --no-fund; then
            echo -e "${RED}[ERROR] Failed to install dependencies${NC}"
            return 1
        fi
        touch node_modules/.package-lock.json
    fi
    echo -e "${GREEN}[OK] Dependencies are installed${NC}"
    return 0
}

# Function to start the server.
#   ./run.sh          development: ts-node-dev, auto-reloads when src/ changes
#   ./run.sh --prod   production (use this on the 512 MB Lightsail box): compiled JS, 256 MB heap cap
start_services() {
    echo ""
    echo -e "${GREEN}========================================${NC}"
    echo -e "${GREEN}Starting Lambrk API${NC}"
    echo -e "${GREEN}========================================${NC}"
    echo ""
    if [ "$1" = "--prod" ] || [ "$NODE_ENV" = "production" ]; then
        echo -e "${GREEN}Production mode (compiled, low memory)${NC}"
        npm run build && exec npm start
    else
        npm run dev
    fi
}

# Function to check and kill processes on ports
check_ports() {
    echo -e "${YELLOW}Checking for processes on service ports...${NC}"
    
    local ports=(4400)
    local ports_in_use=0
    
    for port in "${ports[@]}"; do
        local pid=$(lsof -ti:$port 2>/dev/null || echo "")
        if [ -n "$pid" ]; then
            echo -e "${YELLOW}Port $port is in use (PID: $pid). Attempting to stop...${NC}"
            kill -TERM $pid 2>/dev/null || kill -KILL $pid 2>/dev/null
            sleep 1
            local still_running=$(lsof -ti:$port 2>/dev/null || echo "")
            if [ -n "$still_running" ]; then
                echo -e "${RED}[ERROR] Failed to free port $port${NC}"
                ports_in_use=1
            else
                echo -e "${GREEN}[OK] Port $port freed${NC}"
            fi
        fi
    done
    
    if [ $ports_in_use -eq 1 ]; then
        echo -e "${YELLOW}Some ports are still in use. Please run './stop.sh' manually and try again.${NC}"
        return 1
    fi
    
    return 0
}

# If "lambrk" is still empty and the old "lambrk_node" database exists, copy its data over once.
import_legacy_data() {
    command -v psql >/dev/null 2>&1 && command -v pg_dump >/dev/null 2>&1 || return 0
    export PGPASSWORD="$DB_PASSWORD"
    local tables legacy
    tables=$(psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'" 2>/dev/null || echo "")
    legacy=$(psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='lambrk_node'" 2>/dev/null || echo "")
    if [ "$tables" = "0" ] && [ "$legacy" = "1" ] && [ "$DB_NAME" != "lambrk_node" ]; then
        echo -e "${YELLOW}[SETUP] Copying existing data from 'lambrk_node' into '$DB_NAME' (the old database is left untouched)...${NC}"
        ./scripts/merge-into-single-db.sh lambrk_node || echo -e "${YELLOW}[WARN] Could not copy old data; continuing with an empty database${NC}"
    fi
}

# Function to create/update tables from prisma/schema.prisma (the source of truth).
# "db push" only adds or changes what's missing and refuses changes that would lose data.
sync_prisma_schema() {
    echo -e "${YELLOW}Checking database schema (prisma/schema.prisma)...${NC}"
    # Only touches the database when the schema changed since the last sync.
    if ! node scripts/sync-db.js; then
        echo -e "${RED}[ERROR] Database schema sync failed${NC}"
        return 1
    fi
    echo -e "${GREEN}[OK] Database schema is up to date${NC}"
    return 0
}

# Google sign-in needs the Firebase key file; everything else works without it.
check_firebase_key() {
    local key
    key=$(grep -E '^FIREBASE_SERVICE_ACCOUNT_PATH=' .env 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"')
    key="${key:-lambrk-b5a90-firebase-adminsdk-fbsvc-bd82da85db.json}"
    case "$key" in /*) ;; *) key="$PWD/$key" ;; esac
    if [ -f "$key" ]; then
        echo -e "${GREEN}[OK] Firebase key found (Google sign-in enabled)${NC}"
    else
        echo -e "${YELLOW}[WARN] Firebase key not found at $key: Google sign-in will fail until it is added${NC}"
    fi
}

main() {
    # Step 1: dependencies first (the database scripts and Prisma need them)
    if ! check_dependencies; then
        echo -e "${RED}Dependency check failed. Exiting...${NC}"
        exit 1
    fi

    # Step 2: free the port if something is still on it
    if ! check_ports; then
        echo -e "${RED}Port check failed. Exiting...${NC}"
        exit 1
    fi

    # Step 3: PostgreSQL reachable?
    if ! check_postgres_connection; then
        echo -e "${RED}Failed to connect to PostgreSQL. Exiting...${NC}"
        exit 1
    fi

    # Step 4: create the "lambrk" database if it doesn't exist, and bring old data across once
    if ! check_database_exists; then
        echo -e "${RED}Database check failed. Exiting...${NC}"
        exit 1
    fi
    import_legacy_data

    # Step 5: create/update tables and generate the Prisma client
    if ! sync_prisma_schema; then
        echo -e "${RED}Database schema sync failed. Exiting...${NC}"
        exit 1
    fi

    check_firebase_key

    echo ""
    echo -e "${GREEN}========================================${NC}"
    echo -e "${GREEN}Setup complete. Live logs below (Ctrl+C to stop)${NC}"
    echo -e "${GREEN}========================================${NC}"
    echo ""

    # Step 6: start the server; its output (requests, errors) streams straight to this console
    start_services "$@"
}

# Run main function
main "$@"
