set -e
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" --set=ro="$STD_RO" <<'SQL'
CREATE ROLE std_reader LOGIN PASSWORD :'ro';
ALTER ROLE std_reader SET default_transaction_read_only = on;
SQL
