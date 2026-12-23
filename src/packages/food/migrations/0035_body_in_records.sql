-- Weigh-ins, measurements and day notes are the gym's records (gym.weigh_ins, gym.measurements,
-- core.day_notes). Every start of the API up to v1.3.0 moved what was here into them and emptied these
-- tables. Edited by hand: a table goes only when it is empty. One that still has rows (somebody else's
-- than the first user's, or of a server that comes from before that move) may be the only place they
-- are, so it stays, read by nothing. Forward only.
DO $$
DECLARE t text; filled boolean;
BEGIN
  FOREACH t IN ARRAY ARRAY['body_measurements','body_weights','day_notes'] LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM nutrition.%I)', t) INTO filled;
    IF filled THEN
      RAISE WARNING 'nutrition.% still has rows, so it stays', t;
    ELSE
      EXECUTE format('DROP TABLE nutrition.%I', t);
    END IF;
  END LOOP;
END $$;
