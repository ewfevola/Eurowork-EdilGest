-- =====================================================================
--  EUROWORK – Creare gli utenti dal gestionale
--  Da incollare in Supabase: SQL Editor → New query → Run (una volta sola).
--  Si può rieseguire senza perdere dati. È anche in fondo a database.sql.
--
--  Permette all'ufficio (ruolo admin) di creare dal gestionale, sezione
--  Utenti, gli account dell'app di cantiere con email e password scelte,
--  e di cambiare la password a chi l'ha dimenticata.
--  Solo un amministratore attivo può usare queste funzioni.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- Crea l'account e lo lascia già attivo, con nome e ruolo.
-- Nessuna email viene inviata: l'indirizzo serve solo per entrare.
create or replace function public.crea_utente(p_email text, p_password text, p_nome text, p_ruolo text default 'capocantiere')
returns uuid
language plpgsql security definer set search_path = public, extensions, auth as $$
declare
  v_id    uuid := gen_random_uuid();
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  if not public.is_admin() then raise exception 'Solo l''ufficio può creare utenti'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Email non valida'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'La password deve avere almeno 8 caratteri'; end if;
  if coalesce(p_ruolo, '') not in ('admin', 'capocantiere') then raise exception 'Ruolo non valido'; end if;
  if exists (select 1 from auth.users where lower(email) = v_email) then raise exception 'Esiste già un utente con questa email'; end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token
  ) values (
    '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('nome', trim(coalesce(p_nome, ''))), now(), now(),
    '', '', '', '', '', '', '', ''
  );

  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_id, v_id::text,
          jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
          'email', now(), now(), now());

  -- Il profilo lo crea il trigger "crea_profilo" (bloccato): qui lo completo e lo attivo.
  insert into public.profili (id, email, nome, ruolo, attivo)
  values (v_id, v_email, trim(coalesce(p_nome, '')), p_ruolo, true)
  on conflict (id) do update set nome = excluded.nome, ruolo = excluded.ruolo, attivo = true;

  return v_id;
end $$;
revoke all on function public.crea_utente(text, text, text, text) from public, anon;
grant execute on function public.crea_utente(text, text, text, text) to authenticated;

-- Imposta una nuova password (per chi l'ha dimenticata).
create or replace function public.imposta_password_utente(p_id uuid, p_password text)
returns void
language plpgsql security definer set search_path = public, extensions, auth as $$
begin
  if not public.is_admin() then raise exception 'Solo l''ufficio può cambiare le password'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'La password deve avere almeno 8 caratteri'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now()
   where id = p_id;
  if not found then raise exception 'Utente non trovato'; end if;
end $$;
revoke all on function public.imposta_password_utente(uuid, text) from public, anon;
grant execute on function public.imposta_password_utente(uuid, text) to authenticated;
