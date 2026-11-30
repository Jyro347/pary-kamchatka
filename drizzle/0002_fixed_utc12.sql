INSERT INTO seed_state (key,value) VALUES ('schedule_timezone','Etc/GMT-12')
ON CONFLICT(key) DO UPDATE SET value=excluded.value;
