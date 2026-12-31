-- The News Feed (likes and comments on posts) is gone from the portals.
-- College news is the school's own posts on the public website, which anyone
-- can read and share. This stops new likes and comments being added through
-- the API. Every old post, like and comment stays as it is: nothing is
-- dropped or deleted here. Posting news stays admin only, as before.
drop policy if exists "own comment" on public.comments;
drop policy if exists "own like" on public.likes;
revoke insert, update on public.comments from anon, authenticated;
revoke insert, update on public.likes from anon, authenticated;
