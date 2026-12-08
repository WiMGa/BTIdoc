-- timestamp в комментарии и CREATE TABLE events — не код
CREATE TABLE IF NOT EXISTS core.t_event (i_id bigint, tm_created timestamptz DEFAULT now(), tm_at timestamp with time zone);
CREATE TEMP TABLE tmp_batch (i_id int);
SELECT 'timestamp', current_timestamp, localtimestamp, to_timestamp(0);
CREATE OR REPLACE FUNCTION core.fn_x() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1; -- timestamp
END $$;
SELECT b.timestamp AS tm_exit, "timestamp" FROM core.t_bar b;
