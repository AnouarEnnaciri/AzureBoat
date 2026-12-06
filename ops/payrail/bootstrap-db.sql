-- One-off database bootstrap, run as the server administrator (psql -v app_password=...).
-- Creates the application role without superuser or createdb rights and a database it owns, so Flyway
-- and the backend never connect as the administrator. Safe to run twice.
SELECT format('CREATE ROLE payrail_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L', :'app_password')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'payrail_app') \gexec

-- On Azure Database for PostgreSQL the administrator is not a superuser: it must be a member of the role
-- to create a database owned by it.
GRANT payrail_app TO CURRENT_USER;

SELECT 'CREATE DATABASE payrail OWNER payrail_app'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'payrail') \gexec
