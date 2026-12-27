CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE teams(id SERIAL PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE users(id SERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'citizen' CHECK(role IN('citizen','rescue','authority')), team_id INT REFERENCES teams);
CREATE TABLE reports(id SERIAL PRIMARY KEY, citizen_id INT NOT NULL REFERENCES users, type TEXT NOT NULL,
  description TEXT NOT NULL, people INT NOT NULL CHECK(people BETWEEN 0 AND 1000), location GEOGRAPHY(Point,4326) NOT NULL,
  priority TEXT NOT NULL, analysis JSONB NOT NULL, duplicate_of INT REFERENCES reports,
  status TEXT NOT NULL DEFAULT 'submitted', team_id INT REFERENCES teams, created_at TIMESTAMPTZ DEFAULT now());
CREATE INDEX ON reports USING GIST(location);
CREATE TABLE history(id SERIAL PRIMARY KEY, report_id INT REFERENCES reports, user_id INT REFERENCES users,
  status TEXT NOT NULL, at TIMESTAMPTZ DEFAULT now());
-- Demo accounts (password demo1234)
INSERT INTO teams(name) VALUES('Demo Rescue Team Alpha'),('Demo Rescue Team Bravo');
INSERT INTO users(name,email,password_hash,role,team_id) VALUES
('Demo Citizen','citizen@demo.test',crypt('demo1234',gen_salt('bf')),'citizen',NULL),
('Demo Rescuer','rescue@demo.test',crypt('demo1234',gen_salt('bf')),'rescue',1),
('Demo Officer','admin@demo.test',crypt('demo1234',gen_salt('bf')),'authority',NULL);
