-- =====================================================================
-- ZORVA — Create the admin account (RUN IN SUPABASE SQL EDITOR)
--
-- SECURITY RULE: never put a password in SQL. Supabase Auth hashes
-- passwords only when a user is created through the Dashboard or the
-- app's sign-up form. SQL below only PROMOTES an existing auth user.
--
-- STEP 1 (do this first, in the Dashboard):
--   Authentication → Users → Add user
--     Email:    an email YOU control (e.g. yourname@gmail.com)
--     Password: a NEW strong password you type in yourself
--               (8+ chars, letters + a number — never reuse the one
--                shared in chat earlier)
--     ☑ Auto Confirm User
--   → creates the account and fires the signup trigger (profile +
--     default 'user' role). Username defaults to the part of the
--     email before '@' (e.g. razal@gmail.com → username "razal").
--
--   Alternative to Step 1: register through the live site at
--   /register with username "razal" instead.
--
-- STEP 2: replace YOUR@REALEMAIL.COM below with that email and Run.
-- STEP 3: sign in at /login with username "razal" + your password.
-- =====================================================================

-- Profile exists and onboarding is marked complete (skip onboarding).
-- (If the username was auto-derived differently and you want "razal"
--  exactly, add: username = 'razal'  — only if no other profile has it.)
insert into public.profiles (id, username, display_name, onboarding_completed)
select id,
       coalesce(raw_user_meta_data ->> 'username', split_part(email, '@', 1)),
       coalesce(raw_user_meta_data ->> 'display_name',
                raw_user_meta_data ->> 'username', split_part(email, '@', 1)),
       true
from auth.users
where email = 'YOUR@REALEMAIL.COM'
on conflict (id) do update set onboarding_completed = true;

-- Grant the admin role (this is what unlocks /admin, server-verified).
insert into public.user_roles (user_id, role)
select id, 'admin'
from auth.users
where email = 'YOUR@REALEMAIL.COM'
on conflict (user_id, role) do nothing;

-- Verify: should show your email with role = admin.
select a.email, p.username, r.role
from auth.users a
join public.profiles p on p.id = a.id
join public.user_roles r on r.user_id = a.id
where a.email = 'YOUR@REALEMAIL.COM';
