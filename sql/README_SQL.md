# SQL steps (run in order, only when told)
- 01_atomic_stock.sql : safe, additive. Run now.
- 02 (Auth + RLS)     : NOT written yet on purpose. Running RLS before the app logs in through
  Supabase Auth would lock everybody out. It comes after the app's Login is migrated.
Column types (id bigint?) are assumed from the code – if Supabase shows a type error, tell me the error text.
