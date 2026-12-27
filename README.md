# FloodGuard AI (core prototype)
Not an official warning system. Zones are simulated. Needs Node 26, Python 3.12, Docker Desktop.
Stop other projects using ports 5000, 8000 and 5173 first.

## 1. Database

    docker run --name floodguard-db -e POSTGRES_PASSWORD=change_me -e POSTGRES_DB=floodguard -p 5434:5432 -d postgis/postgis:17-3.5
    docker cp database/schema.sql floodguard-db:/schema.sql
    docker exec floodguard-db psql -U postgres -d floodguard -f /schema.sql

## 2. Risk service (terminal 1)

    cd ai-service
    py -3.12 -m venv .venv
    .\.venv\Scripts\Activate.ps1
    pip install -r requirements.txt
    uvicorn main:app --port 8000

## 3. Backend (terminal 2)

    cd backend
    Copy-Item .env.example .env    # set JWT_SECRET
    npm install
    npm start

## 4. Frontend (terminal 3)

    cd frontend
    npm install
    npm run dev

## Demo (use three separate browser tabs at http://localhost:5173)
1. admin: choose the 100 mm scenario.
2. citizen: send an SOS.
3. admin: under review, verified, assign Team Alpha.
4. rescue: in progress, resolved. admin: closed.

## Not built yet
Trained ML model, safe routing, shelters and hospitals, alerts and notifications, FloodBot, photo upload,
historical analytics and CSV import, charts, system admin, password reset, tests, deployment, pitch.
Changes from the brief: plain CSS instead of Tailwind, direct SQL instead of Prisma, no React Router.
