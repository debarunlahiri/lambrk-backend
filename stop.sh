#!/bin/bash

# Lambrk Backend Stop Script
# This script stops all running Lambrk services

set -e
cd "$(dirname "$0")"

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}Lambrk Backend Stop Script${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""

# Function to stop all services
stop_all_services() {
    echo -e "${YELLOW}Stopping all Lambrk services...${NC}"
    echo ""
    
    local port
    port=$(grep -E '^SERVER_PORT=' .env 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"')
    ./scripts/free-port.sh "${port:-4400}"

    echo ""

    # Stopped by port only: name patterns could also match other projects' node processes.
    echo ""
    echo -e "${GREEN}========================================${NC}"
    echo -e "${GREEN}All services stopped${NC}"
    echo -e "${GREEN}========================================${NC}"
}

# Function to stop Docker containers (if using Docker)
stop_docker_containers() {
    if command -v docker &> /dev/null; then
        echo -e "${YELLOW}Checking for Docker containers...${NC}"
        
        local containers=$(docker ps --filter "name=lambrk" --format "{{.Names}}" 2>/dev/null || echo "")
        
        if [ -n "$containers" ]; then
            echo -e "${YELLOW}Stopping Docker containers...${NC}"
            docker stop $(docker ps -q --filter "name=lambrk") 2>/dev/null || true
            echo -e "${GREEN}[OK] Docker containers stopped${NC}"
        else
            echo -e "${YELLOW}No Docker containers running${NC}"
        fi
    fi
}

# Main execution
main() {
    # Stop Docker containers first (if any)
    stop_docker_containers
    
    echo ""
    
    # Stop all Node.js services
    stop_all_services
    
    echo ""
    echo -e "${GREEN}Shutdown complete!${NC}"
}

# Run main function
main

