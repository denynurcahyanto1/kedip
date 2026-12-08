# Supabase authentication setup

The `/auth.html` page supports email/password registration and sign-in, plus Google OAuth. It requires a Supabase project; authentication stays unavailable until local environment values and the provider settings are configured.

## Local configuration

1. Create a Supabase project and open its API settings.
2. Copy `.env.example` to `.env`.
3. Set `VITE_SUPABASE_URL` to the project URL and `VITE_SUPABASE_ANON_KEY` to its public anon/publishable key.
4. Restart the Vite server with `npm run dev`.

Only a public anon/publishable key belongs in this client-side configuration. Never put a Supabase service-role key in a `VITE_` variable or browser code. `.env` is ignored by Git; do not commit it.

For Vercel, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` under the project's Environment Variables for the environments you deploy, then redeploy. Local `.env` files are not uploaded to Vercel.

## Email confirmation

Enable the email provider in Supabase. Registration asks Supabase to return confirmation links to `/auth.html`, where the client can complete the session flow. Add the local and deployed `/auth.html` URLs to the Supabase project's allowed redirect URLs. Production must be served over HTTPS.

## Google OAuth

Enable the Google provider in Supabase and configure its client ID and secret using the provider's setup instructions. Add the Supabase callback URL shown in the provider settings to the Google OAuth client's authorized redirect URIs. Add local and deployed `/auth.html` URLs to Supabase's allowed redirect URLs. Use HTTPS for the deployed site and OAuth redirects.

## Partner linking

The authenticated dashboard is built as `/dashboard.html`. To enable invite creation and partner linking, apply `supabase/migrations/202611230001_partner_invites.sql` once in the Supabase SQL Editor. The migration creates the partner tables and authenticated RPCs; partner data has row-level security enabled and is not directly accessible from the browser.

Add these application redirects in Supabase's URL Configuration:

- Local preview: `http://127.0.0.1:4173/auth.html`
- Production: `https://kedip-six.vercel.app/auth.html`

The Google OAuth client's authorized redirect URI remains the Supabase callback URL shown in the Google provider settings. It is not the Vercel URL.

## Kedip Booth

After applying the partner migration, apply `supabase/migrations/202612080001_booth_rooms.sql` in the Supabase SQL Editor. Booth rooms are limited to the two members of a linked pair, expire after 10 minutes, and are accessible only through authenticated RPCs and private Realtime channels.

In the Supabase project's Realtime settings, turn off **Allow public access** so booth signaling stays private. The migration adds narrowly scoped `SELECT` and `INSERT` policies for booth Broadcast and Presence messages; it does not change ownership or RLS settings on `realtime.messages`.

The alpha uses STUN-only WebRTC discovery. Some restrictive networks will not connect; a managed TURN service with short-lived server-issued credentials is required before a wider release. Never put TURN secrets or a service-role key in browser code or a `VITE_` variable. Camera video, audio, and captured frames are not uploaded to Supabase.

## Scope and age handling

Email registration checks the minimum age of 13 in the browser and does not send or store the entered birth date. Google sign-in uses an age attestation because Google OAuth does not provide a date of birth here. These are client-side checks, not server-enforced age verification.

Editing, photo storage, galleries, downloads, and payments are not implemented.
